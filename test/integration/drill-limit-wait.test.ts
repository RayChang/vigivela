// Drill "The limit of a subscription" (tasks/2026-12-20-subscription-limit-wait, section 2). The executor says that
// its plan is used up and that this passes by itself: the order waits, uses none of its attempts, asks nobody, and
// goes on when the limit has ended. The scripted executor stands in for the agent.
import { Database } from 'bun:sqlite';
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import type { BlockRecord, OrderStatus, PendingDecision } from '../../src/core/contracts.ts';
import { rewriteEvents } from '../helpers/fake-records.ts';
import { cleanup, queryDb, runCli, startService } from '../helpers/harness.ts';
import { acceptPolicy, decideOk, inState, pendingKind, proposal, report, script, setup, status, submit, until, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

const SAID = "Claude Code reports that its usage limit is reached: You've hit your weekly limit · resets 1am (Asia/Taipei)";
const LIMIT = { respond: 'unavailable', reason: 'quota', detail: SAID, passes: { until: null } };
// The limit ended this call after it had worked for a while.
const cutOff = (n: number): Record<string, unknown> => ({ ...LIMIT, usage: [{ callId: `cut-${n}`, phase: 'execution', source: 'scripted', inputTokens: 100, outputTokens: 50, totalTokens: 150 }] });
// The spending limit of a key: nothing says that it passes by itself.
const KEY_LIMIT = { respond: 'unavailable', reason: 'quota', detail: 'The model service takes no more requests for the key.' };
const OUTAGE = { respond: 'error', message: 'The model service answered 529.', retryable: true };
const OK = { respond: 'artifacts', files: [{ path: 'result.txt', content: 'x\n' }] };
const DRAFT = (maxAttempts: number): Record<string, unknown> => ({ respond: 'proposal', proposal: proposal({ budget: { maxTokens: null, maxAttempts } }) });
const times = (n: number, step: unknown): unknown[] => Array.from({ length: n }, () => step);

const QUICK = { resumeFirstDelaySeconds: 0.002, resumeAttempts: 2, resumeMaxWaitHours: 1 };
// A wait that cannot run out before a drill stops the service or decides, however slow the machine.
const SLOW = { resumeFirstDelaySeconds: 600, resumeAttempts: 2, resumeMaxWaitHours: 1 };

async function drill(execute: unknown[], options: { attempts?: number; intake?: unknown[]; resume?: string | null; limits?: Record<string, number> } = {}): Promise<Drill> {
  const d = await setup(script([{ match: 'work', intake: options.intake ?? [DRAFT(options.attempts ?? 3)], execute }]));
  if (options.resume !== null) await acceptPolicy(d, { gates: { resume: options.resume ?? 'auto' }, limits: options.limits ?? QUICK });
  return d;
}

async function approved(d: Drill): Promise<string> {
  const orderId = await submit(d, 'Do the work');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
}

const events = (d: Drill, orderId: string): { kind: string; actor: string; payload: string | null }[] =>
  queryDb(d.sb, 'SELECT kind, actor, payload FROM order_events WHERE order_id = ? ORDER BY event_id', orderId);
const count = (d: Drill, orderId: string, kind: string): number => events(d, orderId).filter((e) => e.kind === kind).length;
const outcomes = (d: Drill, orderId: string): (string | null)[] =>
  queryDb<{ outcome: string | null }>(d.sb, "SELECT outcome FROM attempts WHERE order_id = ? AND purpose = 'execute' ORDER BY rowid", orderId).map((a) => a.outcome);
const open = (s: OrderStatus): BlockRecord | undefined => s.blocks.find((b) => b.endedAt === null);
const persons = (s: OrderStatus): boolean => s.state === 'waiting_for_executor' && s.nextAction.actor === 'person';
const tried = (s: OrderStatus): string => (s.pendingDecision as Extract<PendingDecision, { kind: 'resolve_block' }>).brief?.tried.at(-1)?.what ?? '';
// Change the records of an order while the service is stopped. Events are rewritten around their guards, as an older
// version or an older day would have left them (test/helpers/fake-records.ts).
function write(d: Drill, sql: string, ...values: (string | number)[]): void {
  if (/\border_events\b/.test(sql)) {
    rewriteEvents(d.sb.dbPath, sql, ...values);
    return;
  }
  const db = new Database(d.sb.dbPath);
  db.query(sql).run(...values);
  db.close();
}
// What the rules of the `resume` gate concluded for the order, in order: in `auto` the service's own decisions.
const concluded = (d: Drill, orderId: string): string[][] =>
  queryDb<{ mode: string; verdict: string }>(d.sb, "SELECT mode, verdict FROM system_decisions WHERE order_id = ? AND gate = 'resume' ORDER BY decided_at, rowid", orderId).map((r) => [r.mode, r.verdict]);
const makeDue = (d: Drill, orderId: string): void => write(d, "UPDATE blocks SET resume_at = '2026-01-01T00:00:00.000Z' WHERE order_id = ? AND resume_at IS NOT NULL", orderId);

test('the limit met ten times in work uses no attempt of an order that has one, and asks nobody', async () => {
  const d = await drill([...times(10, LIMIT), OK], { attempts: 1 });
  const orderId = await approved(d);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.deepEqual(outcomes(d, orderId), [...times(10, 'unavailable'), 'result']);
  assert.equal(count(d, orderId, 'resumed'), 10, 'every try is in the record');

  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.interventions.events.filter((e) => e.actor.startsWith('person:')).map((e) => e.kind), ['approval']);
  // What a person reads is one line for the whole wait.
  assert.deepEqual(r?.autonomy?.decisions.map((x) => [x.gate, x.verdict, x.tries?.count]), [['resume', 'allow', 10]]);
  // The service's own decision is on record once for the row, at its first try, and the report counts it once.
  assert.deepEqual(concluded(d, orderId), [['auto', 'allow']]);
  assert.deepEqual(r?.autonomy?.referred?.filter((x) => x.gate === 'resume') ?? [], []);
  const [block] = r?.autonomy?.blocks ?? [];
  assert.deepEqual([r?.autonomy?.blocks.length, block?.kind, block?.ending, block?.facts.passes], [1, 'unavailable', 'recovered', { until: null }]);
  assert.deepEqual(block?.steps.map((s) => s.tries ?? null), [1, 10, null], 'the first refusal, the last, and the answer');
  assert.match(block?.steps[1]?.what ?? '', /refused 10 tries in a row, the first at 2\d{3}-/);
  const text = (await runCli(d.sb, d.project, ['report', orderId])).stdout;
  assert.equal(text.split('\n').filter((l) => l.includes('decision resume')).length, 1);
  assert.match(text, /decision resume: allow by rule at \S+, 10 tries at the limit of the subscription, the last at \S+/);
});

test('the limit met at intake is waited out the same way', async () => {
  const d = await drill([OK], { intake: [...times(5, LIMIT), DRAFT(1)] });
  const orderId = await submit(d, 'Do the work');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  assert.equal(count(d, orderId, 'resumed'), 5);
  assert.deepEqual(proposed.blocks.map((b) => [b.kind, b.step, b.ending]), [['unavailable', 'intake', 'recovered']]);
});

test('without rules a person retries as often as the limit refuses, and the attempts stay whole', async () => {
  const d = await drill([...times(4, LIMIT), OK], { attempts: 1, resume: null });
  const orderId = await approved(d);
  let version = 0;
  for (let i = 0; i < 4; i++) {
    const waiting = await until(d, orderId, `refusal ${i + 1}`, (s) => persons(s) && s.stateVersion > version);
    version = waiting.stateVersion;
    await decideOk(d, 'retry', orderId, version);
  }
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.equal(count(d, orderId, 'resumed'), 0);
});

test('a wait for the limit takes nothing from the retries after an outage, which keep their cap and use attempts', async () => {
  const d = await drill([...times(6, LIMIT), OUTAGE, OUTAGE, OUTAGE, OK], { attempts: 4 });
  const orderId = await approved(d);
  const capped = await until(d, orderId, 'the cap', (s) => s.state === 'waiting_for_retry' && s.nextAction.actor === 'person');
  assert.match(tried(capped), /The service retried 2 time\(s\) by itself, which is the cap/);
  assert.deepEqual(outcomes(d, orderId), [...times(6, 'unavailable'), 'error', 'error', 'error']);
  assert.equal(open(capped)?.facts.passes, undefined, 'the block no longer waits for the limit');
  // Three attempts are used; the fourth is the last the agreement allows.
  await decideOk(d, 'retry', orderId, capped.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
});

test('an outage uses an attempt as before: an order with one has none left for a second try', async () => {
  const d = await drill([LIMIT, OUTAGE, OK], { attempts: 1 });
  const orderId = await approved(d);
  const stopped = await until(d, orderId, 'the limit of the agreement', inState('blocked'));
  assert.equal(stopped.waiting?.cause, 'limit_reached');
  // The numbers of the attempts ran on, so the text says which of them do not count.
  assert.match(stopped.waiting?.detail ?? '', /The attempt limit of 1 is used up\. 1 try that a used-up quota refused is not counted\./);
  assert.deepEqual(outcomes(d, orderId), ['unavailable', 'error']);
});

test('the limit of a key keeps the caps of an outage, and uses no attempt either', async () => {
  const d = await drill([...times(3, KEY_LIMIT), OK], { attempts: 1 });
  const orderId = await approved(d);
  const capped = await until(d, orderId, 'the cap', persons);
  assert.match(tried(capped), /The service retried 2 time\(s\) by itself, which is the cap/);
  await decideOk(d, 'retry', orderId, capped.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
});

test('status and list say that the limit is waited out, when the next try is, and what the program said', async () => {
  const d = await drill([LIMIT, OK], { limits: SLOW });
  const orderId = await approved(d);
  const waiting = await until(d, orderId, 'the wait', inState('waiting_for_executor'));
  assert.equal(waiting.nextAction.actor, 'service');
  const at = open(waiting)?.resumeAt ?? '';
  assert.ok(Date.parse(at) > Date.now());
  assert.equal(waiting.waiting?.detail, `${SAID}. The limit of a subscription passes by itself: the service tries again at ${at}.`);
  assert.match(waiting.nextAction.description, /^Retry the call by itself at \S+, in case the limit has passed\. To decide earlier: vigivela retry /);
  const shown = (await runCli(d.sb, d.project, ['status', orderId])).stdout;
  assert.match(shown, /Retry the call by itself at /);
  assert.match(shown, /^ {2}block: .*the limit refused 1 try, which uses no attempt of the agreement/m);
  const listed = (await runCli(d.sb, d.project, ['list'])).stdout;
  assert.ok(listed.includes(`    ${SAID}. The limit of a subscription passes by itself: the service tries again at ${at}.`), listed);
  assert.doesNotMatch(listed, /needs you/);
  // A person may go before the service, and their early try does not count against anything.
  await decideOk(d, 'retry', orderId, waiting.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
});

test('a restart during the wait changes nothing, and a wait recorded before the mark existed goes the old way', async () => {
  const d = await drill([LIMIT, LIMIT, OK], { limits: SLOW });
  const orderId = await approved(d);
  await until(d, orderId, 'the wait', inState('waiting_for_executor'));
  await d.service.stop();
  makeDue(d, orderId);
  d.service = await startService(d.sb);
  // The second refusal follows the first in one row: its wait is twice as long.
  const second = await until(d, orderId, 'the second refusal', (s) => (open(s)?.steps.at(-1)?.tries ?? 0) === 2);
  const step = open(second)?.steps.at(-1);
  assert.match((await runCli(d.sb, d.project, ['status', orderId])).stdout, /the limit refused 2 tries, which use no attempt of the agreement/);
  const wait = Date.parse(open(second)?.resumeAt ?? '') - Date.parse(step?.at ?? '');
  assert.equal(wait, 1_200_000);
  assert.equal(count(d, orderId, 'resumed'), 1);

  // The records as an older version wrote them: no mark in the answers, nothing of the limit in the events.
  await d.service.stop();
  write(d, "UPDATE attempts SET response = json_remove(response, '$.passes') WHERE order_id = ? AND purpose = 'execute'", orderId);
  write(d, "UPDATE order_events SET payload = NULL WHERE order_id = ? AND kind IN ('executor_unavailable', 'resumed')", orderId);
  makeDue(d, orderId);
  d.service = await startService(d.sb);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
});

test('a service that ends between the refused answer and its application applies it once', async () => {
  const d = await drill([LIMIT, OK], { attempts: 1 });
  const orderId = await approved(d);
  await until(d, orderId, 'closure', inState('closed'));
  // The same again, with the service failing where it applies the answer.
  await d.service.stop();
  d.sb.env.VIGIVELA_TEST_FAULT = 'work_apply_error';
  d.service = await startService(d.sb);
  const other = await approved(d);
  const answered = async (): Promise<boolean> => outcomes(d, other).at(-1) === 'unavailable';
  await until(d, other, 'the refused answer', () => outcomes(d, other).length > 0);
  for (let i = 0; i < 200 && !(await answered()); i++) await Bun.sleep(25);
  assert.ok(await answered());
  assert.equal(count(d, other, 'executor_unavailable'), 0, 'the answer is stored and not applied');
  await d.service.stop();
  delete d.sb.env.VIGIVELA_TEST_FAULT;
  d.service = await startService(d.sb);
  const now = await status(d, other);
  if (now.state === 'blocked') await decideOk(d, 'retry', other, now.stateVersion);
  assert.equal((await until(d, other, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.equal(count(d, other, 'executor_unavailable'), 1);
});

test('after eight days of waits without one answer a person decides, and their retry begins a new row', async () => {
  const d = await drill([LIMIT, LIMIT, LIMIT, OK], { attempts: 1, limits: SLOW });
  const orderId = await approved(d);
  const first = await until(d, orderId, 'the wait', inState('waiting_for_executor'));
  await d.service.stop();
  // The clock alone asks nobody: the try is a week late (the machine slept), and the wait that was planned was short.
  write(d, "UPDATE order_events SET created_at = '2026-01-01T00:00:00.000Z' WHERE order_id = ?", orderId);
  makeDue(d, orderId);
  d.service = await startService(d.sb);
  const second = await until(d, orderId, 'the second refusal', (s) => s.stateVersion > first.stateVersion && s.state === 'waiting_for_executor');
  assert.equal(second.nextAction.actor, 'service');

  await d.service.stop();
  write(d, "UPDATE order_events SET payload = json_set(payload, '$.limit.waitMs', ?) WHERE order_id = ? AND kind IN ('executor_unavailable', 'resumed')", 4 * 86_400_000, orderId);
  makeDue(d, orderId);
  d.service = await startService(d.sb);
  const asked = await until(d, orderId, 'the bound', persons);
  assert.deepEqual(asked.pendingDecision?.kind === 'resolve_block' && asked.pendingDecision.commands, ['retry', 'fail', 'cancel']);
  assert.match(tried(asked), /refused every try since \S+: 3 in a row.*A person decides\./);
  assert.equal(asked.waiting?.detail, SAID, 'the program\'s last sentence stands');

  await decideOk(d, 'retry', orderId, asked.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
});

test('a person\'s retry at the bound begins a new row: the next refusal is waited out again', async () => {
  const d = await drill([LIMIT, LIMIT, LIMIT], { limits: SLOW });
  const orderId = await approved(d);
  await until(d, orderId, 'the wait', inState('waiting_for_executor'));
  await d.service.stop();
  write(d, "UPDATE order_events SET payload = json_set(payload, '$.limit.waitMs', ?) WHERE order_id = ? AND kind = 'executor_unavailable'", 8 * 86_400_000, orderId);
  makeDue(d, orderId);
  d.service = await startService(d.sb);
  const asked = await until(d, orderId, 'the bound', persons);
  await decideOk(d, 'retry', orderId, asked.stateVersion);
  const again = await until(d, orderId, 'the next refusal', (s) => s.state === 'waiting_for_executor' && s.stateVersion > asked.stateVersion);
  assert.equal(again.nextAction.actor, 'service');
  assert.equal(open(again)?.steps.at(-1)?.tries, 1);
});

test('work that the limit cuts off three times in a row goes to a person with its attempts whole; twice does not', async () => {
  const d = await drill([cutOff(1), LIMIT, cutOff(2), LIMIT, cutOff(3), OK], { attempts: 1 });
  const orderId = await approved(d);
  const asked = await until(d, orderId, 'the bound', persons);
  assert.match(tried(asked), /cut off the work 3 times in a row.*A person decides\./);
  assert.deepEqual(outcomes(d, orderId), times(5, 'unavailable'));
  // In `auto` the rules concluded at the first try of the row and at its bound, not at each of the four tries between.
  assert.deepEqual(concluded(d, orderId), [['auto', 'allow'], ['auto', 'escalate']]);
  await decideOk(d, 'retry', orderId, asked.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  // Each retry is counted once, from its event: the row is one decision of four tries, and the rows above are not counted again.
  const autonomy = (await report(d, orderId)).report?.autonomy;
  assert.deepEqual(autonomy?.decisions.map((x) => [x.gate, x.verdict, x.tries?.count ?? null]), [['resume', 'allow', 4]]);
  assert.deepEqual(autonomy?.referred?.filter((x) => x.gate === 'resume') ?? [], []);
  // What the calls that were cut off used stays on record.
  assert.equal((await report(d, orderId)).report?.usage.knownTokens, 450);

  const twice = await drill([cutOff(1), cutOff(2), OK], { attempts: 1 });
  const done = await approved(twice);
  assert.equal((await until(twice, done, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.equal(count(twice, done, 'retry'), 0);
});

test('in shadow the person retries, and the rules conclude once for the row, not at every refusal', async () => {
  // The first refusal names when the limit ends: the conclusion says when the service would have tried, not after how long.
  const ends = new Date(Date.now() + 2 * 3600_000).toISOString();
  const wouldTry = new Date(Date.parse(ends) + 60_000).toISOString();
  const d = await drill([{ ...LIMIT, passes: { until: ends } }, ...times(2, LIMIT), OK], { attempts: 1, resume: 'shadow' });
  const orderId = await approved(d);
  let version = 0;
  for (let i = 0; i < 3; i++) {
    const waiting = await until(d, orderId, `refusal ${i + 1}`, (s) => persons(s) && s.stateVersion > version);
    version = waiting.stateVersion;
    await decideOk(d, 'retry', orderId, version);
  }
  await until(d, orderId, 'closure', inState('closed'));
  const referred = (await report(d, orderId)).report?.autonomy?.referred ?? [];
  assert.deepEqual(referred.filter((r) => r.gate === 'resume').map((r) => [r.mode, r.verdict]), [['shadow', 'allow']]);
  const said = referred.find((r) => r.gate === 'resume')?.reason ?? '';
  assert.ok(said.includes(`at ${wouldTry}`) && !said.includes('second(s)'), said);
});

test('a round a person granted past a stop condition is not used up by a try the limit refused', async () => {
  const stops = { respond: 'stop', condition: 'The word is missing', evidence: ['notes.txt'] };
  const goesOn = { when: { overriddenStopContains: 'The word' }, then: OK, else: stops };
  const draft = { respond: 'proposal', proposal: proposal({ stopConditions: ['The word is missing'] }) };
  const d = await drill([stops, LIMIT, LIMIT, goesOn], { intake: [draft] });
  const orderId = await approved(d);
  const stopped = await until(d, orderId, 'the stop', inState('blocked'));
  await decideOk(d, 'retry', orderId, stopped.stateVersion);
  const closed = await until(d, orderId, 'closure', (s) => s.state === 'closed' || (s.state === 'blocked' && s.stateVersion > stopped.stateVersion));
  assert.equal(closed.outcome, 'succeeded', 'the person is not asked the same thing again');
});

// The time the executor names when the limit ends; a time that is not ahead of the clock is taken as not given.
const limitAt = (until: string): Record<string, unknown> => ({ ...LIMIT, passes: { until } });
const limitOf = (d: Drill, orderId: string, kind: string): { until: string | null }[] =>
  events(d, orderId).filter((e) => e.kind === kind).map((e) => (JSON.parse(e.payload ?? 'null') as { limit: { until: string | null } }).limit);

test('the service tries again a minute after the end of the limit that the executor names; a time that is past is not taken', async () => {
  const ends = new Date(Date.now() + 2 * 3_600_000).toISOString();
  const d = await drill([limitAt(ends), limitAt('2026-01-01T00:00:00.000Z'), OK], { limits: SLOW });
  const orderId = await approved(d);
  const first = await until_(d, orderId);
  assert.equal(open(first)?.resumeAt, new Date(Date.parse(ends) + 60_000).toISOString());
  assert.equal(open(first)?.facts.passes?.until, ends);
  assert.deepEqual(limitOf(d, orderId, 'executor_unavailable').map((l) => l.until), [ends]);
  assert.ok(first.waiting?.detail.includes(open(first)?.resumeAt ?? '?'), 'the status names the next try');

  await d.service.stop();
  makeDue(d, orderId);
  d.service = await startService(d.sb);
  const second = await until(d, orderId, 'the second refusal', (s) => (open(s)?.steps.at(-1)?.tries ?? 0) === 2);
  // The time was past: the wait is the second of slice 1's row, and nothing of the time is written.
  assert.equal(Date.parse(open(second)?.resumeAt ?? '') - Date.parse(open(second)?.steps.at(-1)?.at ?? ''), 1_200_000);
  assert.equal(open(second)?.facts.passes?.until, null);
  assert.deepEqual(limitOf(d, orderId, 'executor_unavailable').map((l) => l.until), [ends, null]);
  assert.deepEqual(limitOf(d, orderId, 'resumed').map((l) => l.until), [ends]);
});

test('where a person retries, the status says when the limit ends', async () => {
  const ends = new Date(Date.now() + 2 * 3_600_000).toISOString();
  const d = await drill([limitAt(ends), OK], { resume: null });
  const orderId = await approved(d);
  const waiting = await until_(d, orderId, persons);
  assert.ok(waiting.waiting?.detail.includes(`The limit ends at ${ends}; retry after it.`), waiting.waiting?.detail);
  assert.ok(waiting.nextAction.description.includes(`The limit ends at ${ends}; retry after it.`), waiting.nextAction.description);
  await decideOk(d, 'retry', orderId, waiting.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
});

const until_ = (d: Drill, orderId: string, test: (s: OrderStatus) => boolean = inState('waiting_for_executor')): Promise<OrderStatus> => until(d, orderId, 'the wait', test);
