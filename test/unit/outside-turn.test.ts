import { test } from 'bun:test';
import assert from 'node:assert/strict';
import type { ChecksTried, CommandCheck, CommandRun, Review } from '../../src/core/contracts.ts';
import { asksBefore, changedVerdict, changeOf, notTheWork } from '../../src/engine/outside-turn.ts';
import { restsOnFile } from '../../src/engine/registered.ts';

const check: CommandCheck = { kind: 'command', name: 'e2e', run: ['npm', 'run', 'e2e', '--config=tools/e2e.config.ts'], timeoutSeconds: 60, unstable: false, appliesTo: ['.'], dependsOn: ['playwright.config.ts', 'e2e/setup'], hidden: [], outside: true, registration: 'sha256:0', standing: true };
const run = (exitCode: number, outputTail: string, more: Partial<CommandRun> = {}): CommandRun => ({ runId: 'run_1', exitCode, signal: null, timedOut: false, durationMs: 1, outputBytes: 1, outputDigest: 'sha256:0', outputTail, ...more });
const tried = (passed: boolean, line: string[] = check.run): ChecksTried => ({ endedAt: '2026-12-01T00:00:00.000Z', startedAt: '2026-12-01T00:00:00.000Z', results: [{ name: 'e2e', kind: 'e2e', run: line, passed }] }) as unknown as ChecksTried;
const PORT = 'Error: listen EADDRINUSE: address already in use :::4173';

test('a failure is held against the files from before the order where that can tell something, and nowhere else', () => {
  const failed = [run(1, '3 failed'), run(1, '3 failed')];
  assert.equal(asksBefore(check, failed, tried(true), false), true);
  // They passed at the first review that failed, and are not run again at each one after it.
  assert.equal(asksBefore(check, failed, tried(true), true), false);
  // Never seen to pass, or as another command: that it fails on both would show nothing.
  assert.equal(asksBefore(check, failed, undefined, false), false);
  assert.equal(asksBefore(check, failed, tried(false), false), false);
  assert.equal(asksBefore(check, failed, tried(true, ['npm', 'run', 'other']), false), false);
  // What it lacked is named in its output: always.
  assert.equal(asksBefore(check, [run(1, PORT)], undefined, true), true);
  assert.equal(asksBefore(check, [run(1, ''), run(0, '')], tried(true), false), false, 'its runs disagree');
  assert.equal(asksBefore(check, [run(0, '3 passed')], tried(true), false), false);
  assert.equal(asksBefore(check, [], tried(true), false), false);
});

test('only what fails there too is no fault of the work, and nothing of a hidden output is told', () => {
  const failed = [run(1, '3 failed')];
  assert.equal(notTheWork(check, failed, run(0, '3 passed'), tried(true), false), null);
  assert.equal(notTheWork(check, failed, null, tried(true), false), null);
  assert.match(notTheWork(check, failed, run(1, '3 failed'), tried(true), false) ?? '', /^e2e fails on the files from before the order too, though it passed when it was tried on 2026-12-01, so this says nothing about the result\. Something on this machine/);
  assert.match(notTheWork(check, failed, run(0, '', { timedOut: true }), tried(true), false) ?? '', /fails on the files from before/);
  // The work itself may take the port twice: then it passes on the files from before.
  assert.equal(notTheWork(check, [run(1, PORT)], run(0, '3 passed'), undefined, false), null);
  assert.match(notTheWork(check, [run(1, PORT)], run(1, PORT), undefined, false) ?? '', /too, so this says nothing about the result\. The port 4173 is taken/);
  // Where those files are not known, the sign is all there is.
  assert.match(notTheWork(check, [run(1, PORT)], null, undefined, false) ?? '', /looks as if it could not run on this machine, so .* The port 4173 is taken/);
  assert.doesNotMatch(notTheWork(check, [run(1, PORT)], null, undefined, true) ?? '', /4173/);
  assert.equal(notTheWork(check, [run(0, PORT)], null, undefined, false), null, 'one that passed is not looked at');
});

test('a change to what it runs is shown once, and again when it is another one', () => {
  const now = '2026-12-01T00:00:00.000Z';
  const change = changeOf([{ words: 'package.json, script e2e: was "a", is now "b"', now: 'b' }], [], 'check:e2e');
  assert.ok(change);
  const verdict = changedVerdict(check, change, now);
  assert.match(verdict.unverifiable ?? '', /this order changed what it runs: package\.json, script e2e: was "a", is now "b"\. So it was not run\./);
  const review = { criteria: [{ criterionId: 'check:e2e', result: 'unverified', evidence: verdict.evidence }] } as unknown as Review;
  assert.equal(changeOf([{ words: 'package.json, script e2e: was "a", is now "b"', now: 'b' }], [review], 'check:e2e'), null);
  assert.notEqual(changeOf([{ words: 'package.json, script e2e: was "a", is now "b"', now: 'c' }], [review], 'check:e2e'), null);
  assert.notEqual(changeOf([{ words: 'package.json, script e2e: was "a", is now "b"', now: 'b' }], [review], 'check:other'), null);
  assert.equal(changeOf([], [], 'check:e2e'), null);
  const many = changeOf(Array.from({ length: 9 }, (_, i) => ({ words: `f${i} was changed`, now: '' })), [], 'check:e2e');
  assert.match(changedVerdict(check, many as NonNullable<typeof many>, now).unverifiable ?? '', /f5 was changed; and 3 more\./);
});

test('a check rests on the files its owner listed and those its command names', () => {
  const on = ['playwright.config.ts', 'e2e/setup/login.ts', 'tools/e2e.config.ts', 'Playwright.config.ts'];
  assert.deepEqual([...on, 'e2e/notes.spec.ts', 'src/a.ts', 'e2e'].filter((path) => restsOnFile(check, path)), on);
});
