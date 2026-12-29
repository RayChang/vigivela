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
      run: async (run, { writes }) => {
        const name = (run[1] as string).replace('.sh', '');
        ran.push(writes ? `${name} in a copy` : name);
        return (answers[name] as NonNullable<(typeof answers)[string]>)(writes, signal);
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
  assert.deepEqual(Object.keys(state.results[0] ?? {}).sort(), ['failed', 'from', 'kind', 'name', 'passed', 'run', 'seconds', 'turn', 'writes']);
  assert.deepEqual(state.results[2]?.failed, { why: 'project', say: 'It ran and did not pass.', tail: ['said'] });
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
