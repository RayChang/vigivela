// The words the status has for who works on an order and since when.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { executorName, startedWords, statusRow } from '../../src/core/words.ts';

test('an executor has the name a person knows it by, and any other goes by its own', () => {
  assert.equal(executorName('claude-code'), 'Claude Code');
  assert.equal(executorName('model-api'), 'the model API');
  assert.equal(executorName('scripted'), 'scripted');
});

test('a start is the time of day in UTC and how long ago it was', () => {
  const at = '2026-12-20T02:56:11.123Z';
  for (const [now, ago] of [
    ['2026-12-20T02:56:11.123Z', 'just now'],
    ['2026-12-20T02:57:11.122Z', 'just now'],
    ['2026-12-20T02:57:11.123Z', '1 min ago'],
    ['2026-12-20T03:56:11.122Z', '59 min ago'],
    ['2026-12-20T03:56:11.123Z', '1 h 0 min ago'],
    ['2026-12-21T05:01:12.000Z', '26 h 5 min ago'],
    // A clock that was set back.
    ['2026-12-20T02:50:00.000Z', 'just now'],
  ] as const) assert.equal(startedWords(at, now), `started 02:56 UTC, ${ago}`, now);
});

test('a row of status puts its value in the column after a name padded to 15, two spaces in', () => {
  assert.equal(statusRow(['state', 'running']), '  state:         running');
  assert.equal(statusRow(['recommended', 'reply: Only an answer lets the work go on.']), '  recommended:   reply: Only an answer lets the work go on.');
});
