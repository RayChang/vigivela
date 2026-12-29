// An order whose result goes to a remote: why it waits and what its owner does then, the parameters of the two
// commands, the push in the owner's own terminal, and the looks at the remote. What git says is in remote.test.ts.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { passedOn, pushHere, withoutOptions, type GitRun } from '../../src/cli/push.ts';
import type { ProjectRemote } from '../../src/core/contracts.ts';
import { parseConfigDeliveryParams, parsePushParams } from '../../src/core/protocol.ts';
import { Engine } from '../../src/engine/engine.ts';
import { requestChoice, requestNext, requestWait } from '../../src/engine/requests.ts';
import type { Wall } from '../../src/engine/wall.ts';
import { RequestKeeper } from '../../src/service/requests.ts';
import { openDatabase, type Database } from '../../src/store/database.ts';
import { insertOrderRequest, insertOrderTree, recordDelivered, updateOrderRequest, type OrderRequestRow, type OrderTreeRow } from '../../src/store/deliveries.ts';
import { getOrderById, type OrderRow } from '../../src/store/orders.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';
import { gitAt } from '../helpers/remote.ts';
import { seedOrder, seedProject } from '../helpers/waiting-orders.ts';

afterEach(cleanup);

const GITHUB: ProjectRemote = { name: 'origin', host: 'github.com', path: 'owner/app', web: 'https://github.com', service: 'github' };
const GITLAB: ProjectRemote = { ...GITHUB, host: 'gitlab.com', web: 'https://gitlab.com', service: 'gitlab' };
const TREE: OrderTreeRow = { orderId: 'ord_1', top: '/p', prefix: '', gitDir: '/p/.git', mainLine: 'main', base: 'b'.repeat(40), branch: 'vigivela/ord_1', goesTo: 'vigivela/ord_1', tree: '/s/tree', movesTo: null, readyAt: 't', delivered: 'c'.repeat(40), ignored: [], takenIn: null, merged: false, keptIn: null, removedAt: null, branchKept: null };
const ROW: OrderRequestRow = {
  orderId: 'ord_1', remote: GITHUB, offers: 1, secretFinds: 0, cleared: null, mainBefore: null, sent: 'c'.repeat(40), there: 'c'.repeat(40), added: 0, address: null, opens: null, notOpened: null,
  problem: null, problemDetail: null, problemTries: 0, nextTry: null, clash: [], gone: false, closed: false, seen: null,
};

test('each way an order can wait at the remote has a cause of its own, says why, and names what the owner does', () => {
  const at = '--at 7';
  const told = (row: Partial<OrderRequestRow>, facts: { looksByItself?: boolean; hasToken?: boolean } = {}): [string, string, string] => {
    const now = { ...ROW, ...row };
    const wait = requestWait(TREE, now, '/s/tree');
    return [wait.cause, wait.detail, requestNext(wait.cause, { orderId: 'ord_1', at, row: now, mainLine: 'main', branch: TREE.branch, looksByItself: true, hasToken: false, commands: ['take', 'return', 'cancel'], series: null, ...facts })];
  };
  const PR = 'https://github.com/owner/app/pull/3';
  const cases: [Partial<OrderRequestRow>, { looksByItself?: boolean; hasToken?: boolean }, string, RegExp, RegExp][] = [
    [{ address: PR, opens: 'request' }, {}, 'request_open', /Its pull request at GitHub waits for you to merge it\.$/, /merge it: https:\/\/github\.com\/owner\/app\/pull\/3\. Vigivela notices the merge .* To try the result first: vigivela open ord_1\. Or/],
    [{ address: PR, opens: 'request' }, { looksByItself: false }, 'request_open', /merge it/, /Vigivela sees the merge once you have fetched it \(git fetch\)/],
    [{ remote: GITLAB, address: 'x', opens: 'form', added: 2 }, {}, 'request_to_open', /Its merge request is not opened yet\. 2 commit\(s\) by somebody else/, /^Open the merge request \(its address, .* under "merge request" in vigivela status ord_1\)/],
    [{ notOpened: 'gh: no login.' }, {}, 'request_to_open', /not opened yet \(gh: no login\)\./, /^Open a pull request for the branch vigivela\/ord_1 at GitHub, and merge it/],
    [{ clash: ['a.txt'] }, {}, 'request_clash', /change the same place in a\.txt\./, /^Bring main into the branch/],
    [{ gone: true, clash: ['a.txt'] }, {}, 'request_gone', /is no longer at GitHub/, /vigivela take ord_1 --at 7 --merged/],
    [{ sent: null, problem: 'login', problemDetail: 'no password.' }, {}, 'push_needs_login', /the login there needs you: no password\.$/, /^Run this in a terminal, where git can ask you: vigivela push ord_1\. Or vigivela take ord_1 --at 7/],
    [{ sent: null, problem: 'login', problemDetail: 'x' }, { hasToken: true }, 'push_needs_login', /needs you/, /^Put the token right/],
    [{ sent: null, problem: 'unreachable', problemDetail: 'x', nextTry: 'T' }, {}, 'push_waits', /could not be reached \(x\); it is sent as soon as that works/, /at T\. To have it now: vigivela push ord_1/],
    [{ sent: null, problem: 'moved', problemDetail: 'x' }, {}, 'push_refused', /It was not sent to GitHub: x\./, /^Put that right, then vigivela push ord_1/],
    [{ sent: null, problem: 'refused', problemDetail: 'x' }, {}, 'push_refused', /GitHub did not take it: x\./, /^Put that right/],
    [{ sent: null, problem: 'secret', problemDetail: 'x' }, {}, 'secret_found', /Nothing was sent to GitHub, because it holds what may be a secret: x\./, /vigivela push ord_1 --anyway --at 7\. Else/],
    [{ sent: null }, {}, 'not_taken_in', /is on the branch vigivela\/ord_1 \(commit cccccccccccc\) on this machine/, /./],
  ];
  for (const [row, facts, cause, detail, next] of cases) {
    const [c, d, n] = told(row, facts);
    assert.equal(c, cause);
    assert.match(d, detail);
    assert.match(n, next);
    // The way out is always named.
    assert.match(n, /vigivela (cancel|take) ord_1 /);
  }
  assert.match(requestWait({ ...TREE, ignored: ['.env'] }, ROW, '/s/tree').detail, /Not on the branch, because git ignores them: \.env\./);
});

test('the parameters of config delivery and push are checked where they come in', () => {
  const cwd = '/p';
  assert.deepEqual(parseConfigDeliveryParams({ cwd, with: 'gh' }), { cwd, with: 'gh', credential: null, requester: null });
  for (const bad of [{ with: 'hub' }, { with: 7 }, { credential: '' }, { credential: 'x'.repeat(513) }, { cwd: 'p' }]) assert.throws(() => parseConfigDeliveryParams({ cwd, ...bad }), (e: { code?: string }) => e.code === 'invalid_request', JSON.stringify(bad));

  const push = { cwd, orderId: 'ord_1' };
  assert.deepEqual(parsePushParams(push), { ...push, anyway: false, at: null, pushed: null, requester: null });
  const pushed = { commit: 'a'.repeat(40), said: 'remote: ok' };
  assert.deepEqual(parsePushParams({ ...push, pushed }).pushed, pushed);
  for (const bad of [{ anyway: true }, { at: 0 }, { at: 1.5 }, { pushed: { ...pushed, commit: 'main' } }, { pushed: { ...pushed, said: 'x'.repeat(65 * 1024) } }, { anyway: true, at: 2, pushed }]) {
    assert.throws(() => parsePushParams({ ...push, ...bad }), (e: { code?: string }) => e.code === 'invalid_request', JSON.stringify(bad).slice(0, 60));
  }
});

test('the push in the terminal is made again without what the server is asked, where it takes no such options', async () => {
  const terminal = { cwd: '/p', args: ['push', '-o', 'merge_request.create', '-o', 'merge_request.title=-o', 'origin', 'x:refs/heads/y'], commit: 'a'.repeat(40) };
  assert.deepEqual(withoutOptions(terminal.args), ['push', 'origin', 'x:refs/heads/y']);
  const runs: (readonly string[])[] = [];
  const answers = (...list: GitRun[]) => (_: string, args: readonly string[]): Promise<GitRun> => {
    runs.push(args);
    return Promise.resolve(list.shift() ?? { code: 1, said: '' });
  };
  assert.deepEqual(await pushHere(terminal, answers({ code: 128, said: 'fatal: the receiving end does not support push options' }, { code: 0, said: 'remote: x' })), { commit: terminal.commit, said: 'remote: x' });
  assert.deepEqual(runs, [terminal.args, withoutOptions(terminal.args)]);
  assert.equal(await pushHere(terminal, answers({ code: 128, said: 'Permission denied' })), null);
  assert.equal(passedOn('Writing: 50%\rWriting: 100%\nremote: \u001b[1A\u001b[2Kall is well\n'), 'Writing: 50%\rWriting: 100%\nremote: [1A[2Kall is well\n', 'the words of the server cannot steer the terminal');
  assert.equal(runs.length, 3);
});

test('a choice keeps the program and the token for the same remote only, and is refused where the service is not known', async () => {
  const root = join(await makeTempDir('vgv-choice-'), 'p');
  mkdirSync(root);
  gitAt(root, 'init', '-q', '-b', 'main');
  gitAt(root, 'remote', 'add', 'origin', 'https://github.com/owner/app.git');
  const former = { way: 'request' as const, mainLine: 'main', remote: GITHUB, with: 'gh' as const, credential: 'file:TOKEN' };
  assert.deepEqual(await requestChoice(root, 'main', { remote: null, service: null }, former), former);
  gitAt(root, 'remote', 'set-url', 'origin', 'https://github.com/owner/other.git');
  assert.deepEqual(await requestChoice(root, 'main', { remote: null, service: null }, former), { ...former, remote: { ...GITHUB, path: 'owner/other' }, with: 'git', credential: null });
  gitAt(root, 'remote', 'set-url', 'origin', 'https://git.company.example/owner/app.git');
  await assert.rejects(requestChoice(root, 'main', { remote: null, service: null }, former), /cannot tell which service git\.company\.example is\. Say it: --service github/);
  assert.equal((await requestChoice(root, 'main', { remote: null, service: 'gitlab' }, former)).remote.service, 'gitlab');
  // A program that is named takes the place of the one before, and has to be that of the service.
  gitAt(root, 'remote', 'set-url', 'origin', 'https://github.com/owner/app.git');
  assert.equal((await requestChoice(root, 'main', { remote: null, service: null, with: 'git' }, former)).with, 'git');
  await assert.rejects(requestChoice(root, 'main', { remote: null, service: null, with: 'glab' }, former), /glab makes requests at GitLab, and origin is at GitHub/);
});

test('orders somebody asks about are looked at one after the other, and not again right after', async () => {
  const looked: string[] = [];
  let under = 0;
  const engine = {
    lookAtRequest: async (orderId: string): Promise<void> => {
      under += 1;
      assert.equal(under, 1, 'one at a time');
      await Promise.resolve();
      looked.push(orderId);
      under -= 1;
      if (orderId === 'ord_2') throw new Error('no such remote');
    },
  } as unknown as Engine;
  const db = { query: () => ({ get: () => ({ remote: '{}', clash: '[]', gone: 0 }) }) } as unknown as Database;
  const said: string[] = [];
  const keeper = new RequestKeeper({ db, engine, env: {}, log: (line) => said.push(line) });
  const row = (orderId: string, more: Partial<OrderRow> = {}): OrderRow => ({ orderId, state: 'waiting_for_person', pendingDecision: { kind: 'take_in' }, ...more }) as OrderRow;
  const rows = [row('ord_1'), row('ord_2'), row('ord_3'), row('ord_4', { state: 'closed' }), row('ord_5', { pendingDecision: { kind: 'approve_revision' } as OrderRow['pendingDecision'] })];
  await keeper.refresh(rows);
  await keeper.refresh(rows);
  assert.deepEqual(looked, ['ord_1', 'ord_2', 'ord_3']);
  assert.deepEqual(said, ['requests: order ord_2 could not be looked at: no such remote']);
  await keeper.stop();
  await keeper.refresh([row('ord_6')]);
  assert.equal(looked.length, 3);
});

test('what a slow look found of an earlier result does not close an order whose newer result waits', async () => {
  const dir = await makeTempDir('vgv-news-');
  const db = openDatabase(join(dir, 'test.db'));
  const wall: Wall = { containment: { mode: 'bwrap', detail: null }, wrap: () => Promise.reject(new Error('none')), refuses: () => null, environment: (env) => env, close: () => Promise.resolve() };
  const engine = new Engine({ db, executors: () => null, log: () => {}, now: () => new Date().toISOString(), workBase: join(dir, 'work'), wall });
  try {
    const orderId = seedOrder(db, seedProject(db, join(dir, 'acme'), 'claude-code', 'subscription:max'), { cause: 'question', step: 'deliver' });
    const [first, second] = ['1'.repeat(40), '2'.repeat(40)];
    insertOrderTree(db, { orderId, top: dir, prefix: '', gitDir: join(dir, '.git'), mainLine: 'main', base: '0'.repeat(40), branch: `vigivela/${orderId}`, tree: join(dir, 'tree') });
    insertOrderRequest(db, orderId, GITHUB);
    recordDelivered(db, orderId, second, []);
    updateOrderRequest(db, orderId, { sent: second, there: second, offers: 2 });
    db.run('UPDATE orders SET pending_decision = ? WHERE order_id = ?', [JSON.stringify({ kind: 'take_in', branch: `vigivela/${orderId}`, commit: second, mainLine: 'main', commands: ['take', 'return', 'cancel'] }), orderId]);
    const state = (): unknown[] => [getOrderById(db, orderId)?.state, getOrderById(db, orderId)?.waiting?.cause];
    engine.requestNews(orderId, { of: first, became: { commit: '9'.repeat(40), how: 'merged', there: first, added: 0 } });
    engine.requestNews(orderId, { of: first, became: 'closed' });
    assert.deepEqual(state(), ['waiting_for_person', 'request_to_open']);
    engine.requestNews(orderId, { of: second, became: 'closed' });
    assert.equal(state()[0], 'closed');
  } finally {
    await engine.stop();
    db.close();
  }
});
