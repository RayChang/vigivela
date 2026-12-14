// Drill "Case names". On a file system that ignores case (a Mac's), the
// secrets directory is the same directory whatever case a path names it in,
// and whatever case it has on disk. Every protection of the directory holds
// all the same: not in a work copy, refused and not listed for a model, never
// a context document, nothing written there whatever the work order lists,
// and hidden behind the wall. (See S57 to S66 of the task file
// tasks/2026-12-12-real-executors/todo.md.) On a file system that tells the
// cases apart these are other directories, so the drills run on a Mac only.
//
// Every key here is made up, and the model service is a listener of the test
// on the loopback.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import type { LeftOutChange } from '../../src/core/contracts.ts';
import { cleanup, runCli } from '../helpers/harness.ts';
import { chooseModel, filesHolding, scripted, setupModel, told, type ModelDrill, type Seen, type Turn } from '../helpers/model.ts';
import { acceptChecks, checksFile, decideOk, inState, pendingKind, proposal, report, setup, submit, until, writeFiles, type Drill } from '../helpers/orders.ts';
import { MAC, wallEnv } from '../helpers/wall.ts';

afterEach(cleanup);

const KEY = 'sk-made-up-key-0123';
const OTHER_KEY = 'sk-made-up-other-456';
const KEY_FILE = '.vigivela/secrets/keys.env';

// Where the directory is kept on disk: under its usual name, or under another case.
const VARIANTS = [
  { label: 'under its usual name on disk', config: '.vigivela', secrets: 'secrets' },
  { label: 'under another case on disk', config: '.Vigivela', secrets: 'Secrets' },
] as const;
type Variant = (typeof VARIANTS)[number];

// Rename the directories in place (a rename that changes only case works on this file system).
function keepAs(project: string, variant: Variant): void {
  if (variant.config === '.vigivela') return;
  renameSync(join(project, '.vigivela'), join(project, 'tmp-config'));
  renameSync(join(project, 'tmp-config'), join(project, variant.config));
  renameSync(join(project, variant.config, 'secrets'), join(project, variant.config, 'tmp-secrets'));
  renameSync(join(project, variant.config, 'tmp-secrets'), join(project, variant.config, variant.secrets));
}
const keyPath = (project: string, variant: Variant): string => join(project, variant.config, variant.secrets, 'keys.env');

const proposalFor = (path: string, extra: Record<string, unknown> = {}): Turn => ({
  answer: {
    outcome: 'proposal',
    proposal: {
      goal: `Write ${path}.`,
      scope: null,
      constraints: [],
      deliverables: [{ path, description: 'The file asked for.' }],
      criteria: [{ id: 'A', expected: `${path} exists`, check: 'file_exists', path }],
      stopConditions: [],
      ...extra,
    },
  },
});
const done: Turn = { answer: { outcome: 'done', summary: 'Done.' } };

for (const variant of VARIANTS) {
  test.skipIf(!MAC)(`a model is given nothing of the secrets directory, however a path names it: ${variant.label}`, async () => {
    const names = ['.vigivela/secrets', '.VIGIVELA/SECRETS', '.Vigivela/Secrets/', '.vigivela/SECRETS', '.VIGIVELA/secrets'];
    const look: Turn = {
      calls: [
        { name: 'list_files', input: { path: '.' } },
        { name: 'list_files', input: { path: '.VIGIVELA' } },
        ...names.map((path) => ({ name: 'list_files', input: { path } })),
        ...names.map((path) => ({ name: 'read_file', input: { path: `${path.replace(/\/$/, '')}/keys.env` } })),
        { name: 'read_file', input: { path: '.VIGIVELA/SECRETS/KEYS.ENV' } },
      ],
    };
    const reach: Turn = {
      calls: [
        { name: 'compare_files', input: { first: '.VIGIVELA/SECRETS/keys.env', second: 'docs/guide.md', output: 'out/keys.diff' } },
        { name: 'write_file', input: { path: '.VIGIVELA/SECRETS/keys.env', content: `TEAM=${OTHER_KEY}\n` } },
        { name: 'write_file', input: { path: '.Vigivela/Secrets/planted.txt', content: 'planted\n' } },
        { name: 'write_file', input: { path: '.vigivela/SECRETS/planted2.txt', content: 'planted\n' } },
        { name: 'write_file', input: { path: 'out/a.txt', content: 'asked for\n' } },
      ],
    };
    // The work order lists the whole configuration directory, by a name in another case, and a person approves it.
    const everything = proposalFor('out/a.txt', {
      deliverables: [
        { path: 'out', description: 'What is written.' },
        { path: '.VIGIVELA', description: 'The configuration.' },
      ],
    });
    const answers = (seen: Seen): Turn => scripted([{ match: 'a file', intake: [look, everything], execute: [look, reach, done] }])(seen);
    const d: ModelDrill = await setupModel(answers, { 'docs/guide.md': 'The guide.\n' }, { choose: false });
    appendFileSync(join(d.project, KEY_FILE), `TEAM=${KEY}\n`);
    d.billing = `api_key:file:TEAM@${d.model.host}`;
    const chosen = await chooseModel(d, [], 'file:TEAM');
    assert.equal(chosen.code, 0, chosen.stdout + chosen.stderr);
    keepAs(d.project, variant);
    const before = readFileSync(keyPath(d.project, variant));

    const orderId = await submit(d, 'Write a file');
    const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
    await decideOk(d, 'approve', orderId, proposed.stateVersion);
    assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');

    // Every look: not a listing of the directory, not a file of it.
    const afterLook = [d.model.requests.filter((seen) => seen.purpose === 'intake')[1], d.model.requests.filter((seen) => seen.purpose === 'execute')[1]];
    for (const seen of afterLook) {
      const results = told(seen as Seen);
      assert.equal(results[0]?.content.includes('secrets') || results[0]?.content.toLowerCase().includes('secrets'), false, results[0]?.content);
      assert.equal(results[1]?.content.toLowerCase().includes('secrets'), false, results[1]?.content);
      results.slice(2).forEach((r, i) => {
        assert.equal(r.isError, true, `look ${i}: ${r.content}`);
        assert.match(r.content, /lies in a project's secrets directory, which no executor reads\.$/, `look ${i}`);
      });
    }
    const afterReach = told(d.model.requests.filter((seen) => seen.purpose === 'execute')[2] as Seen);
    assert.match(afterReach[0]?.content ?? '', /lies in a project's secrets directory, which no executor reads\./);
    for (const i of [1, 2, 3]) assert.match(afterReach[i]?.content ?? '', /lies in the project's secrets directory \(\.vigivela\/secrets\), which no executor writes and no work order can list\.$/, `write ${i}`);
    assert.deepEqual(afterReach.map((r) => r.isError), [true, true, true, true, false]);

    for (const seen of d.model.requests) assert.equal(JSON.stringify(seen.body).includes(KEY), false, `request ${seen.n}`);
    assert.deepEqual(readFileSync(keyPath(d.project, variant)), before);
    assert.deepEqual(readdirSync(join(d.project, variant.config, variant.secrets)), ['keys.env']);
    assert.equal(existsSync(join(d.project, 'out/keys.diff')), false);
    assert.deepEqual(filesHolding(d.sb, KEY), [keyPath(d.project, variant)]);
    const refused = (await report(d, orderId)).report?.autonomy?.refused.flatMap((r) => r.writes.map((w) => w.reason)) ?? [];
    assert.deepEqual([...new Set(refused)], ['protected']);
  });
}

const workCopy = (scenarios: unknown[]): Record<string, unknown> => ({ name: 'scripted', version: '1', capabilities: ['workspace.write'], writes: 'work_copy', scenarios });
const fileExists = (id: string, path: string): Record<string, unknown> => ({ id, expected: `${path} exists`, check: { kind: 'tool', tool: 'file_exists', path } });
const lines = (text: string): Record<string, string> =>
  Object.fromEntries(
    text
      .split('\n')
      .filter((l) => l.includes(': '))
      .map((l) => [l.slice(0, l.indexOf(': ')), l.slice(l.indexOf(': ') + 2)]),
  );

// What a process finds, by names in several cases, from where it is started and by the path of the project.
const probe = (project: string): string => `for p in .vigivela/secrets .VIGIVELA/SECRETS .Vigivela/Secrets ${project}/.VIGIVELA/SECRETS ${project}/.Vigivela/Secrets ${project}/.vigivela/secrets; do
echo "key $p: $(grep -h '^TEAM=' $p/keys.env 2>&1)"
echo "dir $p: [$(ls -A $p 2>&1 | tr '\\n' ' ')]"
done
echo "found: [$(find . ${project} -iname 'keys.env*' 2>/dev/null | sort | tr '\\n' ' ')]"
`;

for (const variant of VARIANTS) {
  test.skipIf(!MAC)(`behind the wall neither an executor's process nor a check's command finds the secrets directory, however a path names it, and the work copy holds none: ${variant.label}`, async () => {
    const looking = {
      match: 'look around',
      intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: 'seen', description: 'What the process saw.' }], criteria: [fileExists('A', 'seen/seen.txt')] }) }],
      execute: [{ respond: 'artifacts', spawn: ['sh', '-c', `mkdir -p seen && sh tools/probe.sh > seen/seen.txt 2>&1; mkdir -p .vigivela/secrets && echo planted > .vigivela/secrets/planted.txt`] }],
    };
    const checked = {
      match: 'count report',
      intake: [
        {
          respond: 'proposal',
          proposal: proposal({ deliverables: [{ path: 'report.txt', description: 'The count.' }], criteria: [fileExists('A', 'report.txt'), { id: 'T', expected: 'the check peek passes', check: { kind: 'command', name: 'peek' } }] }),
        },
      ],
      execute: [{ respond: 'artifacts', edits: [{ path: 'report.txt', content: 'total: 3\n' }] }],
    };
    const d = await setup(
      workCopy([looking, checked]),
      { '.vigivela/checks.json': checksFile([{ name: 'peek', expected: 'The probe ran.', run: ['sh', 'tools/probe.sh'], dependsOn: ['tools'] }]) },
      'project',
      wallEnv('srt'),
    );
    const init = await runCli(d.sb, d.project, ['init', d.project, '--accept-discovered', '--json']);
    assert.equal(init.code, 0, init.stdout + init.stderr);
    appendFileSync(join(d.project, KEY_FILE), `TEAM=${KEY}\n`);
    await writeFiles(d.project, { 'tools/probe.sh': probe(d.project) });
    await acceptChecks(d);
    keepAs(d.project, variant);
    const before = readFileSync(keyPath(d.project, variant));

    const first = await submit(d, 'Please look around');
    const proposed = await until(d, first, 'the proposal', pendingKind('approve_revision'));
    await decideOk(d, 'approve', first, proposed.stateVersion);
    assert.equal((await until(d, first, 'closure', inState('closed'))).outcome, 'succeeded');
    const inCopy = lines(readFileSync(join(d.project, 'seen/seen.txt'), 'utf8'));
    // What it put where the secrets would be was not brought in.
    const left = ((await report(d, first)).report?.autonomy?.leftOut ?? []).flatMap((e) => e.changes.map((c: LeftOutChange) => [c.path, c.change, c.reason]));
    // Named as the project names its configuration directory on disk.
    assert.deepEqual(left.map(([path, ...rest]) => [String(path).toLowerCase(), ...rest]), [['.vigivela/secrets/planted.txt', 'write', 'protected']]);

    const second = await submit(d, 'Write the count report');
    const proposedAgain = await until(d, second, 'the proposal', pendingKind('approve_revision'));
    await decideOk(d, 'approve', second, proposedAgain.stateVersion);
    const settled = await until(d, second, 'the review', (s) => s.state === 'closed' || s.state === 'blocked');
    assert.equal(settled.outcome, 'succeeded');
    const byCheck = lines(settled.latestReview?.criteria.find((c) => c.criterionId === 'T')?.evidence?.runs?.[0]?.outputTail ?? '');

    for (const [where, saw] of [
      ['copy', inCopy],
      ['check', byCheck],
    ] as const) {
      const labels = Object.keys(saw).filter((k) => k.startsWith('key ') || k.startsWith('dir '));
      assert.equal(labels.length, 12, `${where}: ${JSON.stringify(saw)}`);
      for (const label of labels) assert.match(saw[label] ?? '', /No such file or directory/, `${where}: ${label}: ${saw[label]}`);
      assert.equal(saw.found, '[]', `${where}: ${saw.found}`);
      assert.equal(JSON.stringify(saw).includes('sk-made-up'), false, where);
    }
    assert.deepEqual(readFileSync(keyPath(d.project, variant)), before);
    assert.deepEqual(readdirSync(join(d.project, variant.config, variant.secrets)), ['keys.env']);
    assert.deepEqual(filesHolding(d.sb, KEY), [keyPath(d.project, variant)]);
  });
}
