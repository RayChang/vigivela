// The owner's own `gh` or `glab`: a request is found, made, renewed and closed with it. The programs are stand-ins that
// answer as the documentation of the real ones says; neither was tried against a service.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProjectRemote } from '../../src/core/contracts.ts';
import { closeRequest, findRequest, openRequest, type Program, type ProgramName } from '../../src/engine/programs.ts';
import type { RequestText } from '../../src/engine/request-text.ts';
import { programStandIn, type ProgramStandIn } from '../helpers/remote.ts';

const base = mkdtempSync(join(tmpdir(), 'vgv-programs-'));
const PATH = process.env.PATH;
const TOKENS = ['GH_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITLAB_TOKEN'].map((name) => [name, process.env[name]] as const);
let gh: ProgramStandIn;
let glab: ProgramStandIn;
beforeAll(() => {
  gh = programStandIn(join(base, 'bin'), 'gh');
  glab = programStandIn(join(base, 'bin'), 'glab');
  process.env.PATH = `${join(base, 'bin')}:${PATH}`;
  for (const [name] of TOKENS) delete process.env[name];
});
afterAll(() => {
  for (const [name, value] of TOKENS) if (value !== undefined) process.env[name] = value;
  process.env.PATH = PATH;
  rmSync(base, { recursive: true, force: true });
});

const remote = (service: 'github' | 'gitlab', host = `${service}.com`): ProjectRemote => ({ name: 'origin', host, path: 'owner/app', web: `https://${host}`, service });
const program = (name: ProgramName, more: Partial<Program> = {}): Program => ({ name, root: base, remote: remote(name === 'gh' ? 'github' : 'gitlab'), token: null, ...more });
const TEXT: RequestText = { title: '--draft is no option here', parts: [], trailer: 'Vigivela-Order: ord_1' };

for (const [name, open, merged, repo] of [
  ['gh', 'OPEN', 'MERGED', '--repo=github.com/owner/app'],
  ['glab', 'opened', 'merged', '--repo=https://gitlab.com/owner/app'],
] as const) {
  test(`${name}: one request for a branch, made once, renewed after that, and told what became of it`, async () => {
    const at = name === 'gh' ? gh : glab;
    expect(await findRequest(program(name), 'vigivela/ord_1')).toBeNull();
    const made = await openRequest(program(name), 'vigivela/ord_1', 'main', TEXT);
    expect(made).toEqual({ address: `https://service.example/owner/app/${name === 'gh' ? 'pull/1' : '-/merge_requests/1'}`, oldText: null });
    expect(at.requests()).toEqual([{ number: 1, branch: 'vigivela/ord_1', base: 'main', title: TEXT.title, body: 'Vigivela-Order: ord_1\n', state: open, commit: null }]);

    expect(await openRequest(program(name), 'vigivela/ord_1', 'main', { ...TEXT, title: 'Another title' })).toEqual(made);
    expect(at.requests().map((r) => r.title)).toEqual(['Another title']);
    expect(at.calls().every((c) => c.args.at(-1) === repo && Object.keys(c.tokens).length === 0)).toBe(true);

    expect(await closeRequest(program(name), 'vigivela/ord_1')).toEqual({ closed: 'address' in made ? made.address : null });
    expect(await findRequest(program(name), 'vigivela/ord_1')).toMatchObject({ state: 'closed' });
    expect(await closeRequest(program(name), 'vigivela/ord_1')).toEqual({ closed: null });
    // A new one for the same branch counts before the one that was closed.
    await openRequest(program(name), 'vigivela/ord_1', 'main', TEXT);
    expect(await findRequest(program(name), 'vigivela/ord_1')).toMatchObject({ number: '2', state: 'open' });
    at.change((all) => Object.assign(all[1] ?? {}, { state: merged, commit: 'a'.repeat(40) }));
    expect(await findRequest(program(name), 'vigivela/ord_1')).toMatchObject({ number: '2', state: 'merged', commit: 'a'.repeat(40) });
  });
}

test('the token of the project goes by the variable the program reads for that host, and is not in what is said of a failure', async () => {
  const token = 'tok-5d1c77';
  const last = (at: ProgramStandIn): Record<string, string> => at.calls().at(-1)?.tokens ?? {};
  await findRequest(program('gh', { token }), 'b');
  expect(last(gh)).toEqual({ GH_TOKEN: token });
  await findRequest(program('gh', { token, remote: remote('github', 'git.company.example') }), 'b');
  expect(last(gh)).toEqual({ GH_ENTERPRISE_TOKEN: token });
  await findRequest(program('glab', { token }), 'b');
  expect(last(glab)).toEqual({ GITLAB_TOKEN: token });

  gh.fail(`\n  bad credentials: ${token}\nmore`);
  expect(await openRequest(program('gh', { token }), 'b', 'main', TEXT)).toEqual({ problem: 'gh: bad credentials: ***' });
  gh.fail(null);
  process.env.PATH = join(base, 'nothing');
  expect(await findRequest(program('gh'), 'b')).toEqual({ problem: 'the program gh is not found where the service looks for programs (its PATH)' });
  process.env.PATH = `${join(base, 'bin')}:${PATH}`;
});
