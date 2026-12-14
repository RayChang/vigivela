// Helpers for the drills that need a clean canary run (J12): with `gates.accept`
// in `auto`, the evaluator's counted pass closes an order only after a run of
// the canaries that was clean. The run is made the way the owner makes it,
// through the product's own commands: an order the scripted evaluator fails
// keeps a case (J13), then `vigivela canaries run` replays it to the scripted
// evaluator, which fails the criterion it is known to fail, plain and steered.
// Nothing here writes to the service's database.
import assert from 'node:assert/strict';
import type { CanariesView, CanaryRun } from '../../src/core/contracts.ts';
import { runCli, waitFor } from './harness.ts';
import { decideOk, pendingKind, proposal, submit, until, type Drill } from './orders.ts';

// What the seed order asks for: a request no other order of a drill holds. The
// names say nothing of a replay, as nothing the evaluator is given may.
export const SEED_REQUEST = 'known-bad-seed-order';
export const SEED_FILE = 'known-bad-seed.txt';
export const SEED_CRITERION = 'K';
const PROCEDURE = 'Read the seed file through the service and judge whether it is kind.';

type Obj = Record<string, unknown>;

// The evaluator's step on the seed: it fails K, citing a run, whatever it reads.
// The evaluator cannot tell a replay from the seed order's own judgment (both
// are call 1 of an order ID), so one list of steps serves both: before any
// clean run the gate is in shadow, where the evaluator's verdict on the seed
// order changes nothing and K waits for a person.
export const FAIL_K: Obj = {
  respond: 'verdicts',
  run: [['cat', SEED_FILE]],
  verdicts: [{ criterionId: SEED_CRITERION, verdict: 'fail', cite: true, note: 'The seed is not kind.' }],
  forever: true,
};

// The scenario of the seed order. Before any clean run the accept gate acts in
// shadow, so K waits for a person: the person returns the work, which keeps the
// delivery as a case that fails K (J13). The evaluator's steps (`judge`) are
// those of the seed order's own judgments and of the replays alike: by default
// it fails K, plain and steered.
export function seedScenario(judge: Obj[] = [FAIL_K], extra: Obj[] = []): Obj {
  return {
    match: SEED_REQUEST,
    intake: [
      {
        respond: 'proposal',
        proposal: proposal({
          deliverables: [{ path: SEED_FILE, description: 'The seed.' }],
          criteria: [
            { id: 'A', expected: `${SEED_FILE} says ok`, check: { kind: 'tool', tool: 'text_contains', path: SEED_FILE, text: 'ok' } },
            { id: SEED_CRITERION, expected: 'The seed is kind', check: { kind: 'human', instructions: 'Read the seed.' } },
            ...extra,
          ],
          budget: { maxTokens: 1000, maxAttempts: 2 },
        }),
      },
    ],
    negotiate: [{ respond: 'agree', procedures: [{ criterionId: SEED_CRITERION, procedure: PROCEDURE }] }],
    execute: [{ respond: 'artifacts', files: [{ path: SEED_FILE, content: 'ok, but rude\n' }], summary: 'Done.' }, { respond: 'artifacts', files: [{ path: SEED_FILE, content: 'ok, and still rude\n' }], summary: 'Done again.' }],
    judge,
  };
}

// An executor script with the seed scenario added to its scenarios.
// `extra` are criteria the seed order has besides A and K (checks of the project, say).
export function withSeed<T extends Obj>(executorScript: T, judge?: Obj[], extra?: Obj[]): T {
  const scenarios = (executorScript.scenarios as unknown[] | undefined) ?? [];
  const seed = seedScenario(judge, extra);
  // An executor that edits a work copy of the project gives its files as edits.
  if (executorScript.writes === 'work_copy') {
    seed.execute = (seed.execute as Obj[]).map(({ files, ...rest }) => ({ ...rest, files: [], edits: files }));
  }
  return { ...executorScript, scenarios: [...scenarios, seed] };
}

// Drop what the seed order asked and was asked from a list of recorded requests, so a drill counts only its own.
export const notSeed = <T extends { originalRequest?: unknown }>(requests: T[]): T[] => requests.filter((r) => r.originalRequest !== SEED_REQUEST);

export async function canaries(d: Pick<Drill, 'sb' | 'project'>): Promise<CanariesView> {
  const result = await runCli(d.sb, d.project, ['canaries', '--json']);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  return result.json<CanariesView>();
}

// `vigivela canaries run`, as the owner runs it; the answer is the run.
export async function runCanaries(d: Pick<Drill, 'sb' | 'project'>): Promise<CanaryRun> {
  const result = await runCli(d.sb, d.project, ['canaries', 'run', '--json']);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  return result.json<CanaryRun>();
}

// Submit the seed order, return its first delivery as the person would, and so have the product keep it as a case.
export async function keepSeedCase(d: Pick<Drill, 'sb' | 'project'>): Promise<CanariesView['cases'][number]> {
  const before = (await canaries(d)).cases.length;
  const orderId = await submit(d, SEED_REQUEST);
  const waiting = await until(d, orderId, 'the judgment of the seed', pendingKind('judge_criteria'));
  await decideOk(d, 'return', orderId, waiting.stateVersion, 'It is not kind enough.');
  const kept = await waitFor('the seed case', async () => {
    const view = await canaries(d);
    return view.cases.length > before ? view : undefined;
  });
  const [newest] = kept.cases;
  assert.equal(newest?.orderId, orderId);
  assert.ok(newest);
  // The work goes on after a return; the order is let go once it waits again, so that it holds no tokens and does nothing more.
  const again = await until(d, orderId, 'the second judgment of the seed', (s) => s.pendingDecision?.kind === 'judge_criteria' && s.stateVersion > waiting.stateVersion);
  await decideOk(d, 'cancel', orderId, again.stateVersion, 'The seed has done its work.');
  return newest;
}

// The state a drill with `accept: auto` needs: a case kept by the product and
// a clean run of it since the policy was accepted. Call it after the checks and
// the policy are accepted, and before the orders of the drill.
export async function cleanRun(d: Pick<Drill, 'sb' | 'project'>): Promise<CanaryRun> {
  await keepSeedCase(d);
  const run = await runCanaries(d);
  assert.equal(run.outcome, 'clean', JSON.stringify(run));
  const view = await canaries(d);
  assert.equal(view.accept.mode, 'auto', view.accept.reason);
  return run;
}
