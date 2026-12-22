// The try-out: one short message to an executor, outside any order, the way a work call would run on this
// machine now, on the payer the owner agreed to, in an empty directory. A try-out that answers can be saved
// as the machine's default; one that fails changes nothing (the former default stays in force).
//
// The candidate is checked by the code that checks a choice of executor (`agreedChoice`). A choice that is not one
// at all (who pays is not said, a key for an executor that has none) is refused as a request. A choice the
// machine cannot honour now (another payer than the one agreed to, a login that is gone, a key that cannot
// be read, a program that is not there) is a try-out that failed, with the kind: it is what setup shows and
// goes back from. The call itself is the adapter's, started by the engine behind the wall in force.
import {
  SCHEMA_VERSION,
  type TryoutFailureKind,
  type TryoutResult,
} from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { newId } from '../core/ids.ts';
import type { ExecutorChoiceParams, TryoutRunParams } from '../core/protocol.ts';
import type { TryoutResponse, TryoutTokens } from '../executor/adapter.ts';
import { callLimitSeconds, CLAUDE_CODE, masked, short } from '../executor/claude-code.ts';
import { transaction } from '../store/database.ts';
import { liftHold } from '../store/login-holds.ts';
import { endTryout, insertTryout } from '../store/tryouts.ts';
import type { Act } from '../store/journal.ts';
import { DEFAULT_CALL_TIMEOUT_SECONDS, withoutWallOff } from './executors.ts';
import { agreedChoice, writeMachineSettings, type ServiceContext } from './handlers.ts';

// The longest a try-out may take, whatever call limit the candidate has.
export const TRYOUT_MAX_SECONDS = 120;
// How much of the answer is kept: it is one word, and a reply that is more is cut.
const ANSWER_CHARS = 2000;

// The limit of a try-out: the candidate's own call limit, at most TRYOUT_MAX_SECONDS; for Claude Code a drill's shorter
// one (`call_limit_ms`) applies here too, as it does to the adapter's other calls.
export function tryoutLimitSeconds(choice: Pick<ExecutorChoiceParams, 'executor' | 'callTimeoutSeconds'>, env: NodeJS.ProcessEnv): number {
  const seconds = Math.min(choice.callTimeoutSeconds ?? DEFAULT_CALL_TIMEOUT_SECONDS, TRYOUT_MAX_SECONDS);
  return choice.executor === CLAUDE_CODE ? callLimitSeconds(seconds, env) : seconds;
}

// What a choice the machine cannot honour now comes to, from the reason `agreedChoice` refused it; null for a
// refusal that is about the request itself (the choice is not one).
function unmet(error: unknown): { kind: TryoutFailureKind; reason: string } | null {
  if (!(error instanceof VigivelaError) || error.code !== 'executor_unavailable') return null;
  const details = error.details ?? {};
  if ('agreed' in details && 'found' in details) return { kind: 'billing', reason: error.message };
  // The key at the reference cannot be read.
  if ('credential' in details) return { kind: 'login', reason: error.message };
  if (details.status === 'not_installed') return { kind: 'not_installed', reason: error.message };
  if (details.status === 'login_required') return { kind: 'login', reason: error.message };
  return { kind: 'other', reason: error.message };
}

// Words as they may be kept and shown: no key or address, and not long.
const plain = (words: string): string => short(masked(words));

function tokensOf(tokens: TryoutTokens | null): TryoutResult['tokens'] {
  return tokens === null ? null : { inputTokens: tokens.inputTokens, outputTokens: tokens.outputTokens, totalTokens: tokens.totalTokens };
}

// A person asks for an executor to be tried out. The control token was checked by the caller. The person's act is
// written in the journal when the try-out starts, in the transaction that opens it, naming it.
export function handleTryoutRun(ctx: ServiceContext, params: TryoutRunParams, act: Act | null = null): Promise<TryoutResult> {
  const tryoutId = newId('try');
  // The turn is held from the handler's first look until the try-out has ended, however it ends.
  return ctx.engine.turnsFor(params.defaultExecutor.executor).within('try-out', tryoutId, null, () => runTryout(ctx, params, tryoutId, act));
}

async function runTryout(ctx: ServiceContext, params: TryoutRunParams, tryoutId: string, act: Act | null): Promise<TryoutResult> {
  const candidate = params.defaultExecutor;
  const startedAt = ctx.now();
  const began = Date.now();
  const limitSeconds = tryoutLimitSeconds(candidate, process.env);

  let chosen: Awaited<ReturnType<typeof agreedChoice>> | null = null;
  let refused: { kind: TryoutFailureKind; reason: string } | null = null;
  try {
    chosen = await agreedChoice(ctx, candidate, null, await ctx.executors.connections(null));
  } catch (error) {
    refused = unmet(error);
    if (refused === null) throw error;
  }
  transaction(ctx.db, () => {
    insertTryout(ctx.db, { tryoutId, candidate: JSON.stringify(candidate), requestedBy: `person:${params.requester ?? 'unknown'}`, saveAsDefault: params.saveAsDefault, startedAt });
    act?.record(ctx.db, { tryoutId, candidate, saveAsDefault: params.saveAsDefault });
  });

  // Running the try-out lifts the hold on Vigivela's login of Claude Code, so that its renewal is the one the hold allows:
  // only where a renewal follows (Claude Code paid by a subscription, behind the wall that lets it renew, with a login of Vigivela's own).
  if (chosen !== null && chosen.executor === 'claude-code' && chosen.settings.billingSource.startsWith('subscription:') && ctx.engine.renewalApplies()) liftHold(ctx.db, { person: `person:${params.requester ?? 'unknown'}`, orderId: null, tryoutId }, ctx.now());

  let response: TryoutResponse;
  if (chosen === null) {
    response = { kind: 'failed', failure: refused?.kind ?? 'other', detail: refused?.reason ?? 'The candidate was refused.', tokens: null };
  } else {
    const adapter = ctx.adapterFor(chosen.executor, chosen.settings);
    response = adapter === null ? { kind: 'failed', failure: 'other', detail: `The service has no way to try out ${chosen.executor}.`, tokens: null } : await ctx.engine.runTryout(tryoutId, adapter, limitSeconds);
  }

  const durationMs = Date.now() - began;
  const answered = response.kind === 'answered';
  const answer = response.kind === 'answered' ? masked(response.answer).slice(0, ANSWER_CHARS) : null;
  const failure = response.kind === 'failed' ? { kind: response.failure, reason: plain(response.failure === 'confinement' ? withoutWallOff(response.detail) : response.detail) } : null;
  const tokens = tokensOf(response.tokens);
  const usage = response.kind === 'failed' ? (response.usage ?? []) : [];
  const saved = answered && params.saveAsDefault && chosen !== null;
  const endedAt = ctx.now();
  transaction(ctx.db, () => {
    endTryout(
      ctx.db,
      tryoutId,
      {
        outcome: answered ? 'answered' : 'failed',
        failureKind: failure?.kind ?? null,
        detail: failure?.reason ?? null,
        answer,
        durationMs,
        inputTokens: tokens?.inputTokens ?? null,
        outputTokens: tokens?.outputTokens ?? null,
        totalTokens: tokens?.totalTokens ?? null,
        usage,
      },
      endedAt,
    );
    // Only an answer saves a default, and it carries the try-out: what was agreed to is what was tried.
    if (saved && chosen !== null) writeMachineSettings(ctx, { chosen, wallRead: null, requester: params.requester, tryoutId });
  });
  return {
    schemaVersion: SCHEMA_VERSION,
    tryoutId,
    executor: candidate.executor,
    billingSource: chosen?.settings.billingSource ?? candidate.billing,
    startedAt,
    endedAt,
    outcome: answered ? 'answered' : 'failed',
    durationMs,
    limitSeconds,
    tokens,
    answer,
    failure,
    savedAsDefault: saved,
    usage,
  };
}
