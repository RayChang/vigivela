// What the owner's program is told (src/service/notices.ts): the sentence for each kind of wait, and nothing more.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { newId } from '../../src/core/ids.ts';
import { Engine } from '../../src/engine/engine.ts';
import type { Wall } from '../../src/engine/wall.ts';
import { Notifier, noticeOf } from '../../src/service/notices.ts';
import { openDatabase } from '../../src/store/database.ts';
import { JournalKeeper, listEntries } from '../../src/store/journal.ts';
import { insertMachineSettings } from '../../src/store/machine.ts';
import { cleanup, makeTempDir, waitFor } from '../helpers/harness.ts';
import { seedOrder, seedProject } from '../helpers/waiting-orders.ts';

afterEach(cleanup);

const wait = { orderId: 'ord_1', state: 'waiting_for_person', decision: 'judge_criteria', cause: null } as const;

test('the notice has exactly the agreed keys, and a sentence of the project, the reason and the command', () => {
  assert.deepEqual(noticeOf(wait, '/home/ann/work/acme'), {
    schemaVersion: 1,
    event: 'order_waits',
    orderId: 'ord_1',
    project: 'acme',
    state: 'waiting_for_person',
    decision: 'judge_criteria',
    command: 'vigivela status ord_1',
    text: 'An order in acme waits for you: its result is ready for you to judge. See it with: vigivela status ord_1',
  });
});

test('each kind of wait has a sentence of its own', () => {
  const cases = [
    { ...wait, decision: 'answer_question' },
    { ...wait, decision: 'approve_revision' },
    { ...wait, decision: 'approve_change' },
    { ...wait, decision: 'take_in' },
    ...['request_open', 'request_to_open', 'push_needs_login', 'push_refused', 'secret_found', 'request_clash', 'request_gone'].map((cause) => ({ ...wait, decision: 'take_in' as const, cause })),
    wait,
    { ...wait, state: 'blocked', decision: 'resolve_block' },
    { ...wait, state: 'waiting_for_executor', decision: 'resolve_block' },
    { ...wait, state: 'waiting_for_retry', decision: 'resolve_block' },
    { ...wait, state: 'received', decision: null, cause: 'intake_not_started' },
    { ...wait, state: 'queued', decision: null, cause: 'executor_not_authorized' },
    { ...wait, decision: null, cause: 'series_look' },
    { ...wait, state: 'received', decision: null, cause: 'series_held' },
  ] as const;
  const texts = cases.map((c) => noticeOf(c, '/p').text);
  assert.equal(new Set(texts).size, cases.length, texts.join('\n'));
  for (const text of texts) {
    assert.match(text, /^An order in p waits for you: [a-z][^.]+\. See it with: vigivela status ord_1$/i);
    // What is decided has to be read first.
    assert.doesNotMatch(text, /vigivela (approve|return|retry|fail|cancel|reply)/);
  }
});

test('the name of a directory cannot break the line or move a cursor', () => {
  const notice = noticeOf(wait, '/work/a\nb\u001b[2Jc\u2028d');
  assert.equal(notice.project, 'ab[2Jcd');
  assert.equal(noticeOf(wait, '/').project, 'a project');
});

test('a notice that did not go through is an entry of the service that names the order, the program and the reason', async () => {
  const dir = await makeTempDir('vgv-notice-');
  const db = openDatabase(join(dir, 'test.db'));
  const now = (): string => new Date().toISOString();
  const keeper = new JournalKeeper({ db, now, log: () => {} });
  const wall: Wall = { containment: { mode: 'bwrap', detail: null }, wrap: () => Promise.reject(new Error('none')), refuses: () => null, environment: (env) => env, close: () => Promise.resolve() };
  const engine = new Engine({ db, executors: () => null, log: () => {}, now, workBase: join(dir, 'work'), wall, errors: keeper });
  const projectId = seedProject(db, join(dir, 'acme'), 'claude-code', 'subscription:max');
  const orderId = seedOrder(db, projectId, { cause: 'not_installed' });
  insertMachineSettings(db, { settingId: newId('mch'), executor: null, settings: null, wallRead: null, notify: 'phone', dashboard: null, changed: ['notify_program'], changedBy: 'person:ann', changedAt: now(), tryoutId: null, language: null });
  const lines: string[] = [];
  // The owner's program is not on the service's PATH (an empty directory).
  const notifier = new Notifier({ db, engine, now }, { PATH: dir }, (m) => lines.push(m), keeper);
  notifier.start();
  try {
    const entry = await waitFor('the entry of the notice', async () => listEntries(db).find((e) => e.kind === 'error.notice'), 10_000);
    assert.deepEqual([entry.actor, entry.outcome, entry.orderId, entry.code], ['service', 'failed', orderId, 'failed']);
    assert.match(entry.message ?? '', /The owner was not told that the order waits: the program "vigivela-notify-phone" is not on the PATH of the service\./);
    const payload = entry.payload as { program: string; outcome: string; noticeId: number };
    assert.deepEqual([payload.program, payload.outcome, typeof payload.noticeId], ['vigivela-notify-phone', 'failed', 'number']);
    assert.ok(lines.some((l) => l.includes(`notice: order ${orderId} waits for its owner: not told:`)), lines.join('\n'));
  } finally {
    await notifier.stop();
    await engine.stop();
    keeper.stop();
    db.close();
  }
});
