// The control token. A request that acts in a person's name (submit, decide,
// accept, observe, stop) is taken only from an interface that can read the
// token of the running service. Anything else that reaches the socket can
// read, and nothing more; what is refused takes no effect, and is an entry of
// the journal that names nobody and never the token presented.
// A connection carries one request, a line of JSON, and the kernel says which
// process sent it: a process the service started never acts for a person, even
// with the token. A client that speaks HTTP, as an older one does, gets the
// health of protocol 2, and a new client stops a service that speaks HTTP.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { DecisionResult, ErrorRecord, JournalEntry, OrderStatus } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import { resolvePaths } from '../../src/core/paths.ts';
import { MAX_BODY_BYTES, PROTOCOL_VERSION, type HealthResult } from '../../src/core/protocol.ts';
import { addCleanup, CLI, cleanup, makeSandbox, queryDb, runCli, startService, waitFor } from '../helpers/harness.ts';
import { checksFile, controlToken, decide, decideOk, inState, pendingKind, proposal, script, serviceLine, serviceRpc, setup, status, submit, until, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

const SCRIPT = script([
  {
    match: 'result',
    intake: [{ respond: 'proposal', proposal: proposal() }],
    execute: [{ respond: 'artifacts', files: [{ path: 'result.txt', content: 'done\n' }] }],
  },
]);

function tokenPath(d: Drill): string {
  return join(d.sb.stateDir, 'control-token');
}

// Every row a person's request could have written.
function recorded(d: Drill): Record<string, number> {
  const count = (table: string): number => queryDb<{ n: number }>(d.sb, `SELECT count(*) AS n FROM ${table}`)[0]?.n ?? -1;
  return {
    orders: count('orders'),
    events: count('order_events'),
    requests: count('client_requests'),
    authorizations: count('authorizations'),
    checkSets: count('project_check_sets'),
    observations: count('observations'),
    sources: count('project_source_sets'),
  };
}

async function waitingForApproval(d: Drill): Promise<{ orderId: string; at: number }> {
  const orderId = await submit(d, 'Write the result');
  const proposed = await until(d, orderId, 'approval', pendingKind('approve_revision'));
  return { orderId, at: proposed.stateVersion };
}

test('the service writes a new token for each run, readable by its owner only, and removes it when it stops', async () => {
  const d = await setup(SCRIPT);
  const first = controlToken(d.sb);
  assert.match(first ?? '', /^[A-Za-z0-9_-]{43}$/);
  assert.equal(statSync(tokenPath(d)).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(d.sb.stateDir).filter((name) => name.startsWith('control-token')), ['control-token'], 'no temporary file is left');
  assert.equal(d.service.log().includes(first ?? 'none'), false, 'the log does not carry the token');

  assert.equal(await d.service.stop(), 0);
  assert.equal(existsSync(tokenPath(d)), false);

  d.service = await startService(d.sb);
  const second = controlToken(d.sb);
  assert.match(second ?? '', /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(second, first);

  // The token of the earlier run opens nothing.
  const { orderId, at } = await waitingForApproval(d);
  const stale = await serviceRpc<ErrorRecord>(d.sb, 'order.approve', { cwd: d.project, orderId, at, requestId: 'req-stale', requester: 'someone', text: null }, { token: first });
  assert.equal(stale.status, 403);
  assert.equal(stale.body.error.code, 'not_authorized');
});

test('without the token a request made for a person is refused and changes nothing; the refusal is an entry of the journal without the token; reading needs none', async () => {
  const d = await setup(SCRIPT, { '.vigivela/checks.json': checksFile([]) });
  const { orderId, at } = await waitingForApproval(d);
  const before = recorded(d);
  const token = controlToken(d.sb) ?? '';
  const decision = { cwd: d.project, orderId, at, requestId: 'req-none', requester: 'worker', text: 'x' };
  const checks = (await serviceRpc<{ file: { digest: string } }>(d.sb, 'checks.show', { cwd: d.project }, { token: null, via: null })).body;

  const attempts: [string, unknown][] = [
    ['order.approve', decision],
    ['order.reply', decision],
    ['order.return', decision],
    ['order.cancel', decision],
    ['order.retry', decision],
    ['order.fail', decision],
    ['order.revoke', decision],
    ['order.submit', { cwd: d.project, request: 'Write another result', requestId: 'req-sub', requester: 'worker' }],
    ['orders.submit', { cwd: d.project, forms: [{ name: 'a', request: 'a', lookAfter: false }], requestId: 'req-ords', requester: 'worker' }],
    ['series.submit', { cwd: d.project, title: 't', orders: [{ request: 'a', lookAfter: false }, { request: 'b', lookAfter: false }], requestId: 'req-ser', requester: 'worker' }],
    ['series.cancel', { cwd: d.project, seriesId: 'ser_1', text: 'x', requestId: 'req-can', requester: 'worker' }],
    ['checks.accept', { cwd: d.project, digest: checks.file.digest, requester: 'worker' }],
    ['order.observe', { cwd: d.project, orderId, kind: 'missed_defect', reviewId: null, criterionId: null, value: null, note: 'n', requestId: 'req-obs', requester: 'worker' }],
    ['project.init', { cwd: d.project, path: null, mode: 'accept', add: [], exclude: [] }],
    ['shutdown', {}],
  ];
  for (const sender of [{ token: null }, { token: 'x'.repeat(43) }, { token: `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}` }, { token: '' }]) {
    for (const [method, params] of attempts) {
      const refused = await serviceRpc<ErrorRecord>(d.sb, method, params, sender);
      assert.equal(refused.status, 403, `${method} with ${JSON.stringify(sender)}`);
      assert.equal(refused.body.error.code, 'not_authorized', method);
      assert.deepEqual(refused.body.error.details, { tokenPath: tokenPath(d) }, 'the refusal names the file, not the value');
      assert.equal(JSON.stringify(refused.body).includes(token), false);
    }
  }
  // An unreadable body is not looked at before the caller is admitted.
  assert.equal((await serviceRpc<ErrorRecord>(d.sb, 'order.approve', 'not an object', { token: null })).body.error.code, 'not_authorized');

  assert.deepEqual(recorded(d), before, 'nothing was changed');
  // Each refusal is an entry, up to sixty in a minute (RefusalBound): the method tried, the code, nobody as the actor, and never the value presented.
  const refusals = queryDb<{ kind: string; actor: string; outcome: string; code: string }>(d.sb, "SELECT kind, actor, outcome, code FROM journal WHERE outcome <> 'done' ORDER BY entry_id");
  assert.equal(refusals.length, Math.min(4 * attempts.length + 1, 60));
  assert.deepEqual([...new Set(refusals.map((r) => `${r.actor} ${r.outcome} ${r.code}`))], ['unknown refused not_authorized']);
  assert.deepEqual([...new Set(refusals.map((r) => r.kind))].sort(), attempts.map(([method]) => method).sort());
  const journalText = JSON.stringify(queryDb(d.sb, 'SELECT * FROM journal'));
  assert.equal(journalText.includes(token), false, 'no entry carries the token');
  assert.equal(journalText.includes('x'.repeat(43)), false, 'no entry carries the token presented');
  const still = await status(d, orderId);
  assert.equal(still.stateVersion, at);
  assert.equal(still.pendingDecision?.kind, 'approve_revision');
  const log = d.service.log();
  assert.match(log, /refused order\.approve: the control token was missing or wrong/);
  assert.match(log, /refused shutdown: the control token was missing or wrong/);
  assert.equal(log.includes(token), false, 'the log does not carry the token');

  // Reading is open to whatever reaches the socket.
  for (const [method, params] of [
    ['health', {}],
    ['order.status', { cwd: d.project, orderId }],
    ['order.list', { cwd: d.project }],
    ['order.report', { cwd: d.project, orderId }],
    ['checks.show', { cwd: d.project }],
    ['project.init', { cwd: d.project, path: null, mode: 'preview', add: [], exclude: [] }],
  ] as [string, unknown][]) {
    assert.equal((await serviceRpc<unknown>(d.sb, method, params, { token: null, via: null })).status, 200, method);
  }
  assert.deepEqual(recorded(d), before);

  // With the token, an interface has to say which one it is.
  for (const via of [null, 'executor', '']) {
    const unnamed = await serviceRpc<ErrorRecord>(d.sb, 'order.approve', decision, { via });
    assert.equal(unnamed.status, 400, String(via));
    assert.equal(unnamed.body.error.code, 'invalid_request');
  }
  assert.deepEqual(recorded(d), before);
  assert.match(d.service.log(), /refused order\.approve: no known interface was named/);
});

test('a decision records the interface it came through, on the events it wrote and on no other', async () => {
  const d = await setup(SCRIPT);
  const { orderId, at } = await waitingForApproval(d);
  const approved = await decide(d, 'approve', orderId, at);
  assert.equal(approved.code, 0, approved.stdout + approved.stderr);
  await until(d, orderId, 'closure', inState('closed'));
  const events = queryDb<{ kind: string; actor: string; interface: string | null }>(d.sb, 'SELECT kind, actor, interface FROM order_events WHERE order_id = ? ORDER BY event_id', orderId);
  const byPerson = events.filter((e) => e.actor.startsWith('person:'));
  assert.ok(byPerson.length >= 1, JSON.stringify(events));
  assert.deepEqual([...new Set(byPerson.map((e) => e.interface))], ['cli']);
  assert.deepEqual([...new Set(events.filter((e) => !e.actor.startsWith('person:')).map((e) => e.interface))], [null]);

  // A second interface is recorded under its own name.
  const second = await submit(d, 'Write the result again');
  const proposed = await until(d, second, 'approval', pendingKind('approve_revision'));
  const cancelled = await serviceRpc<DecisionResult>(d.sb, 'order.cancel', { cwd: d.project, orderId: second, at: proposed.stateVersion, requestId: 'req-plugin', requester: 'someone', text: 'not needed' }, { via: 'plugin' });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.deepEqual(
    queryDb<{ interface: string | null }>(d.sb, "SELECT interface FROM order_events WHERE order_id = ? AND kind = 'cancelled'", second),
    [{ interface: 'plugin' }],
  );
});

test('the CLI of a process that cannot read the token decides nothing', async () => {
  if (process.getuid?.() === 0) return; // every file is readable to root
  const d = await setup(SCRIPT);
  const { orderId, at } = await waitingForApproval(d);
  const before = recorded(d);
  chmodSync(tokenPath(d), 0o000);
  try {
    const refused = await decide(d, 'approve', orderId, at);
    assert.equal(refused.code, 1, refused.stdout + refused.stderr);
    assert.equal(refused.json<ErrorRecord>().error.code, 'not_authorized');
    const submitted = await runCli(d.sb, d.project, ['submit', 'Write the result twice', '--json']);
    assert.equal(submitted.code, 1);
    assert.equal(submitted.json<ErrorRecord>().error.code, 'not_authorized');
    // It can still read.
    const seen = await runCli(d.sb, d.project, ['status', orderId, '--json']);
    assert.equal(seen.code, 0);
    assert.equal(seen.json<OrderStatus>().stateVersion, at);
    assert.deepEqual(recorded(d), before);
  } finally {
    chmodSync(tokenPath(d), 0o600);
  }
  // With the token readable again, the same decision goes through.
  const approved = await decide(d, 'approve', orderId, at);
  assert.equal(approved.code, 0, approved.stdout + approved.stderr);
});

// --- Which process asked ---------------------------------------------------------------------------------------

// The second order's work runs a process through the service, with the wall off, that runs the CLI to approve the
// first order: as an agent that could read the token might approve its own work. What it runs is written once the first
// order waits, into act.sh beside the script.
const UNDER_SERVICE = script([
  {
    match: 'result',
    intake: [{ respond: 'proposal', proposal: proposal() }],
    execute: [{ respond: 'artifacts', files: [{ path: 'result.txt', content: 'done\n' }] }],
  },
  {
    match: 'approve the other',
    intake: [{ respond: 'proposal', proposal: proposal() }],
    execute: [{ respond: 'artifacts', spawn: ['sh', '-c', 'exec sh "$(dirname "$VIGIVELA_TEST_EXECUTOR")/act.sh"'], spawnWaits: true, files: [{ path: 'result.txt', content: 'done\n' }] }],
  },
]);

test('a decision sent by a process the service started is refused, even with the token, and recorded with fromService', async () => {
  const d = await setup(UNDER_SERVICE, {}, 'project', { VIGIVELA_WALL: 'off' });
  const { orderId, at } = await waitingForApproval(d);
  const out = join(d.sb.base, 'act.out');
  writeFileSync(join(d.sb.base, 'act.sh'), `cd '${d.project}' && VIGIVELA_NO_AUTOSTART=1 '${CLI}' approve ${orderId} --at ${at} --json > '${out}' 2>&1; echo "exit $?" >> '${out}'\n`);
  const other = await submit(d, 'approve the other order');
  const proposed = await until(d, other, 'the second approval', pendingKind('approve_revision'));
  await decideOk(d, 'approve', other, proposed.stateVersion);
  const told = await waitFor('the act of the process under the service', async () => {
    const text = existsSync(out) ? readFileSync(out, 'utf8') : '';
    return /exit \d+/.test(text) ? text : undefined;
  });
  assert.match(told, /exit 1/, told);
  assert.match(told, /"code": "not_authorized"/, told);
  assert.match(told, /a process the service started/, told);

  const refused = queryDb<{ caller: string; actor: string; code: string; order_id: string | null }>(d.sb, "SELECT caller, actor, code, order_id FROM journal WHERE kind = 'order.approve' AND outcome = 'refused'");
  assert.equal(refused.length, 1, JSON.stringify(refused));
  assert.deepEqual([refused[0]?.code, refused[0]?.actor], ['not_authorized', 'unknown']);
  const caller = JSON.parse(refused[0]?.caller ?? 'null') as JournalEntry['caller'];
  assert.equal(caller?.reported?.program, 'vigivela');
  const proven = caller?.proven;
  assert.ok(proven && !('unproven' in proven), JSON.stringify(proven));
  assert.equal(proven.fromService, true);
  assert.equal(proven.pid, caller?.reported?.pid);
  assert.ok(proven.parents.some((p) => p.pid === d.service.pid), `the service (${d.service.pid}) is among ${JSON.stringify(proven.parents)}`);
  assert.match(d.service.log(), /refused order\.approve: the request came from a process the service started/);
  // The first order still waits for its person, who approves it as before.
  const still = await status(d, orderId);
  assert.deepEqual([still.stateVersion, still.pendingDecision?.kind], [at, 'approve_revision']);
  await decideOk(d, 'approve', orderId, at);
});

test('a client that speaks HTTP gets the health of protocol 2 whatever it asks; a request over the bound is refused as before; neither changes anything; an answer past what a socket takes at once arrives whole', async () => {
  const d = await setup(SCRIPT);
  const socket = join(d.sb.runtimeDir, 'vigivela.sock');
  const before = recorded(d);
  const entries = (): number => queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM journal')[0]?.n ?? -1;
  const written = entries();
  // What an older client sends: POST /rpc/<method>, with its token in a header for an act.
  const token = controlToken(d.sb) ?? '';
  for (const [method, headers] of [['health', {}], ['shutdown', { authorization: `Bearer ${token}`, 'x-vigivela-interface': 'cli' }]] as const) {
    const res = await fetch(`http://localhost/rpc/${method}`, { unix: socket, method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}' });
    assert.equal(res.status, 200, method);
    const health = (await res.json()) as HealthResult;
    assert.deepEqual([health.service, health.protocolVersion, health.pid, health.stateDir], ['vigivela', 2, d.service.pid, d.sb.stateDir], method);
    // An older client needs protocol 1 and refuses any other: it says that the versions differ.
    assert.notEqual(health.protocolVersion, 1);
  }
  // Parameters over the bound are refused, as the service refused a body over it.
  const big = await serviceRpc<ErrorRecord>(d.sb, 'order.observe', { cwd: d.project, orderId: 'ord_none', kind: 'missed_defect', note: 'x'.repeat(MAX_BODY_BYTES), requestId: 'req-big' });
  assert.equal(big.status, 400);
  assert.equal(big.body.error.code, 'invalid_request');
  assert.match(big.body.error.message, new RegExp(`larger than the service accepts \\(${MAX_BODY_BYTES} bytes\\)`));
  // And a line far past it, which the service stops reading.
  const far = await serviceLine(d.sb, `${'x'.repeat(3 * MAX_BODY_BYTES)}\n`);
  assert.deepEqual([far.ok, far.ok ? null : far.error.code], [false, 'invalid_request'], JSON.stringify(far).slice(0, 300));
  assert.deepEqual(recorded(d), before);
  assert.equal(entries(), written, 'nothing of it is an entry');
  // The service goes on: it did not stop for the older client's shutdown.
  assert.equal((await runCli(d.sb, d.project, ['list', '--json'])).code, 0);
  // An answer of about 2 MB, more than one write of a socket takes: the service writes the rest as the client reads.
  const run = ['echo', ...Array.from({ length: 8 }, (_, i) => `${i}`.repeat(4000))];
  writeFileSync(join(d.project, '.vigivela', 'checks.json'), checksFile(Array.from({ length: 64 }, (_, i) => ({ name: `long-${i}`, expected: 'It prints.', run }))));
  const shown = await runCli(d.sb, d.project, ['checks', '--json']);
  assert.equal(shown.code, 0, shown.stderr.slice(0, 300));
  assert.ok(shown.stdout.length > 2_000_000, String(shown.stdout.length));
  assert.deepEqual(shown.json<{ file: { checks: { run: string[] }[] } | null }>().file?.checks?.at(-1)?.run, run);
});

// A connection of the test's own to the service's socket: what came back, and when it closed. `pauseAtFirst` stops
// reading once the first part of the answer came, as a client that never reads the rest would; after `resume()` it
// reads on to the close. (Bun 1.4 hands a resumed socket what was still queued before it reports the close; a pause at
// every part would stop it again at the next part and never see the close.)
async function connection(socketPath: string, o: { pauseAtFirst?: boolean } = {}) {
  let text = '';
  let paused = false;
  const first = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const socket = await Bun.connect({
    unix: socketPath,
    socket: {
      data(s, chunk) {
        text += chunk.toString('utf8');
        if (o.pauseAtFirst && !paused) {
          paused = true;
          s.pause();
        }
        first.resolve();
      },
      close: () => closed.resolve(),
      error: () => closed.resolve(),
    },
  });
  return { socket, text: () => text, first: first.promise, closed: closed.promise };
}

// What `promise` gives, or a failure naming `what` once `ms` passed without it.
async function within<T>(what: string, promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`${what}: not within ${ms} ms`)), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

test('a connection that sends no end of its line, or stops reading its answer, is closed after the idle time and holds no stop; a second line gets no answer', async () => {
  const d = await setup(SCRIPT, {}, 'project', { VIGIVELA_TEST_TIMES: 'idle_close_ms=300' });
  const socketPath = join(d.sb.runtimeDir, 'vigivela.sock');
  const line = (method: string, params: unknown = {}): string => `${JSON.stringify({ protocol: PROTOCOL_VERSION, method, interface: null, token: null, caller: null, params })}\n`;
  const answers = (text: string): { ok: boolean; result?: HealthResult }[] => text.split('\n').filter(Boolean).map((l) => JSON.parse(l));

  // A line that never ends: closed after the idle time, without an answer.
  const unended = await connection(socketPath);
  unended.socket.write(line('health').trimEnd());
  await within('the connection without an end of line is closed', unended.closed, 5000);
  assert.equal(unended.text(), '');

  // Two lines at once: the first is answered, the second is not read, and the connection closes.
  const two = await connection(socketPath);
  two.socket.write(line('health') + line('health'));
  await within('the connection with two lines is closed', two.closed, 5000);
  assert.deepEqual(answers(two.text()).map((a) => [a.ok, a.result?.pid]), [[true, d.service.pid]]);

  // An answer of about 4 MB to a client that stops reading after its first part: it does not hold the stop.
  const run = ['echo', ...Array.from({ length: 16 }, (_, i) => `${i % 10}`.repeat(4000))];
  writeFileSync(join(d.project, '.vigivela', 'checks.json'), checksFile(Array.from({ length: 64 }, (_, i) => ({ name: `long-${i}`, expected: 'It prints.', run }))));
  const unread = await connection(socketPath, { pauseAtFirst: true });
  unread.socket.write(line('checks.show', { cwd: d.project }));
  await within('the first part of the large answer', unread.first, 5000);
  const stopped = await runCli(d.sb, d.project, ['service', 'stop', '--json']);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  const code = await within('the service ends after "vigivela service stop"', d.service.exited, 10_000).catch(async (error: unknown) => {
    await d.service.kill();
    throw error;
  });
  assert.equal(code, 0);
  // A paused client is not told of the close on a Mac (it reads nothing, so it sees no end): it reads again, takes
  // what the socket still held, and then finds the connection closed.
  unread.socket.resume();
  await within('the unread connection is closed', unread.closed, 5000);
  assert.ok(unread.text().length < 4_000_000, 'the client read only part of the answer');
});

// A stand-in for a service of the version before, on the socket the client looks at: it speaks HTTP, says it speaks
// the protocol before this one, and stops when it is asked to with its token, as that service does.
test('a new client says that a service which speaks HTTP is older, and stops it as the older client did', async () => {
  const sb = await makeSandbox();
  const { socketPath } = resolvePaths(sb.env);
  mkdirSync(dirname(socketPath), { recursive: true, mode: 0o700 });
  mkdirSync(sb.stateDir, { recursive: true, mode: 0o700 });
  const token = 'o'.repeat(43);
  writeFileSync(join(sb.stateDir, 'control-token'), `${token}\n`, { mode: 0o600 });
  const health = { service: 'vigivela', protocolVersion: PROTOCOL_VERSION - 1, version: '0.0.9', pid: process.pid, stateDir: sb.stateDir, socketPath, startedAt: new Date().toISOString(), containment: { mode: 'off', detail: null } };
  const asked: { method: string; authorization: string | null; via: string | null }[] = [];
  const older = Bun.serve({
    unix: socketPath,
    fetch(request) {
      const method = new URL(request.url).pathname.replace('/rpc/', '');
      asked.push({ method, authorization: request.headers.get('authorization'), via: request.headers.get('x-vigivela-interface') });
      if (method === 'health') return Response.json(health);
      if (method === 'shutdown' && request.headers.get('authorization') === `Bearer ${token}`) {
        void older.stop();
        return Response.json({ schemaVersion: 1, stopping: true });
      }
      return Response.json({ schemaVersion: 1, error: { code: 'invalid_request', message: `Unknown method "${method}".` } }, { status: 400 });
    },
  });
  addCleanup(async () => void (await older.stop(true)));

  // Any other command names it older, with what to do.
  const listed = await runCli(sb, sb.base, ['list', '--json']);
  assert.equal(listed.code, EXIT.serviceUnavailable, listed.stdout + listed.stderr);
  const error = listed.json<ErrorRecord>().error;
  assert.equal(error.code, 'service_mismatch');
  assert.match(error.message, /older/);
  assert.match(error.message, /0\.0\.9/);
  assert.match(error.message, /vigivela service stop/);
  // The stop: asked over HTTP with the token and the interface, as the older client asked it.
  const stopped = await runCli(sb, sb.base, ['service', 'stop', '--json']);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  assert.deepEqual(stopped.json<{ stopped: boolean; pid: number }>(), { schemaVersion: 1, stopped: true, pid: process.pid });
  assert.deepEqual(asked.filter((a) => a.method === 'shutdown'), [{ method: 'shutdown', authorization: `Bearer ${token}`, via: 'cli' }]);
  assert.equal((await runCli(sb, sb.base, ['service', 'status', '--json'])).code, EXIT.serviceUnavailable, 'nothing answers any more');
});
