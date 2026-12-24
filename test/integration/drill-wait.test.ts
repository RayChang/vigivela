// `vigivela wait` and the mark in `vigivela list`: the owner learns of an order that waits for them by a command that
// ends (tasks/2026-12-20-notify-waiting-owner, sections 2 to 4).
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Socket, SocketListener } from 'bun';
import type { ErrorRecord, OrderList, OrderStatus } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import { addCleanup, CLI, cleanup, makeProject, runCli, shortTempDir, startService, waitFor, type CliResult, type Sandbox } from '../helpers/harness.ts';
import { acceptPolicy, decide, decideOk, inState, pendingKind, proposal, script, setup, status, submit, until, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

interface Waiting {
  ended: () => boolean;
  pid: number;
  result: Promise<CliResult>;
}

// `vigivela wait` in a process of its own, which may go on for as long as the test lets it. It asks ten times a second
// rather than every 2 seconds, and gives up after `gone` milliseconds if a test sets them (src/core/test-times.ts):
// the product's 2 and 30 seconds are in test/unit/test-times.test.ts.
function wait(d: Pick<Drill, 'sb' | 'project'>, args: string[] = [], options: { autostart?: boolean; gone?: number } = {}): Waiting {
  const times = `wait_look_ms=100${options.gone === undefined ? '' : `,wait_gone_ms=${options.gone}`}`;
  const env = { ...d.sb.env, VIGIVELA_TEST_TIMES: times, ...(options.autostart ? {} : { VIGIVELA_NO_AUTOSTART: '1' }) };
  const child = spawn(CLI, ['wait', ...args], { cwd: d.project, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  let ended = false;
  child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
  addCleanup(async () => void child.kill('SIGKILL'));
  const result = new Promise<CliResult>((resolve) => {
    child.once('close', (code) => {
      ended = true;
      resolve({ code, stdout, stderr, json: <T>() => JSON.parse(stdout) as T });
    });
  });
  return { ended: () => ended, pid: child.pid ?? -1, result };
}

// A wait whose looks a test can count, so that it waits until the wait has looked again rather than for a time. The
// wait talks to a socket of its own in front of the service's, which passes every request on. The socket goes away
// (`away`) before the service stops and comes back (`back`) after it has started, so that the wait finds no service
// there, as it would find none at the service's own socket.
interface Watched extends Waiting {
  // The methods the wait asked for, in order.
  asked: () => string[];
  away: () => Promise<void>;
  back: () => void;
  // The environment the wait runs in: a service it started would answer there.
  sb: Sandbox;
}

async function watched(d: Pick<Drill, 'sb' | 'project'>, args: string[] = [], options: { autostart?: boolean; gone?: number } = {}): Promise<Watched> {
  const dir = await shortTempDir();
  const socket = join(dir, 'vigivela.sock');
  const service = join(d.sb.runtimeDir, 'vigivela.sock');
  const asked: string[] = [];
  // Each connection of the wait is passed on to the service as it comes, and the service's answer back: the bytes as
  // they come, in both directions. The method of each request is read from its line, once the line has come.
  interface Pass {
    line: string;
    told: boolean;
    pending: Uint8Array[];
    service: Socket<undefined> | null;
  }
  let server: SocketListener<Pass> | undefined;
  const back = (): void => {
    rmSync(socket, { force: true });
    server = Bun.listen<Pass>({
      unix: socket,
      socket: {
        open(client) {
          client.data = { line: '', told: false, pending: [], service: null };
          void Bun.connect({
            unix: service,
            socket: {
              open(upstream) {
                client.data.service = upstream;
                for (const chunk of client.data.pending.splice(0)) upstream.write(chunk);
              },
              data: (_upstream, chunk) => void client.write(chunk),
              close: () => void client.end(),
              error: () => void client.end(),
            },
          }).catch(() => client.end());
        },
        data(client, chunk) {
          if (!client.data.told) {
            client.data.line += chunk.toString('utf8');
            const end = client.data.line.indexOf('\n');
            if (end >= 0) {
              client.data.told = true;
              asked.push((JSON.parse(client.data.line.slice(0, end)) as { method: string }).method);
            }
          }
          if (client.data.service) client.data.service.write(chunk);
          else client.data.pending.push(new Uint8Array(chunk));
        },
        close: (client) => void client.data?.service?.end(),
      },
    });
  };
  const away = async (): Promise<void> => {
    // As the service stops: nothing more is taken, and what is asked already is answered.
    server?.stop();
    server = undefined;
    rmSync(socket, { force: true });
  };
  back();
  addCleanup(away);
  const sb = { ...d.sb, env: { ...d.sb.env, VIGIVELA_RUNTIME_DIR: dir } };
  return { ...wait({ sb, project: d.project }, args, options), asked: () => [...asked], away, back, sb };
}

// What a wait ended with, or a failure when it goes on.
async function ends(w: Waiting, what: string): Promise<CliResult> {
  await waitFor(`the wait to end (${what})`, async () => (w.ended() ? true : undefined), 20_000);
  return w.result;
}

// The wait has looked twice more and goes on. The second look is asked for only once the answer to the first was read
// and did not end the wait.
async function goesOn(w: Watched, what: string): Promise<void> {
  const looks = (): number => w.asked().filter((method) => method === 'order.list').length;
  const from = looks();
  await waitFor(`two more looks (${what})`, async () => (looks() >= from + 2 || w.ended() ? true : undefined));
  assert.equal(w.ended(), false, `the wait ended although ${what}`);
}

// The wait for this one order ends at once, with its ID, the mark and the sentence of its status; and so does the list's mark.
async function announces(d: Drill, s: OrderStatus, what: string): Promise<void> {
  const told = await ends(wait(d, [s.orderId]), what);
  assert.equal(told.code, EXIT.ok, told.stderr);
  assert.ok(told.stdout.includes(s.orderId), told.stdout);
  assert.ok(told.stdout.includes(s.nextAction.description), `${what}: ${told.stdout}`);
  const all = await ends(wait(d, ['--json']), what);
  assert.equal(all.code, EXIT.ok, all.stderr);
  const record = all.json<OrderList>();
  assert.deepEqual(Object.keys(record).sort(), ['orders', 'projectId', 'schemaVersion']);
  assert.ok(record.orders.some((o) => o.orderId === s.orderId && o.stateVersion === s.stateVersion && o.nextAction.actor === 'person'), what);
  assert.match(await line(d, s.orderId), /  needs you  /, `${what}: the list marks it`);
}

// The order's line in `vigivela list`.
async function line(d: Pick<Drill, 'sb' | 'project'>, orderId: string): Promise<string> {
  const text = (await runCli(d.sb, d.project, ['list'])).stdout;
  return text.split('\n').find((l) => l.includes(orderId) && !l.includes('vigivela')) ?? assert.fail(`no line of ${orderId} in: ${text}`);
}

const HUMAN = { id: 'A', expected: 'It reads well.', check: { kind: 'human', instructions: 'Read it.' } };
const WRITES = { respond: 'artifacts', files: [{ path: 'result.txt', content: 'one\n' }] };

test('the wait ends for each kind of decision, with the sentence of the status, and the list marks the order', async () => {
  const d = await setup(
    script([
      { match: 'ask first', intake: [{ respond: 'question', question: 'Which of the two?', expectedDecision: 'One of them.' }, { respond: 'proposal', proposal: proposal({ criteria: [HUMAN] }) }], execute: [WRITES] },
      { match: 'change it', intake: [{ respond: 'proposal', proposal: proposal({ criteria: [HUMAN] }) }], execute: [{ respond: 'change', reason: 'It needs another file.', proposal: proposal({ criteria: [HUMAN], goal: 'Two files.' }) }] },
      { match: 'breaks', intake: [{ respond: 'proposal', proposal: proposal({ criteria: [HUMAN] }) }], execute: [{ respond: 'error', message: 'it broke', retryable: false }] },
      { match: 'passes', intake: [{ respond: 'proposal', proposal: proposal({ criteria: [HUMAN] }) }], execute: [{ respond: 'error', message: 'busy', retryable: true }] },
      { match: 'away', intake: [{ respond: 'proposal', proposal: proposal({ criteria: [HUMAN] }) }], execute: [{ respond: 'unavailable', reason: 'quota', detail: 'Used up.' }] },
    ]),
  );
  const asked = await submit(d, 'ask first');
  let s = await until(d, asked, 'the question', pendingKind('answer_question'));
  await announces(d, s, 'a question');
  // One who placed it without a terminal stays by asking for its start: each time it ends with the command that answers.
  const start = async (): Promise<string> => (await ends(wait(d, [asked, '--started']), 'the start')).stdout;
  assert.match(await start(), new RegExp(`has a question:\\nWhich of the two\\?\\n[^]*vigivela reply ${asked} "<answer>" --at ${s.stateVersion}\\n$`));
  await decideOk(d, 'reply', asked, s.stateVersion, 'The first.');
  assert.match(await start(), new RegExp(`This is what will be done:\\n[^]*vigivela approve ${asked} --at `), 'it went on while the draft was made');
  s = await until(d, asked, 'the proposal', pendingKind('approve_revision'));
  await announces(d, s, 'a revision to approve');
  await decideOk(d, 'approve', asked, s.stateVersion);
  assert.match(await start(), new RegExp(`^Order ${asked} has started\\. `));
  s = await until(d, asked, 'the judgment', pendingKind('judge_criteria'));
  await announces(d, s, 'a judgment');

  for (const [request, what, check] of [
    ['change it', 'a change to approve', pendingKind('approve_change')],
    ['breaks', 'a block', inState('blocked')],
    ['passes', 'a retry left to the owner', inState('waiting_for_retry')],
    ['away', 'an executor that is not available', inState('waiting_for_executor')],
  ] as const) {
    const orderId = await submit(d, request);
    s = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
    await decideOk(d, 'approve', orderId, s.stateVersion);
    await announces(d, await until(d, orderId, what, check), what);
  }
  const list = (await runCli(d.sb, d.project, ['list'])).stdout;
  assert.match(list, /\n5 orders need you: vigivela status <id> shows what to do\.\n$/);
});

test('the wait ends for an order nobody can work on: no executor chosen, and one taken away', async () => {
  // An approved order that nobody can begin is in drill-claude-code and drill-billing-recovery, which can choose executors.
  const d = await setup(script([{ match: 'held', intake: [{ respond: 'wait' }] }]));
  const drafting = await submit(d, 'held');
  await until(d, drafting, 'the draft', inState('draft'));
  // The scripted executor works every project: without it, this project has none chosen.
  await d.service.stop();
  const { VIGIVELA_TEST_EXECUTOR: _none, ...env } = d.sb.env;
  const bare = { ...d, sb: { ...d.sb, env } } as Drill;
  bare.service = await startService(bare.sb);
  const orderId = await submit(bare, 'nobody to do it');
  const s = await status(bare, orderId);
  assert.equal(s.state, 'received');
  assert.equal(s.nextAction.actor, 'person');
  await announces(bare, s, 'an order without an executor');
  const taken = await status(bare, drafting);
  assert.equal(taken.state, 'draft');
  await announces(bare, taken, 'an order whose executor was taken away');
});

test('the wait goes on while the service or the agent is at work, and beside closed orders', async () => {
  const d = await setup(
    script([
      { match: 'close it', intake: [{ respond: 'proposal', proposal: proposal({ criteria: [HUMAN] }) }] },
      { match: 'held draft', intake: [{ respond: 'wait' }] },
      { match: 'held work', intake: [{ respond: 'proposal', proposal: proposal({ criteria: [HUMAN] }) }], execute: [{ respond: 'wait' }] },
    ]),
  );
  const closed = await submit(d, 'close it');
  let s = await until(d, closed, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'cancel', closed, s.stateVersion, 'Not needed.');
  s = await status(d, closed);
  assert.equal(s.nextAction.actor, 'person', 'a closed order has the actor person too: the state tells them apart');
  assert.doesNotMatch(await line(d, closed), /needs you/);

  const working = await submit(d, 'held work');
  s = await until(d, working, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', working, s.stateVersion);
  await until(d, working, 'the work', inState('running'));
  const drafting = await submit(d, 'held draft');
  await until(d, drafting, 'the draft', inState('draft'));
  const all = await watched(d);
  const one = await watched(d, [drafting]);
  await goesOn(all, 'nobody is waited for');
  await goesOn(one, 'its order is a draft being written');
  const list = (await runCli(d.sb, d.project, ['list'])).stdout;
  assert.doesNotMatch(list, /need(s)? you/);
  // The list as a record is what it was: the mark is in the text only.
  const record = (await runCli(d.sb, d.project, ['list', '--json'])).json<OrderList>();
  assert.deepEqual(
    Object.keys(record.orders[0] ?? {}).sort(),
    ['createdAt', 'nextAction', 'orderId', 'originalRequest', 'outcome', 'pendingDecision', 'pendingQuestion', 'revision', 'source', 'state', 'stateVersion', 'updatedAt', 'waiting'].sort(),
  );

  // An order that closes ends the wait for it, and not the one for the project.
  await decideOk(d, 'cancel', drafting, (await status(d, drafting)).stateVersion, 'Not needed.');
  const told = await ends(one, 'the order closed');
  assert.equal(told.code, EXIT.ok, told.stderr);
  assert.match(told.stdout, new RegExp(`${drafting}  closed \\(cancelled\\)`));
  assert.match(told.stdout, new RegExp(`vigivela report ${drafting}`));
  assert.doesNotMatch(told.stdout, /needs you/);
  await goesOn(all, 'an order of it is still at work');
  // The last open order closes: nothing is left to wait for, and `&&` must announce nothing.
  await decideOk(d, 'cancel', working, (await status(d, working)).stateVersion, 'Not needed.');
  const none = await ends(all, 'no open order is left');
  assert.equal(none.code, EXIT.notFound);
  assert.equal(none.stdout, '');
  assert.match(none.stderr, /^vigivela: Every order of this project is closed/);
});

test('a retry the service owes is not waited for, until a policy without it is accepted', async () => {
  const d = await setup(script([{ match: 'passes', intake: [{ respond: 'proposal', proposal: proposal({ criteria: [HUMAN] }) }], execute: [{ respond: 'error', message: 'busy', retryable: true }] }]));
  await acceptPolicy(d, { gates: { resume: 'auto' }, limits: { resumeFirstDelaySeconds: 600, resumeMaxWaitHours: 1 } });
  const orderId = await submit(d, 'passes');
  let s = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, s.stateVersion);
  s = await until(d, orderId, 'the retry ahead', (o) => o.state === 'waiting_for_retry');
  assert.equal(s.nextAction.actor, 'service');
  const w = await watched(d);
  await goesOn(w, 'the service retries by itself');
  assert.doesNotMatch(await line(d, orderId), /needs you/);
  await acceptPolicy(d, {});
  const told = await ends(w, 'the retry was withdrawn');
  assert.equal(told.code, EXIT.ok, told.stderr);
  const after = await status(d, orderId);
  assert.equal(after.stateVersion, s.stateVersion, 'the wait began without a change of the order');
  await announces(d, after, 'a withdrawn retry');
});

test('nothing to wait for: an unknown order, and no open order at the start', async () => {
  const d = await setup(script([]));
  const empty = await ends(wait(d, ['--json']), 'no order');
  assert.equal(empty.code, EXIT.notFound);
  assert.equal(empty.json<ErrorRecord>().error.code, 'nothing_to_wait_for');
  const unknown = await ends(wait(d, ['ord_unknown', '--json']), 'an unknown order');
  assert.equal(unknown.code, EXIT.notFound);
  assert.equal(unknown.json<ErrorRecord>().error.code, 'order_not_found');
  // An order of another project is as unknown here as to `vigivela status`.
  const other = await makeProject(d.sb, 'other');
  assert.equal((await runCli(d.sb, other, ['init', '--accept-discovered'])).code, EXIT.ok);
  const theirs = await submit({ sb: d.sb, project: other }, 'theirs');
  assert.equal((await ends(wait(d, [theirs]), 'an order of another project')).code, EXIT.notFound);
  assert.equal((await ends(wait(d, ['one', 'two']), 'two orders')).code, EXIT.usage);
  assert.equal((await ends(wait(d, ['--started']), 'the start of no order')).code, EXIT.usage);
  const outside = await ends(wait({ sb: d.sb, project: d.sb.base }), 'no project');
  assert.equal(outside.code, EXIT.notRegistered);
});

test('a restart of the service is waited out', async () => {
  const d = await setup(script([{ match: 'held', intake: [{ respond: 'wait' }, { respond: 'proposal', proposal: proposal({ criteria: [HUMAN] }) }] }]));
  const orderId = await submit(d, 'held');
  await until(d, orderId, 'the draft', inState('draft'));
  const w = await watched(d, [], { autostart: true });
  await goesOn(w, 'the draft is being written');
  await w.away();
  await d.service.stop();
  assert.equal(w.ended(), false, 'the wait ended although the service is only restarted');
  // The proposal is written by the service that starts now, so a wait that ends with it went on through the restart.
  d.service = await startService(d.sb);
  const before = w.asked().length;
  w.back();
  const told = await ends(w, 'the proposal after the restart');
  assert.equal(told.code, EXIT.ok, told.stderr);
  assert.ok(told.stdout.includes(orderId));
  // It found the service gone meanwhile: what it first asked of the new one is whether a service is back.
  assert.equal(w.asked()[before], 'health', w.asked().slice(before).join(', '));
}, 60_000);

test('a service that stays stopped ends the wait with exit 5 and is not started by it', async () => {
  const d = await setup(script([{ match: 'held', intake: [{ respond: 'wait' }] }]));
  const orderId = await submit(d, 'held');
  await until(d, orderId, 'the draft', inState('draft'));
  // It gives up after 1 second here; the product's 30, which let a restart finish, are in test/unit/test-times.test.ts.
  const GONE = 1_000;
  const w = await watched(d, [], { autostart: true, gone: GONE });
  await goesOn(w, 'the draft is being written');
  const stopped = Date.now();
  await w.away();
  await d.service.stop();
  await waitFor('the wait to give up', async () => (w.ended() ? true : undefined), 20_000);
  // Its last answer came just before the stop, as it had just looked: it went on for its time, not to its first failure.
  const after = Date.now() - stopped;
  assert.ok(after >= GONE - 500, `gave up ${after} ms after the stop`);
  const gone = await w.result;
  assert.equal(gone.code, EXIT.serviceUnavailable);
  assert.match(gone.stderr, /has not answered for 1 seconds \(No service answers at .+\), so nobody/, 'with what the last try met');
  for (const sb of [d.sb, w.sb]) assert.equal((await runCli(sb, d.project, ['service', 'status'])).code, EXIT.serviceUnavailable, 'no service was started');
}, 90_000);

test('the wait needs no control token, as the list does not', async () => {
  const d = await setup(script([{ match: 'wait for me', intake: [{ respond: 'proposal', proposal: proposal({ criteria: [HUMAN] }) }] }]));
  const orderId = await submit(d, 'wait for me');
  await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  writeFileSync(join(d.sb.stateDir, 'control-token'), 'not-the-token\n');
  assert.equal((await ends(wait(d), 'an order waits')).code, EXIT.ok);
  assert.notEqual((await decide(d, 'approve', orderId, (await status(d, orderId)).stateVersion)).code, EXIT.ok, 'the token in place is one the service refuses');
});
