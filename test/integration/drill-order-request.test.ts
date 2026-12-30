// Drill "An order becomes a request". The owner chose to have results go to the project's remote: an order starts from
// the main line there, its accepted result is pushed on a branch of its own, and it closes once that is seen merged.
// Where git would have to ask the owner, where the server is not reached, where the change holds a secret, and wherever
// the service is stopped on the way, the result stays and the owner is told what to do.
// The remote is a bare repository on this machine. What git does step by step is in test/unit/remote.test.ts.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ConfigView, ErrorRecord, InitResult, NumbersView, OrderStatus, PushResult, SubmissionResult } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import { addCleanup, cleanup, hasScript, makeTempDir, openTerminal, queryDb, runCli, startService } from '../helpers/harness.ts';
import { acceptChecks, checksFile, decide, decideOk, inState, pendingKind, proposal, report, setup, status, submit, until, writeFiles, type Drill } from '../helpers/orders.ts';
import { bareRepository, gitAt as git, httpGit, programStandIn, withoutStoredLogins, type BareOptions } from '../helpers/remote.ts';

afterEach(cleanup);

const drafted = (path: string, text: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({
  respond: 'proposal',
  proposal: proposal({
    goal: `Change ${path}`,
    deliverables: [{ path, description: path }],
    criteria: [{ id: 'A', expected: `${path} says ${text}`, check: { kind: 'tool', tool: 'text_contains', path, text } }],
    ...more,
  }),
});
const writes = (path: string, content: string): Record<string, unknown> => ({ respond: 'artifacts', edits: [{ path, content }] });
const FAST = 'request_look_ms=200,push_again_ms=300';

interface Place extends Drill {
  // The bare repository, and a clone of it in which somebody else works.
  there: string;
  other: string;
  // What the executor was asked, one request a line.
  asked: string;
}

// A project whose main line is at a remote that the results of its orders go to.
async function withRemote(scenarios: unknown[], more: Record<string, string> = {}, options: BareOptions = {}, env: Record<string, string> = {}): Promise<Place> {
  const asked = join(await makeTempDir('vgv-asked-'), 'asked.jsonl');
  const d = await setup({ name: 'scripted', version: '1', capabilities: ['workspace.write'], writes: 'work_copy', record: asked, scenarios }, {}, 'project', { VIGIVELA_TEST_TIMES: FAST, ...env });
  const there = bareRepository(join(d.sb.base, 'srv/owner/app.git'), options);
  const other = join(d.sb.base, 'other');
  for (const dir of [d.project, other]) {
    mkdirSync(dir, { recursive: true });
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'config', 'user.name', dir === other ? 'Somebody' : 'Owner');
    git(dir, 'config', 'user.email', 'one@example.com');
    withoutStoredLogins(dir);
    git(dir, 'remote', 'add', 'origin', there);
  }
  await writeFiles(d.project, { 'app.txt': 'one\ntwo\nthree\n', '.gitignore': '.env\n.vigivela/secrets/\n', ...more });
  git(d.project, 'add', '-A');
  git(d.project, 'commit', '-q', '-m', 'first');
  git(d.project, 'push', '-q', '-u', 'origin', 'main');
  git(other, 'pull', '-q', 'origin', 'main');
  return { ...d, there, other, asked };
}

async function choose(d: Drill, ...more: string[]): Promise<InitResult> {
  const init = await runCli(d.sb, d.project, ['init', '--accept-discovered', '--deliver', 'request', ...more, '--json']);
  assert.equal(init.code, 0, init.stdout + init.stderr);
  return init.json<InitResult>();
}

async function approved(d: Drill, request: string): Promise<string> {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
}

const waits = (d: Drill, orderId: string, cause: string): Promise<OrderStatus> => until(d, orderId, `the wait ${cause}`, (s) => s.waiting?.cause === cause);
const commitThere = (d: Place, branch: string): string => git(d.there, 'for-each-ref', '--format=%(objectname)', `refs/heads/${branch}`);

test('the accepted result goes out as a merge request; somebody adds to it and merges it there, and the order closes by itself', async () => {
  const d = await withRemote([{ match: 'line', intake: [drafted('app.txt', 'TWO')], execute: [writes('app.txt', 'one\nTWO\nthree\n')] }], {}, { says: 'View merge request for $branch: https://git.example.com/owner/app/-/merge_requests/7' });
  const init = await choose(d, '--service', 'gitlab');
  assert.deepEqual([init.delivery.way, init.remoteTrial], ['request', { problem: null, asksAPerson: false, pipelines: [], public: null }]);
  // The main line there has moved on, and the one here holds a commit that is not pushed.
  writeFileSync(join(d.other, 'there.txt'), 'there\n');
  git(d.other, 'add', '-A');
  git(d.other, 'commit', '-q', '-m', 'moved on');
  git(d.other, 'push', '-q', 'origin', 'main');
  git(d.project, 'commit', '-q', '--allow-empty', '-m', 'mine');
  const mine = git(d.project, 'rev-parse', 'main');

  const placed = (await runCli(d.sb, d.project, ['submit', 'Change the line', '--json'])).json<SubmissionResult>();
  assert.deepEqual([placed.startsFrom?.commit, placed.startsFrom?.notPushed, placed.startsFrom?.notFetched], [git(d.other, 'rev-parse', 'main'), 1, null]);
  const orderId = placed.orderId;
  const branch = `vigivela/${orderId}`;
  await decideOk(d, 'approve', orderId, (await until(d, orderId, 'the proposal', pendingKind('approve_revision'))).stateVersion);
  const open = await waits(d, orderId, 'request_open');
  assert.equal(open.place?.request?.address, 'https://git.example.com/owner/app/-/merge_requests/7');
  const lines = (await runCli(d.sb, d.project, ['status', orderId])).stdout.split('\n').filter((l) => l.includes('request:'));
  assert.deepEqual(lines.map((l) => l.trim().replace(/: +/, ': ')), ['request: Change the line', 'merge request: https://git.example.com/owner/app/-/merge_requests/7']);
  assert.match((await runCli(d.sb, d.project, ['list'])).stdout, new RegExp(`${orderId}  waiting_for_person +ready  [^]*\\n1 result is ready to be merged: `));
  assert.equal(commitThere(d, branch), open.place?.commit);
  assert.match(open.nextAction.description, /^Look at the merge request and merge it: https:\/\/git\.example\.com\/owner\/app\/-\/merge_requests\/7\. Vigivela notices the merge/);
  const asked = readFileSync(join(d.there, 'pushes'), 'utf8').split('\n').find((l) => l.startsWith(branch)) ?? '';
  assert.match(asked, /\tmerge_request\.create\tmerge_request\.target=main\tmerge_request\.title=Change app\.txt\tmerge_request\.description=/);

  // Somebody puts a commit of their own on it, and merges the two.
  git(d.other, 'fetch', '-q', 'origin');
  git(d.other, 'switch', '-q', branch);
  writeFileSync(join(d.other, 'theirs.txt'), 'theirs\n');
  git(d.other, 'add', '-A');
  git(d.other, 'commit', '-q', '-m', 'theirs');
  git(d.other, 'push', '-q', 'origin', branch);
  await until(d, orderId, 'their commit to be seen', (s) => s.place?.request?.added === 1);
  git(d.other, 'switch', '-q', 'main');
  git(d.other, 'merge', '-q', '--no-ff', '-m', 'Merge it', branch);
  git(d.other, 'push', '-q', 'origin', 'main', `:${branch}`);

  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  const { report: r } = await report(d, orderId);
  assert.equal(r?.delivery?.takenIn, git(d.other, 'rev-parse', 'main'));
  assert.deepEqual([r?.closure?.code, r?.delivery?.request?.seen, r?.delivery?.request?.added], ['taken_in', 'merged', 1]);
  assert.match(r?.reason ?? '', /merged into main at GitLab .* 1 commit\(s\) by somebody else went in with it; Vigivela did not check them\./);
  assert.match((await runCli(d.sb, d.project, ['report', orderId])).stdout, /delivered: +merged into main at GitLab as commit [0-9a-f]{12} \(https:\S+merge_requests\/7\); 1 commit\(s\) by somebody else/);
  // Nothing of the owner's own moved, and what was only needed on the way is gone.
  assert.deepEqual([git(d.project, 'rev-parse', 'main'), readFileSync(join(d.project, 'app.txt'), 'utf8')], [mine, 'one\ntwo\nthree\n']);
  await until(d, orderId, 'the directory to go', (s) => s.place?.branchKept === false);
  assert.equal(git(d.project, 'for-each-ref', 'refs/heads/vigivela', 'refs/vigivela'), '');
});

test('where git needs a password the owner is asked in their terminal; a token of the project is used without them, and no agent sees it', async () => {
  const TOKEN = 'tok-3f9c1e77a2';
  // What the owner's own login could rest on: an agent's socket, a token in the environment, and files of their home.
  const home = await makeTempDir('vgv-home-');
  await writeFiles(home, { '.git-credentials': `https://owner:${TOKEN}@example.com\n`, '.ssh/id_ed25519': `${TOKEN}\n` });
  const LOGIN = { HOME: home, SSH_AUTH_SOCK: '/nowhere/agent.sock', GH_TOKEN: 'tok-of-gh' };
  // Only the end of the output is kept: a long PATH of the machine must not push the other variables out of it.
  const check = { name: 'looks', expected: 'it runs', run: ['sh', '-c', 'echo from here; env | cut -c1-100; cat .vigivela/secrets/keys.env 2>&1; true'], timeoutSeconds: 20 };
  // Ends in an error, and with it the attempt, where the one who works finds any of it.
  const finds = ['sh', '-c', 'test -z "$SSH_AUTH_SOCK$GH_TOKEN" && ! grep -rqs tok-3f9 .vigivela/secrets "$0"', home];
  const withCheck = { criteria: [{ id: 'A', expected: 'app.txt says TWO', check: { kind: 'tool', tool: 'text_contains', path: 'app.txt', text: 'TWO' } }, { id: 'B', expected: 'it runs', check: { kind: 'command', name: 'looks' } }] };
  const d = await withRemote(
    [
      { match: 'line', intake: [drafted('app.txt', 'TWO')], execute: [writes('app.txt', 'one\nTWO\nthree\n')] },
      { match: 'token', intake: [drafted('app.txt', 'TWO', withCheck)], execute: [{ ...writes('app.txt', 'one\nTWO again\nthree\n'), spawn: finds }] },
    ],
    { '.vigivela/checks.json': checksFile([check]) },
    {},
    LOGIN,
  );
  await acceptChecks(d);
  let server = httpGit(join(d.sb.base, 'srv'), TOKEN);
  addCleanup(() => Promise.resolve(server.stop()));
  git(d.project, 'remote', 'set-url', 'origin', `${server.web}/owner/app.git`);
  const unknown = await runCli(d.sb, d.project, ['init', '--accept-discovered', '--deliver', 'request', '--json']);
  assert.match(unknown.json<ErrorRecord>().error.message, /^Nothing was saved: .* which service 127\.0\.0\.1 is\. Say it: --service github/);
  const init = await choose(d, '--service', 'github');
  assert.match(init.remoteTrial?.problem ?? '', /could not read Username|Authentication failed|terminal prompts disabled/);
  assert.equal(init.remoteTrial?.public, false, 'who has no login cannot read it');

  const orderId = await approved(d, 'Change the line');
  const held = await waits(d, orderId, 'push_needs_login');
  assert.match(held.nextAction.description, new RegExp(`^Run this in a terminal, where git can ask you: vigivela push ${orderId}\\.`));
  assert.equal(commitThere(d, `vigivela/${orderId}`), '');
  const outside = await runCli(d.sb, d.project, ['push', orderId, '--json']);
  assert.equal(outside.code, EXIT.failure);
  assert.equal(outside.json<PushResult>().sent, false);
  if (hasScript) {
    const session = openTerminal(d.sb, d.project, ['push', orderId]);
    await session.waitFor(/Username for .*: /);
    session.send('owner\n');
    await session.waitFor(/Password for .*: /);
    session.send(`${TOKEN}\n`);
    await session.waitFor(/its result is at GitHub/);
    const ended = await session.end();
    assert.equal(ended.code, 0, ended.stdout);
    assert.doesNotMatch(ended.stdout, new RegExp(TOKEN), 'what is typed is not shown');
    const sent = await waits(d, orderId, 'request_to_open');
    assert.equal(commitThere(d, `vigivela/${orderId}`), sent.place?.commit);
    assert.match(sent.place?.request?.address ?? '', new RegExp(`^${server.web}/owner/app/compare/main\\.\\.\\.vigivela/${orderId}\\?`));
    // The service itself is not let in: it sees the merge once the owner has fetched it.
    git(d.other, 'fetch', '-q', 'origin');
    git(d.other, 'merge', '-q', '--squash', `origin/vigivela/${orderId}`);
    git(d.other, 'commit', '-q', '-m', 'Squashed there');
    git(d.other, 'push', '-q', 'origin', 'main');
    git(d.project, 'fetch', '-q', d.there, '+refs/heads/main:refs/remotes/origin/main');
    assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
    assert.equal((await report(d, orderId)).report?.delivery?.request?.seen, 'rebased', 'one commit, squashed, is the same change under another ID');
  }

  // A token the server refuses is not saved; the right one is used from then on.
  await writeFiles(d.project, { '.vigivela/secrets/keys.env': `WRONG=nothing-like-it\nPUSH_TOKEN=${TOKEN}\n` });
  const refused = await runCli(d.sb, d.project, ['config', 'delivery', '--credential', 'file:WRONG', '--json']);
  assert.match(refused.json<ErrorRecord>().error.message, /^Nothing was changed: GitHub did not take the token kept at file:WRONG/);
  const view = (await runCli(d.sb, d.project, ['config', 'delivery', '--credential', 'file:PUSH_TOKEN', '--json'])).json<ConfigView>();
  assert.deepEqual([view.delivery.way === 'request' ? view.delivery.credential : null, view.remoteTrial?.problem], ['file:PUSH_TOKEN', null]);

  // The server goes away: the result waits, and is sent once it is back.
  const port = Number(new URL(server.web).port);
  const second = await submit(d, 'Now with a token');
  const proposed = await until(d, second, 'the proposal', pendingKind('approve_revision'));
  server.stop();
  await decideOk(d, 'approve', second, proposed.stateVersion);
  const waiting = await waits(d, second, 'push_waits');
  assert.equal(waiting.nextAction.actor, 'service');
  const ran = waiting.latestReview?.criteria.find((c) => c.criterionId === 'B')?.evidence?.runs?.[0]?.outputTail ?? '';
  assert.match(ran, /^PATH=/m);
  assert.ok(ran.startsWith('from here'), 'nothing of it was cut off');
  assert.doesNotMatch(ran, /SSH_AUTH_SOCK|GH_TOKEN|tok-/, 'a check sees nothing of a login');
  assert.deepEqual(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM attempts WHERE order_id = ? AND purpose = \'execute\'', second), [{ n: 1 }], 'the one who worked found no login either');
  server = httpGit(join(d.sb.base, 'srv'), TOKEN, port);
  const sent = await waits(d, second, 'request_to_open');
  assert.equal(commitThere(d, `vigivela/${second}`), sent.place?.commit);
  const calls = (await runCli(d.sb, d.project, ['report', second, '--calls', '--json'])).stdout;
  for (const [what, text] of [['a check', ran], ['a call', calls], ['the log', d.service.log()], ['the status', JSON.stringify(sent)]] as const) assert.equal(text.includes(TOKEN), false, `${what} holds no token`);
});

test('a secret in the change goes back to be taken out; what still looks like one is sent only on the owner\'s word; and their word closes an order whose merge cannot be seen', async () => {
  const [SECRET, OTHER] = ['p8Qz-41kd-Lr77-vN', 'm3Xw-90ht-Bq21-cJ'];
  const d = await withRemote([{ match: 'connect', intake: [drafted('app.txt', 'connect', { budget: { maxTokens: null, maxAttempts: 4 } })], execute: [writes('app.txt', `connect with ${SECRET}\n`), writes('app.txt', `connect, still with ${SECRET}\n`), writes('app.txt', `connect with ${SECRET}\nand ${OTHER}\n`), writes('app.txt', 'connect, by mail\n')] }]);
  await writeFiles(d.project, { '.env': `DATABASE_PASSWORD=${SECRET}\nMAIL_PASSWORD=${OTHER}\n` });
  git(d.project, 'branch', 'only-here');
  const nowhere = await runCli(d.sb, d.project, ['init', '--accept-discovered', '--deliver', 'request', '--main-line', 'only-here', '--json']);
  assert.match(nowhere.json<ErrorRecord>().error.message, /^Nothing was saved: there is no branch only-here at origin\. Push it there first/);
  await choose(d);
  const orderId = await approved(d, 'Have it connect');
  const held = await waits(d, orderId, 'secret_found');
  assert.match(held.waiting?.detail ?? '', /Nothing was sent to origin, because it holds what may be a secret: app\.txt line 1 holds the value of DATABASE_PASSWORD in \.env/);
  assert.equal(JSON.stringify(held).includes(SECRET), false);
  assert.equal(commitThere(d, `vigivela/${orderId}`), '');
  const told = readFileSync(d.asked, 'utf8').split('\n').filter((l) => /"purpose":"execute"/.test(l));
  assert.equal(told.length, 2);
  assert.match(told[1] ?? '', /"returnReason":"[^"]*app\.txt line 1 holds the value of DATABASE_PASSWORD in \.env\. Nothing was sent\. Take it out/, 'the one who wrote it was told');
  assert.equal(told[1]?.includes(SECRET), false);

  assert.equal((await runCli(d.sb, d.project, ['push', orderId, '--json'])).json<PushResult>().sent, false);
  assert.equal((await runCli(d.sb, d.project, ['push', orderId, '--anyway', '--at', String(held.stateVersion - 1), '--json'])).json<ErrorRecord>().error.code, 'stale_state');
  const anyway = (await runCli(d.sb, d.project, ['push', orderId, '--anyway', '--at', String(held.stateVersion), '--json'])).json<PushResult>();
  assert.equal(anyway.sent, true, JSON.stringify(anyway));
  assert.equal(commitThere(d, `vigivela/${orderId}`), held.place?.commit);

  // Their word was for that content: what is made after a return is searched like any other.
  const sent = await waits(d, orderId, 'request_to_open');
  await decideOk(d, 'return', orderId, sent.stateVersion, 'Mail too');
  const again = await waits(d, orderId, 'secret_found');
  assert.match(again.waiting?.detail ?? '', /app\.txt line 2 holds the value of MAIL_PASSWORD in \.env/);
  assert.equal(commitThere(d, `vigivela/${orderId}`), held.place?.commit);
  // Returned, it is taken out: what is sent then is what was put right, and not the commit that was held back.
  await decideOk(d, 'return', orderId, again.stateVersion, 'Take it out');
  const right = await waits(d, orderId, 'request_to_open');
  assert.equal(commitThere(d, `vigivela/${orderId}`), right.place?.commit);
  assert.equal(git(d.there, 'show', `vigivela/${orderId}:app.txt`), 'connect, by mail');
  assert.equal(git(d.there, 'log', '--format=%H', `-S${OTHER}`, `vigivela/${orderId}`), '');

  // Merged with more in it and under a text of its own: git cannot see that, and once the branch is gone the owner is asked.
  writeFileSync(join(d.other, 'app.txt'), 'connect, by hand\n');
  git(d.other, 'commit', '-q', '-a', '-m', 'All of it');
  git(d.other, 'push', '-q', 'origin', 'main', `:vigivela/${orderId}`);
  const gone = await waits(d, orderId, 'request_gone');
  assert.match(gone.nextAction.description, new RegExp(`^Was it merged\\? If so: vigivela take ${orderId} --at ${gone.stateVersion} --merged\\.`));
  const said = await runCli(d.sb, d.project, ['take', orderId, '--merged', '--at', String(gone.stateVersion)]);
  assert.equal(said.code, 0, said.stderr);
  const { report: r } = await report(d, orderId);
  assert.deepEqual([r?.outcome, r?.delivery?.request?.seen], ['succeeded', 'said']);
});

test('stopped hard after the push, the order finds its branch there; it goes back to work with what somebody added, and cancelled it says what stays there', async () => {
  const d = await withRemote([{ match: 'line', intake: [drafted('app.txt', 'T')], execute: [writes('app.txt', 'one\nTwo\nthree\n'), writes('app.txt', 'one\nTWO\nthree\n')] }]);
  await choose(d);
  await d.service.stop();
  d.sb.env.VIGIVELA_TEST_FAULT = 'crash_after_push';
  d.service = await startService(d.sb);
  const orderId = await approved(d, 'Change the line');
  const branch = `vigivela/${orderId}`;
  assert.equal(await d.service.exited, null);
  const first = commitThere(d, branch);
  assert.notEqual(first, '');
  delete d.sb.env.VIGIVELA_TEST_FAULT;
  d.service = await startService(d.sb);
  const open = await waits(d, orderId, 'request_to_open');
  assert.deepEqual([open.place?.commit, commitThere(d, branch)], [first, first], 'no second commit');

  git(d.other, 'fetch', '-q', 'origin');
  git(d.other, 'switch', '-q', branch);
  writeFileSync(join(d.other, 'theirs.txt'), 'theirs\n');
  git(d.other, 'add', '-A');
  git(d.other, 'commit', '-q', '-m', 'theirs');
  git(d.other, 'push', '-q', 'origin', branch);
  const seen = await until(d, orderId, 'their commit', (s) => s.place?.request?.added === 1);
  await decideOk(d, 'return', orderId, seen.stateVersion, 'Louder.');
  const again = await until(d, orderId, 'the second result', (s) => s.waiting?.cause === 'request_to_open' && s.stateVersion > seen.stateVersion);
  assert.equal(commitThere(d, branch), again.place?.commit);
  assert.equal(git(d.there, 'log', '--format=%s', `main..${branch}`), 'Change app.txt\ntheirs\nChange app.txt');
  assert.equal(git(d.there, 'show', `${branch}:app.txt`), 'one\nTWO\nthree');

  const cancelled = await decide(d, 'cancel', orderId, again.stateVersion, 'Not after all.');
  assert.match(cancelled.json<{ note?: string }>().note ?? '', new RegExp(`Still at origin: its branch ${branch}\\. Close it there`));
  await until(d, orderId, 'the directory to go', (s) => s.place?.directory === null && s.place.branchKept !== null);
  assert.equal(commitThere(d, branch), again.place?.commit, 'nothing is deleted there');
  assert.equal(existsSync(join(d.sb.stateDir, 'orders', orderId, 'tree')), false);
});

test('with gh, named by the owner, the request is made for them, and Vigivela sees what git cannot: a merge with more in it, and one closed without a merge', async () => {
  const gh = programStandIn(join(await makeTempDir('vgv-bin-'), 'bin'), 'gh');
  const d = await withRemote([{ match: 'line', intake: [drafted('app.txt', 'TWO')], execute: [writes('app.txt', 'one\nTWO\nthree\n')] }], {}, {}, { PATH: `${gh.dir}:${process.env.PATH ?? ''}` });
  const server = httpGit(join(d.sb.base, 'srv'), null);
  addCleanup(() => Promise.resolve(server.stop()));
  git(d.project, 'remote', 'set-url', 'origin', `${server.web}/owner/app.git`);
  await choose(d, '--service', 'github');
  gh.fail('To get started with GitHub CLI, please run:  gh auth login');
  const named = (...args: string[]): ReturnType<typeof runCli> => runCli(d.sb, d.project, ['config', 'delivery', ...args, '--json']);
  assert.match((await named('gh')).json<ErrorRecord>().error.message, /^Nothing was changed: gh: To get started with GitHub CLI, please run: {2}gh auth login\.$/);
  assert.match((await named('glab')).json<ErrorRecord>().error.message, /glab makes requests at GitLab, and origin is at GitHub/);
  gh.fail(null);
  const view = (await named('gh')).json<ConfigView>();
  assert.deepEqual([view.delivery.way === 'request' ? view.delivery.with : null, view.remoteTrial?.problem], ['gh', null]);

  // Merged together with other changes, under a text of their own: only the service can tell.
  const one = await approved(d, 'Change the line');
  const open = await waits(d, one, 'request_open');
  assert.equal(open.place?.request?.address, 'https://service.example/owner/app/pull/1');
  assert.match(gh.requests()[0]?.body ?? '', new RegExp(one));
  writeFileSync(join(d.other, 'app.txt'), 'one\nTWO, and more\nthree\n');
  git(d.other, 'commit', '-q', '-a', '-m', 'All of it');
  git(d.other, 'push', '-q', 'origin', 'main');
  const merge = git(d.other, 'rev-parse', 'main');
  gh.change((all) => Object.assign(all[0] ?? {}, { state: 'MERGED', commit: merge }));
  assert.equal((await until(d, one, 'closure', inState('closed'))).outcome, 'succeeded');
  const merged = (await report(d, one)).report;
  assert.deepEqual([merged?.delivery?.request?.seen, merged?.delivery?.takenIn], ['told', merge]);

  // A fault is found in it: every further request says that too many had one.
  const told = await runCli(d.sb, d.project, ['fault', one, 'The line is wrong.']);
  assert.deepEqual([told.code, told.stdout.split(' It counts')[0]], [0, `Recorded: order ${one} had a fault.`]);

  // gh fails when the request is to be made: the branch is there, the owner can open it, and gh makes it at the next look.
  const second = await submit(d, 'Change the line again');
  const proposed = await until(d, second, 'the proposal', pendingKind('approve_revision'));
  gh.fail('HTTP 502: Bad Gateway');
  await decideOk(d, 'approve', second, proposed.stateVersion);
  assert.match((await waits(d, second, 'request_to_open')).waiting?.detail ?? '', /Its pull request is not opened yet \(gh: HTTP 502: Bad Gateway\)\./);
  gh.fail(null);
  const back = await waits(d, second, 'request_open');
  assert.match(gh.requests()[1]?.body ?? '', /^## Please note\n\n- None of the project's own tests and checks was run on this result\.\n- The last result taken in here had a fault\./);
  const early = await runCli(d.sb, d.project, ['fault', second, 'The line is wrong.']);
  assert.match(early.stderr, new RegExp(`order ${second} still waits for you\\. To have it put right: vigivela return ${second} "<what is wrong>" --at ${back.stateVersion}\\n$`));
  gh.change((all) => Object.assign(all[1] ?? {}, { state: 'CLOSED' }));
  assert.equal((await until(d, second, 'closure', inState('closed'))).outcome, 'cancelled');
  assert.match((await report(d, second)).report?.reason ?? '', /^The pull request was closed at GitHub without a merge \(https:\/\/service\.example\/owner\/app\/pull\/2\)\./);

  // An order cancelled here is closed there.
  const third = await approved(d, 'Change the line once more');
  const waiting = await waits(d, third, 'request_open');
  const cancelled = await decide(d, 'cancel', third, waiting.stateVersion, 'No.');
  assert.equal(cancelled.json<{ note?: string }>().note, 'Its pull request at GitHub is closed: https://service.example/owner/app/pull/3. Its branch is still there.');
  // Merged, closed there and closed from here: a removal of the project speaks of none of them.
  assert.match((await runCli(d.sb, d.project, ['project', 'remove'])).stdout, /Not touched: the project's directory, its code, the branches of its orders\./);
  assert.deepEqual(gh.requests().map((r) => r.state), ['MERGED', 'CLOSED', 'CLOSED']);

  const numbers = await runCli(d.sb, d.project, ['numbers', '--json']);
  const v = numbers.json<NumbersView>();
  assert.deepEqual(v.orders.map((o) => [o.orderId, o.stops, o.fault?.kind]), [[third, [], 'not_taken_in'], [second, [], 'not_taken_in'], [one, [], 'told']]);
  assert.deepEqual([v.alone, v.right, v.open, v.withdrawn, v.recent], [3, 0, 0, 0, { orders: 1, faults: 1, tooMany: true }]);
  assert.match((await runCli(d.sb, d.project, ['numbers'])).stdout, /\n {4}a fault was told later: The line is wrong\.\n/);
});
