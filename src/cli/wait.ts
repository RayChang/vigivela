// `vigivela wait`: end when an order of the project needs its owner, so that a shell can tell them
// (`vigivela wait && <any command>`). It only reads, with the request the list is made from.
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { connect, probe, readControlToken, rpc, ServiceUnreachable } from '../client/client.ts';
import type { OrderList, OrderStatus } from '../core/contracts.ts';
import { EXIT, VigivelaError } from '../core/errors.ts';
import { resolvePaths, type VigivelaPaths } from '../core/paths.ts';
import type { RpcMethod } from '../core/protocol.ts';
import { testTimes } from '../core/test-times.ts';
import { isReady, waitsForOwner } from '../core/words.ts';
import * as format from './format.ts';
import { stageWords } from './placing.ts';

const LOOK_EVERY_MS = 2_000;
// A service that is restarted is back well within this; one that was stopped stays so.
const GONE_AFTER_MS = 30_000;

export interface WaitTimes {
  lookEveryMs: number;
  goneAfterMs: number;
}

// The product's times, or those a drill set (src/core/test-times.ts).
export function waitTimes(env: NodeJS.ProcessEnv): WaitTimes {
  const set = testTimes(env);
  return { lookEveryMs: set.wait_look_ms ?? LOOK_EVERY_MS, goneAfterMs: set.wait_gone_ms ?? GONE_AFTER_MS };
}

// What a failed request says of a service that is away: nothing listens, no answer came in time, or the service stopped in
// the middle of one (the system names the end of a connection by a code such as ECONNRESET). Anything else does not pass
// by waiting, and ends the wait as what it is: what the service answered, or a fault of this program.
export function whyAway(error: unknown): string {
  if (error instanceof ServiceUnreachable) return error.message;
  if (error instanceof VigivelaError) {
    if (error.code === 'service_unavailable') return error.message;
    throw error;
  }
  const { code } = (error ?? {}) as { code?: unknown };
  if (error instanceof Error && typeof code === 'string' && !code.startsWith('ERR_')) return error.message;
  throw new VigivelaError('internal', `The wait ended by a fault of its own, not of the service: ${error instanceof Error ? error.message : String(error)}`);
}

// One request, or why no service answers. A service that went away is never started again from here: the owner may have
// stopped it.
async function ask<T>(paths: VigivelaPaths, method: RpcMethod, params: unknown): Promise<{ answer: T } | { away: string }> {
  try {
    return { answer: await rpc<T>(paths.socketPath, method, params, undefined, { via: 'cli', token: readControlToken(paths) }) };
  } catch (error) {
    return { away: whyAway(error) };
  }
}

// Why no service answers, or null where one does that this program can talk to: it may be another one than before.
async function stillAway(paths: VigivelaPaths): Promise<string | null> {
  try {
    return (await probe(paths)) === undefined ? `No service answers at ${paths.socketPath}.` : null;
  } catch (error) {
    return whyAway(error);
  }
}

type Listed = OrderList['orders'][number];

// What ends a wait for the orders of a project, asked at each look: every order that waits for its owner, once one needs
// them or has become ready to be merged. A result that was ready before does not end it while another order is at work,
// or the wait would be no use as long as one lies there.
export function endsTheWait(): (orders: readonly Listed[]) => Listed[] {
  let known: ReadonlySet<string> | null = null;
  return (orders) => {
    const ready = orders.filter(isReady).map((o) => o.orderId);
    const before = known ?? new Set(ready);
    known = new Set(ready);
    const waiting = orders.filter(waitsForOwner);
    const news = waiting.some((o) => !isReady(o) || !before.has(o.orderId));
    const atWork = orders.some((o) => o.state !== 'closed' && !waitsForOwner(o));
    return news || !atWork ? waiting : [];
  };
}

// What ends the wait, as a record and in words; undefined while it goes on.
type Found = { record: OrderList | OrderStatus; words: string } | undefined;

function found(list: OrderList, orders: OrderList['orders']): Found {
  return orders.length > 0 ? { record: { ...list, orders }, words: format.ordersFound({ ...list, orders }) } : undefined;
}

// The same for the start of one order: `vigivela submit` outside a terminal does not stay for it.
function settled(status: OrderStatus): Found {
  const words = stageWords(status);
  return words === null ? undefined : { record: status, words };
}

export async function cmdWait(args: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, strict: true, options: { json: { type: 'boolean' }, started: { type: 'boolean' } } });
  } catch (error) {
    throw new VigivelaError('usage', `${(error as Error).message} Run "vigivela help".`);
  }
  if (parsed.positionals.length > 1) throw new VigivelaError('usage', 'Usage: vigivela wait [<orderId>].');
  const orderId = parsed.positionals[0];
  const started = parsed.values.started ?? false;
  if (started && orderId === undefined) throw new VigivelaError('usage', 'Usage: vigivela wait <orderId> --started.');
  const times = waitTimes(process.env);
  const paths = resolvePaths();
  const cwd = process.cwd();
  await connect({ paths, autostart: process.env.VIGIVELA_NO_AUTOSTART !== '1' });
  // An order this project does not have is refused as `vigivela status` refuses it.
  if (orderId !== undefined) await ask<OrderStatus>(paths, 'order.status', { cwd, orderId });

  const ends = endsTheWait();
  const ended = (orders: OrderList['orders']): OrderList['orders'] =>
    orderId === undefined ? ends(orders) : orders.filter((o) => o.orderId === orderId && (waitsForOwner(o) || o.state === 'closed'));
  let answeredAt = Date.now();
  for (let first = true; ; ) {
    const asked = started ? await ask<OrderStatus>(paths, 'order.status', { cwd, orderId }) : await ask<OrderList>(paths, 'order.list', { cwd });
    if ('answer' in asked) {
      const { answer } = asked;
      answeredAt = Date.now();
      const result = 'orders' in answer ? found(answer, ended(answer.orders)) : settled(answer);
      if (result) {
        process.stdout.write(parsed.values.json ? `${JSON.stringify(result.record, null, 2)}\n` : `${format.plain(result.words)}\n`);
        return EXIT.ok;
      }
      if (orderId === undefined && 'orders' in answer && answer.orders.every((o) => o.state === 'closed')) {
        throw new VigivelaError('nothing_to_wait_for', first ? 'No order of this project is open: there is nothing to wait for.' : 'Every order of this project is closed now, and none needed you: there is nothing left to wait for.');
      }
      first = false;
      await delay(times.lookEveryMs);
      continue;
    }
    for (let away: string | null = asked.away; away !== null; away = await stillAway(paths)) {
      if (Date.now() - answeredAt >= times.goneAfterMs) {
        throw new VigivelaError('service_unavailable', `The service has not answered for ${times.goneAfterMs / 1000} seconds (${away.replace(/\.$/, '')}), so nobody would tell when an order waits. The wait does not start it: any other command does, such as "vigivela list".`);
      }
      await delay(500);
    }
  }
}
