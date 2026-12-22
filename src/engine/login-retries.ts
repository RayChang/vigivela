// The orders that go on when the owner has signed in again (spec section 5, "Which orders go on, in both modes"). The
// sign-in is the decision of the person who signed in, for every order that waited for it: the list is taken after the
// renames, the hold on the login is lifted in that person's name, and then each order gets that person's `retry` through
// the steps a person's retry takes (blocks ended by the person, the state moved on by `transition`, and a conclusion of
// the rules in `shadow` marked as answered by a sign-in). Called inside one transaction by the exchange, which closes
// its record in the same transaction. Nothing of a login is read here.
import type { LoginRetried, LoginRetryFailed } from '../core/contracts.ts';
import type { LoginAgent } from '../store/login-exchanges.ts';
import type { Database } from '../store/database.ts';
import { listOpenBlocks } from '../store/blocks.ts';
import { latestChoicesOfProjects } from '../store/executors.ts';
import { activeHold, liftHold } from '../store/login-holds.ts';
import { writingFor } from '../store/engine.ts';
import { getOrderById, listOpenOrderIds } from '../store/orders.ts';
import { recordSignInDecision } from '../store/policy.ts';
import { endBlocks, isWorkLoop } from './blocks.ts';
import { goingOnFrom, transition } from './transitions.ts';

const CLAUDE_CODE = 'claude-code';
// The cause of a block that the hold on the login set (the same word as HOLD_CAUSE in engine.ts).
const BILLING_HOLD = 'billing_hold';

// The orders that wait for the login or for the limit of a subscription, in every project whose chosen executor is
// Claude Code. Those at a bound and those whose retry is a person's are included; an order that waits for a person for
// any other cause, or whose project is worked by the model API, is not.
export function ordersWaitingForLogin(db: Database, agent: LoginAgent = CLAUDE_CODE): LoginRetried[] {
  const found: LoginRetried[] = [];
  const projects = new Map(latestChoicesOfProjects(db).filter((c) => c.executor === agent).map((c) => [c.projectId as string, c]));
  for (const orderId of listOpenOrderIds(db)) {
    const row = getOrderById(db, orderId);
    const project = row === undefined ? undefined : projects.get(row.projectId);
    if (row === undefined || project === undefined) continue;
    const billing = project.settings?.billingSource ?? null;
    const waits = listOpenBlocks(db, orderId).some((b) => {
      if (b.kind !== 'unavailable') return false;
      const cause = b.facts.cause;
      if (cause === 'login' || cause === BILLING_HOLD) return true;
      // The limit passes by itself where a subscription pays: the block says so, and the agreed payer does.
      return cause === 'quota' && (billing === null ? b.facts.passes !== undefined : billing.startsWith('subscription:'));
    });
    if (waits) found.push({ orderId, projectId: row.projectId, root: project.root });
  }
  return found;
}

// The act the retries of a sign-in come from (the audit trail, slice 4): the journal entry of the act that let the orders go
// on, and the interface its request came through (null where none did). Each `retry` event the sign-in writes names both.
export interface ExchangeAct {
  actId: string | null;
  via: string | null;
}

export interface SignInRetries {
  went: LoginRetried[];
  failed: LoginRetryFailed[];
}

// Lifts the hold, then retries each waiting order in the name of `person` (for example `person:ray`). Call inside a
// transaction. An order that cannot be retried is given back as failed with its reason and leaves the others as they are:
// each is made under a savepoint, so that what a failed one wrote is taken back. The reason names nothing of a login.
// `act` is the act the retries come from: for an exchange a person made, the entry of the `login.replace` act and the
// interface of its request; their events name both, as a person's decision's do (`writingFor`). For the exchange that a
// start finishes there is no request: the act is the service's own entry `login.repaired`, and the interface is null.
export function retryBySignIn(db: Database, person: string, now: string, log: (message: string) => void = () => {}, act: ExchangeAct = { actId: null, via: null }, agent: LoginAgent = CLAUDE_CODE): SignInRetries {
  if (!db.inTransaction) throw new Error('The retries of a sign-in are made inside one transaction.');
  const waiting = ordersWaitingForLogin(db, agent);
  if (agent === CLAUDE_CODE && activeHold(db) !== null) liftHold(db, { person, orderId: null, tryoutId: null }, now);
  const result: SignInRetries = { went: [], failed: [] };
  for (const order of waiting) {
    db.run('SAVEPOINT sign_in_retry');
    try {
      const row = getOrderById(db, order.orderId);
      if (row === undefined || row.state === 'closed') throw new Error('The order is not open any more.');
      if (row.pendingDecision?.commands.includes('retry') !== true) throw new Error('The order does not wait for a retry.');
      writingFor(db, act, () => {
        // As the retry of a person: its blocks end by that person, the last rung.
        endBlocks(db, row.orderId, (block) => !isWorkLoop(block), { ending: 'person', by: person, command: 'retry', what: 'A person chose retry, by signing in again.' }, now);
        recordSignInDecision(db, row.orderId, row.stateVersion, person, now);
        transition(
          db,
          { orderId: row.orderId, expectedVersion: row.stateVersion, from: [row.state], to: goingOnFrom(row.step), kind: 'retry', actor: person, reason: row.waiting?.detail ?? null, step: row.step },
          now,
        );
      });
      db.run('RELEASE sign_in_retry');
      result.went.push(order);
    } catch (error) {
      db.run('ROLLBACK TO sign_in_retry');
      db.run('RELEASE sign_in_retry');
      const reason = (error as Error).message;
      log(`order ${order.orderId}: it could not be retried after the sign-in: ${reason}`);
      result.failed.push({ ...order, reason });
    }
  }
  return result;
}
