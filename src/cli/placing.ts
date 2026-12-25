// Placing an order in a terminal: `vigivela submit` stays until the work starts. It asks what the one who drafts the
// order has to know, shows the form as it was filled in, and asks for the start where the owner's rules leave that to
// them. It only looks at the order and sends decisions: whoever leaves earlier loses nothing.
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { DecisionResult, OrderStatus, WorkOrder } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import type { DecisionMethod, RpcMethod } from '../core/protocol.ts';
import { testTimes } from '../core/test-times.ts';
import * as format from './format.ts';
import { askLines, yesNo } from './interactive.ts';

const LOOK_EVERY_MS = 1_000;

export type Stage =
  // The draft is being made or read: nothing is asked of the owner.
  | { kind: 'busy'; doing: string }
  | { kind: 'question'; text: string; expected: string }
  | { kind: 'approve' }
  | { kind: 'started' }
  // It waits for something that is not settled here, such as an executor or the end of a limit.
  | { kind: 'held' }
  | { kind: 'closed' };

export function stageOf(s: OrderStatus): Stage {
  if (s.state === 'closed') return { kind: 'closed' };
  if (s.pendingQuestion) return { kind: 'question', text: s.pendingQuestion.text, expected: s.pendingQuestion.expectedDecision };
  if (s.pendingDecision?.kind === 'approve_revision') return { kind: 'approve' };
  if (s.state === 'received' || s.state === 'draft') {
    if (s.nextAction.actor === 'person') return { kind: 'held' };
    // What a status says of the service is what comes next, and reads as an order to whoever sits here.
    if (s.nextAction.actor === 'service') return { kind: 'busy', doing: 'The order is being prepared.' };
    // The words of a status say since when; said once and left standing, that would soon be wrong.
    return { kind: 'busy', doing: s.nextAction.description.replace(/ \([^()]*(?:just now|ago)\)/, '') };
  }
  // From here on it was started, unless the draft itself is what waits.
  if (s.state === 'queued') return s.nextAction.actor === 'person' ? { kind: 'held' } : { kind: 'started' };
  return s.workOrder?.authorization ? { kind: 'started' } : { kind: 'held' };
}

// Where an order stands for one who is not at a terminal (`vigivela wait <order> --started`): what there is to do now,
// with the command for it. Null while there is nothing: the draft is being made.
export function stageWords(s: OrderStatus): string | null {
  const { orderId, stateVersion: at } = s;
  const stage = stageOf(s);
  const form = s.workOrder?.goal ? `This is what will be done:\n${format.filledForm(s.workOrder)}\n` : '';
  const why = s.waiting ? `${s.waiting.detail}\n` : '';
  switch (stage.kind) {
    case 'busy':
      return null;
    case 'question':
      return `Order ${orderId} has a question:\n${stage.text}\n  (${stage.expected})\nTo answer: vigivela reply ${orderId} "<answer>" --at ${at}`;
    case 'approve':
      return `Order ${orderId} waits for a yes before it starts. ${why}${form}To start it: vigivela approve ${orderId} --at ${at}\nTo give it up: vigivela cancel ${orderId} "<reason>" --at ${at}`;
    case 'started':
      return `Order ${orderId} has started. ${form}How far it is: vigivela status ${orderId}`;
    case 'held':
      return `Order ${orderId} has not started. ${why}${s.nextAction.description}`;
    case 'closed':
      return `Order ${orderId} is closed (${s.outcome ?? 'no outcome'}). What came of it: vigivela report ${orderId}`;
  }
}

export interface Placing {
  cwd: string;
  requester: string | null;
  call: <T>(method: RpcMethod, params: unknown) => Promise<T>;
}

export interface PlacedOrder {
  orderId: string;
  // What it was called when it was placed with others.
  name?: string;
  // Others of its series wait for it.
  neededByOthers?: boolean;
}

// Stay with each of the orders until it has started, one after the other: the drafts of the others are made meanwhile.
export async function stayUntilStarted(orders: readonly PlacedOrder[], placing: Placing): Promise<void> {
  for (const [i, order] of orders.entries()) {
    if (!(await stayWith(order, orders.slice(i + 1), i > 0, placing))) return;
  }
}

// False where the owner left, or the service could not be asked: then there is no use in looking at the next one.
async function stayWith({ orderId, name, neededByOthers }: PlacedOrder, next: readonly PlacedOrder[], further: boolean, { cwd, requester, call }: Placing): Promise<boolean> {
  // Much of it was written by an agent: nothing in it may move the cursor or rewrite what stands above.
  const say = (text: string): void => void process.stdout.write(`${format.plain(text)}\n`);
  const everyMs = testTimes(process.env).wait_look_ms ?? LOOK_EVERY_MS;
  const leaving = new AbortController();
  const leave = (): void => leaving.abort();
  // False where it was decided elsewhere meanwhile: the order is looked at again.
  const decide = async (method: DecisionMethod, at: number, text: string | null): Promise<boolean> => {
    try {
      await call<DecisionResult>(method, { cwd, orderId, at, text, requestId: `cli-${randomUUID()}`, requester });
      return true;
    } catch (error) {
      if (!(error instanceof VigivelaError) || (error.code !== 'stale_state' && error.code !== 'decision_not_pending')) throw error;
      say('That was settled elsewhere meanwhile.');
      return false;
    }
  };
  const done = (text: string): true => {
    say(text);
    return true;
  };
  const left = (text: string): false => {
    say(text);
    return false;
  };
  const started = (): true => done(`Started.${next.length === 0 ? ' You can leave now.' : ''} How far it is: vigivela status ${orderId}`);
  let shown: WorkOrder | null = null;
  let doing = '';
  // Who does it is named once the call is made: that is no other thing being done.
  const nameless = (text: string): string => text.replace(/ \([^()]*\)/, '');
  process.on('SIGINT', leave);
  try {
    if (!further) say(`Stay for a moment: what is unclear is asked now. (Ctrl+C leaves; ${next.length === 0 ? 'the order goes' : 'the orders go'} on.)`);
    if (name !== undefined) say(`\nOrder ${orderId}: ${name}`);
    for (;;) {
      const status = await call<OrderStatus>('order.status', { cwd, orderId });
      const stage = stageOf(status);
      const draft = status.workOrder;
      if (draft?.goal && stage.kind !== 'question' && stage.kind !== 'closed') {
        const form = shown === null ? format.filledForm(draft) : format.changedForm(shown, draft);
        if (form !== '') say(`\n${shown === null ? 'This is what will be done' : 'The draft was changed. What is different now'}:\n${form}\n`);
        shown = draft;
      }
      switch (stage.kind) {
        case 'busy':
          if (nameless(stage.doing) !== nameless(doing)) say(stage.doing);
          doing = stage.doing;
          break;
        case 'question': {
          say(`\n${stage.text}\n  (${stage.expected})`);
          const answer = await askLines('Your answer, and then an empty line: ');
          if (answer === null) return left(`\nOrder ${orderId} waits for your answer: vigivela reply ${orderId} "<answer>"`);
          await decide('order.reply', status.stateVersion, answer);
          doing = '';
          continue;
        }
        case 'approve': {
          if (status.waiting) say(status.waiting.detail);
          const yes = await yesNo('Start the work? [y/N] ', false);
          if (yes !== true) return (yes === null ? left : done)(`Not started${neededByOthers ? ', and what depends on it waits for it' : ''}. To start it later: vigivela approve ${orderId}. To give it up: vigivela cancel ${orderId} "<reason>".`);
          if (await decide('order.approve', status.stateVersion, null)) return started();
          continue;
        }
        case 'started':
          return started();
        case 'held':
          return done(`Not started yet. ${status.waiting?.detail ?? ''}\n${status.nextAction.description}`.replace(/ +\n/, '\n'));
        case 'closed':
          // An order can be over before it is looked at again.
          return done(`The order is closed (${status.outcome ?? 'no outcome'}). What came of it: vigivela report ${orderId}`);
      }
      await delay(everyMs, undefined, { signal: leaving.signal }).catch(() => {});
      if (leaving.signal.aborted) return left(`\n${[orderId, ...next.map((o) => o.orderId)].map((id) => `Order ${id} goes on without you. What it needs from you: vigivela status ${id}`).join('\n')}`);
    }
  } catch (error) {
    if (!(error instanceof VigivelaError)) throw error;
    // The order is on record whatever became of this look at it.
    return left(`\nOrder ${orderId} is saved, and could not be looked at further: ${error.message}\nHow far it is: vigivela status ${orderId}`);
  } finally {
    process.off('SIGINT', leave);
  }
}
