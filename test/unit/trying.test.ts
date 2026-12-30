// The trying of commands that were found: which of them run, how often, and what is kept of it. The place they run in is a
// stand-in here; the wall, the tree and the command line are in test/integration/drill-find-checks.test.ts.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import type { ChecksTried, FoundCheck } from '../../src/core/contracts.ts';
import type { ProjectId } from '../../src/core/ids.ts';
import type { CommandResult } from '../../src/engine/command.ts';
import { CheckTrying, leftTrying, noteTrying, type TryAsk, type TryDeps, type TryPlace } from '../../src/engine/trying.ts';
import { cleanup, makeTempDir, waitFor } from '../helpers/harness.ts';

afterEach(cleanup);

const project = 'prj_1' as ProjectId;
const command = (name: string, kind: FoundCheck['kind'], turn: FoundCheck['turn'] = 1): FoundCheck => ({ name, kind, run: ['sh', `${name}.sh`], from: ['ci.yml'], turn });
const ended = (exitCode: number, more: Partial<Extract<CommandResult, { kind: 'ended' }>> = {}): CommandResult => ({ kind: 'ended', exitCode, signal: null, timedOut: false, stopped: false, durationMs: 1200, outputBytes: 0, outputDigest: '', outputTail: 'said', outputCut: false, groupGone: true, outputOpen: false, ...more });
const machine = { path: '/usr/bin:/bin', shown: [], bySetup: true, home: '/home/nobody', hidden: [] };

// Answers by the name of the command, once for each time it runs; what ran is in `ran`.
async function started(answers: Record<string, (writes: boolean, signal: AbortSignal) => CommandResult | null | Promise<CommandResult | null>>, commands: FoundCheck[], more: Partial<TryDeps> = {}, save?: TryAsk['save']) {
  const dir = await makeTempDir('vgv-try-');
  const ran: string[] = [];
  const log: string[] = [];
  let dropped = 0;
  const trying = new CheckTrying();
  const place = (_: string, signal: AbortSignal): Promise<TryPlace> =>
    Promise.resolve({
      dir,
      root: '/p',
      stale: null,
      run: async (run, { writes, ports }) => {
        const name = (run[1] as string).replace('.sh', '') + (ports ? '' : ' without ports');
        ran.push(writes ? `${name} in a copy` : name);
        return (answers[name] as NonNullable<(typeof answers)[string]>)(writes, signal);
      },
      outside: async (run) => {
        const name = `${(run[1] as string).replace('.sh', '')} outside`;
        ran.push(name);
        return (answers[name] as NonNullable<(typeof answers)[string]>)(false, signal);
      },
      drop: () => Promise.resolve((dropped += 1)),
    });
  const { tryId } = trying.begin({ projectId: project, commands, machine, save }, { place, now: () => 'now', log: (m) => void log.push(m), ...more });
  const over = (): Promise<ChecksTried> => waitFor('the trying to end', () => Promise.resolve([trying.show(project, tryId)].find((s) => s.endedAt !== null)));
  return { trying, tryId, ran, log, over, dropped: () => dropped };
}

test('each is tried read-only and then in a copy; the others of a kind only while none of it passed', async () => {
  const t = await started(
    { lint: () => ended(0), 'lint-2': () => ended(0), types: (writes) => ended(writes ? 0 : 2), test: () => ended(1), 'test-unit': () => ended(0), 'test-db': () => ended(1), slow: () => ended(143, { timedOut: true }) },
    [command('lint', 'lint'), command('types', 'types'), command('test', 'test'), command('slow', 'build'), command('lint-2', 'lint', 2), command('test-unit', 'test', 3), command('test-db', 'test', 3)],
  );
  const state = await t.over();
  assert.deepEqual(t.ran, ['lint', 'types', 'types in a copy', 'test', 'test in a copy', 'slow', 'test-unit', 'test-db', 'test-db in a copy']);
  assert.deepEqual(state.results.map((r) => [r.name, r.passed, r.writes, r.failed?.why ?? null]), [
    ['lint', true, false, null],
    ['types', true, true, null],
    ['test', false, false, 'project'],
    ['slow', false, false, 'time'],
    ['test-unit', true, false, null],
    ['test-db', false, false, 'project'],
  ]);
  assert.deepEqual([state.problem, state.now, t.dropped()], [null, null, 1]);
  // The public shape of the record.
  assert.deepEqual(Object.keys(state).sort(), ['endedAt', 'now', 'problem', 'projectId', 'results', 'schemaVersion', 'startedAt', 'tryId']);
  assert.deepEqual(Object.keys(state.results[0] ?? {}).sort(), ['failed', 'from', 'kind', 'name', 'passed', 'run', 'seconds', 'tests', 'turn', 'writes']);
  assert.deepEqual(state.results[2]?.failed, { why: 'project', say: 'It ran and did not pass.', tail: ['said'] });
});

test('where the ports cost time, one that passed shows whether it needs them; a long one is not run again for that', async () => {
  const said = (tests: number): CommandResult => ended(0, { outputTail: ` ${tests} pass\n 0 fail\n` });
  const t = await started(
    { lint: () => ended(0), 'lint without ports': () => ended(0), unit: () => said(3), 'unit without ports': () => said(1), web: () => said(3), 'web without ports': () => ended(1), long: () => ended(0, { durationMs: 90_000 }), bad: () => ended(1) },
    [command('lint', 'lint'), command('unit', 'test'), command('web', 'test'), command('long', 'build'), command('bad', 'types')],
    { portsCost: true },
  );
  const { results } = await t.over();
  assert.deepEqual(t.ran, ['lint', 'lint without ports', 'unit', 'unit without ports', 'web', 'web without ports', 'long', 'bad', 'bad in a copy']);
  assert.deepEqual(results.map((r) => [r.name, r.passed, r.ports]), [['lint', true, false], ['unit', true, undefined], ['web', true, undefined], ['long', true, undefined], ['bad', false, undefined]]);
});

test('a command that ends without a fault and ran no test is not one of the tests that passed; what is no test may say so', async () => {
  const help = 'Usage: bun run [flags] <file or script>\n\nFlags:\n  --silent\n';
  const t = await started(
    { test: () => ended(0, { outputTail: help }), 'test-unit': () => ended(0, { outputTail: ' 0 pass\n 0 fail\n' }), 'test-db': () => ended(0, { outputTail: ' 3 pass\n 0 fail\n' }), 'test-own': () => ended(0, { outputTail: 'all good\n' }), lint: () => ended(0, { outputTail: help }) },
    [command('lint', 'lint'), command('test', 'test'), command('test-unit', 'test', 3), command('test-db', 'test', 3), command('test-own', 'test', 3)],
  );
  const state = await t.over();
  assert.deepEqual(state.results.map((r) => [r.name, r.passed, r.failed?.why ?? null, r.tests]), [
    ['lint', true, null, null],
    ['test', false, 'no_tests', 0],
    ['test-unit', false, 'no_tests', 0],
    ['test-db', true, null, 3],
    ['test-own', true, null, null],
  ]);
  // A copy to write in would not make it run a test.
  assert.deepEqual(t.ran, ['lint', 'test', 'test-unit', 'test-db', 'test-own']);
  assert.match(state.results[1]?.failed?.say ?? '', /ran no test/);
});

test('what came of it is kept when it ends, with the reason of each that did not pass and also where it broke off; not of one that was stopped', async () => {
  const kept: ChecksTried[] = [];
  const keep = (state: ChecksTried): void => void kept.push(state);
  await (await started({ lint: () => ended(0), test: () => ended(1) }, [command('lint', 'lint'), command('test', 'test')], { keep })).over();
  assert.deepEqual(kept.map((s) => [s.endedAt, s.problem, s.results.map((r) => [r.name, r.failed?.why ?? null])]), [['now', null, [['lint', null], ['test', 'project']]]]);

  await (await started({}, [command('test', 'test')], { keep, place: () => Promise.reject(new Error('no room')) })).over();
  assert.deepEqual([kept.length, kept[1]?.problem, kept[1]?.results], [2, 'no room', []]);

  const hangs = (_: boolean, signal: AbortSignal): Promise<null> => new Promise((resolve) => signal.addEventListener('abort', () => resolve(null), { once: true }));
  const t = await started({ test: hangs }, [command('test', 'test')], { keep });
  await waitFor('it to run', () => Promise.resolve(t.trying.show(project, t.tryId).now === 'test' || undefined));
  await t.trying.stop(project, t.tryId);
  assert.equal(kept.length, 2);
});

test('one that is stopped, or that nobody asks after any more, ends with its place removed; only one runs in a project', async () => {
  const hangs = (_: boolean, signal: AbortSignal): Promise<null> => new Promise((resolve) => signal.addEventListener('abort', () => resolve(null), { once: true }));
  const t = await started({ lint: () => ended(0), test: hangs }, [command('lint', 'lint'), command('test', 'test')]);
  await waitFor('the second to run', () => Promise.resolve(t.trying.show(project, t.tryId).now === 'test' || undefined));
  assert.throws(() => t.trying.begin({ projectId: project, commands: [], machine }, { place: () => Promise.reject(new Error('none')), now: () => '', log: () => {} }), /being tried already/);
  assert.throws(() => t.trying.show(project, 'try_other'), /does not know this trying/);
  const stopped = await t.trying.stop(project, t.tryId);
  assert.deepEqual([stopped.problem, stopped.results.length, t.dropped()], ['It was stopped.', 1, 1]);

  const left = await started({ test: hangs }, [command('test', 'test')], { unaskedMs: 40 });
  await waitFor('it to end by itself', () => Promise.resolve(left.dropped() === 1 || undefined));
  assert.equal(left.trying.show(project, left.tryId).problem, 'It was stopped.');
});

test('what the owner wants saved is saved with nobody asking, and not where it was stopped', async () => {
  const saved: string[][] = [];
  const save = (tried: ChecksTried): string[] => {
    const names = tried.results.filter((r) => r.passed).map((r) => r.name);
    saved.push(names);
    return names;
  };
  const slow = (): Promise<CommandResult> => new Promise((resolve) => setTimeout(() => resolve(ended(0)), 80));
  const t = await started({ lint: slow, test: () => ended(1) }, [command('lint', 'lint'), command('test', 'test')], { unaskedMs: 20 }, save);
  await waitFor('it to be saved', () => Promise.resolve(saved.length === 1 || undefined));
  const state = await t.over();
  assert.deepEqual([state.problem, state.saved, saved], [null, ['lint'], [['lint']]]);

  const hangs = (_: boolean, signal: AbortSignal): Promise<null> => new Promise((resolve) => signal.addEventListener('abort', () => resolve(null), { once: true }));
  const stopped = await started({ lint: () => ended(0), test: hangs }, [command('lint', 'lint'), command('test', 'test')], {}, save);
  assert.equal((await stopped.trying.stop(project, stopped.tryId)).saved, undefined);
  const refused = await started({ lint: () => ended(0) }, [command('lint', 'lint')], {}, () => {
    throw new Error('Nothing was saved: the file was changed.');
  });
  assert.equal((await refused.over()).problem, 'Nothing was saved: the file was changed.');
  assert.equal(saved.length, 1);
});

test('a place that cannot be made is said, and what a killed service left is found again', async () => {
  const t = await started({}, [command('test', 'test')], { place: () => Promise.reject(new Error('The disk is full.')) });
  assert.deepEqual([(await t.over()).problem, t.log.length], ['The disk is full.', 1]);
  const dir = await makeTempDir('vgv-left-');
  assert.equal(leftTrying(dir), null);
  noteTrying({ dir, root: '/p' });
  assert.deepEqual(leftTrying(dir), { root: '/p', process: null });
});

test('end-to-end tests are tried in a copy behind the wall, and outside it only where their owner said so; their parts wait for that', async () => {
  const said = (tests: number): CommandResult => ended(0, { outputTail: `  ${tests} passed (2.1s)\n` });
  const [e2e, smoke] = [command('e2e', 'e2e'), command('e2e-smoke', 'e2e', 3)];
  // They write their traces beside them, so a read-only place shows nothing.
  const inside = await started({ lint: () => ended(0), e2e: () => ended(1), 'e2e-smoke': () => said(1) }, [command('lint', 'lint'), e2e, smoke]);
  assert.deepEqual((await inside.over()).results.map((r) => [r.name, r.passed]), [['lint', true], ['e2e', false]]);
  assert.deepEqual(inside.ran, ['lint', 'e2e in a copy']);
  assert.deepEqual((await (await started({ e2e: () => said(4) }, [e2e])).over()).results.map((r) => [r.passed, r.writes, r.tests]), [[true, true, 4]]);

  const yes = (c: FoundCheck): FoundCheck => ({ ...c, outside: true });
  const outside = await started({ 'e2e outside': () => said(0), 'e2e-smoke outside': () => said(1) }, [yes(e2e), yes(smoke)]);
  const { results } = await outside.over();
  assert.deepEqual(outside.ran, ['e2e outside', 'e2e-smoke outside']);
  assert.deepEqual(results.map((r) => [r.name, r.passed, r.writes, r.outside, r.failed?.why ?? null]), [['e2e', false, false, true, 'no_tests'], ['e2e-smoke', true, false, true, null]]);

  // What the machine lacks is no fault of the project.
  const lacks = await started({ 'e2e outside': () => ended(1, { outputTail: "Error: browserType.launch: Executable doesn't exist at /x/chrome\n" }) }, [yes(e2e)]);
  assert.equal((await lacks.over()).results[0]?.failed?.why, 'machine');
});
