// What the owner's program is told (src/service/notices.ts): the sentence for each kind of wait, and nothing more.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { noticeOf } from '../../src/service/notices.ts';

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
    wait,
    { ...wait, state: 'blocked', decision: 'resolve_block' },
    { ...wait, state: 'waiting_for_executor', decision: 'resolve_block' },
    { ...wait, state: 'waiting_for_retry', decision: 'resolve_block' },
    { ...wait, state: 'received', decision: null, cause: 'intake_not_started' },
    { ...wait, state: 'queued', decision: null, cause: 'executor_not_authorized' },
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
