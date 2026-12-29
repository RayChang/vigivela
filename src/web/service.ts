// What the page asks of the service, and with which key (src/service/dashboard.ts).
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ErrorCode } from '../core/errors.ts';
import type { Changes } from '../core/page-views.ts';
import type { PageAct, PageMethod } from '../core/protocol.ts';

const KEPT = 'vigivela-key';
// This browser has no key, or one of a service that is gone.
class NotLetIn extends Error {
  override message = 'This browser is not let in any more.';
}
// Nothing answers at the address of the page.
export class Lost extends Error {
  override message = 'The service does not answer.';
}
// The service said no, or failed. `code` is its own name for why.
export class Refused extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const post = (path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> =>
  fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

// Trade the ticket of the address for the key, and take it out of the address bar. False for one that is used or over.
export async function enter(): Promise<boolean> {
  const ticket = new URLSearchParams(location.hash.slice(1)).get('ticket');
  if (ticket === null) return true;
  history.replaceState(null, '', location.pathname + location.search);
  const answer = await post('/api/enter', { ticket });
  if (!answer.ok) return false;
  localStorage.setItem(KEPT, ((await answer.json()) as { result: { key: string } }).result.key);
  return true;
}

export async function ask<T>(method: PageMethod, params: unknown): Promise<T> {
  const key = localStorage.getItem(KEPT);
  if (key === null) throw new NotLetIn();
  const response = await post(`/api/ask/${method}`, params, { [KEPT]: key }).catch(() => {
    throw new Lost();
  });
  if (response.status === 401) throw new NotLetIn();
  if (!response.headers.get('content-type')?.startsWith('application/json')) throw new Error(`HTTP ${response.status}`);
  const answer = (await response.json()) as { ok: true; result: T } | { ok: false; error: { code: string; message: string } };
  if (!answer.ok) throw new Refused(answer.error.code, answer.error.message);
  return answer.result;
}

// What was asked for is not there, or not any more.
const GONE: ReadonlySet<string> = new Set<ErrorCode>(['project_not_registered', 'order_not_found']);
const troubleOf = (error: unknown): Asked<never>['trouble'] => (error instanceof NotLetIn ? 'out' : error instanceof Lost ? 'lost' : { said: (error as Error).message, gone: error instanceof Refused && GONE.has(error.code) });

// One loop for the whole page asks whether anything the service keeps has changed, and only then is what is shown asked
// for again. It rests while nobody sees the page.
const LOOK_EVERY_MS = 2_000;
const followers = new Set<() => void>();
let mark: string | null = null;
// The last word of the service on the page itself; null before the first.
export type Standing = Pick<Changes, 'mayAct' | 'language'>;
let standing: Standing | null = null;
const readers = new Set<() => void>();
export const useStanding = (): Standing | null =>
  useSyncExternalStore(
    (changed) => {
      readers.add(changed);
      return () => readers.delete(changed);
    },
    () => standing,
  );
let looking: ReturnType<typeof setTimeout> | null = null;
async function look(): Promise<void> {
  looking = null;
  if (document.hidden || followers.size === 0) return;
  const found = await ask<Changes>('changes.since', {}).then(
    ({ mark: now, mayAct, language }) => {
      if (standing?.mayAct !== mayAct || standing.language !== language) {
        standing = { mayAct, language };
        for (const changed of [...readers]) changed();
      }
      return now;
    },
    (error) => `trouble:${JSON.stringify(troubleOf(error))}`,
  );
  const before = mark;
  mark = found;
  if (before !== null && before !== found) for (const again of [...followers]) again();
  looking ??= setTimeout(look, LOOK_EVERY_MS);
}
const lookSoon = (): void => {
  if (looking === null) looking = setTimeout(look, 0);
};
document.addEventListener('visibilitychange', lookSoon);
function follow(again: () => void): () => void {
  followers.add(again);
  lookSoon();
  return () => followers.delete(again);
}

// Have the service do something the owner decided. What the page shows is asked for again at once, also after a refusal:
// it may show what was so before. The ID makes a request that was sent twice count once.
export async function act<T>(method: PageAct, params: Record<string, unknown>): Promise<T> {
  try {
    return await ask<T>(method, method === 'machine.change' || method === 'config.executor' ? params : { requestId: crypto.randomUUID(), ...params });
  } finally {
    for (const again of [...followers]) again();
  }
}

export interface Asked<T> {
  data: T | null;
  // `out`: this browser is not let in. `lost`: the service does not answer. Else what the service said went wrong.
  // The data of before stays.
  trouble: 'out' | 'lost' | { said: string; gone: boolean } | null;
  busy: boolean;
  again: () => void;
}

// Ask; ask again when anything has changed (`follows`), and every so often for what the service cannot see change, such as
// a folder that is gone. Another method or other parameters begin with nothing. A page nobody sees asks nothing.
export function useAsked<T>(method: PageMethod, params: unknown, everyMs: number, follows = true): Asked<T> {
  const sent = JSON.stringify(params);
  const name = `${method} ${sent}`;
  const [found, setFound] = useState<{ name: string; data: T } | null>(null);
  const [wrong, setWrong] = useState<{ name: string; trouble: Asked<T>['trouble'] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [turn, setTurn] = useState(0);
  const text = useRef('');
  useEffect(() => {
    let over = false;
    let last = 0;
    let asking = false;
    let once = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async (): Promise<void> => {
      clearTimeout(timer);
      if (document.hidden) return;
      const wait = last + everyMs - Date.now();
      if (wait > 0) {
        timer = setTimeout(read, wait);
        return;
      }
      last = Date.now();
      asking = true;
      setBusy(true);
      try {
        const data = await ask<T>(method, JSON.parse(sent));
        if (over) return;
        // The same answer draws nothing anew.
        const now = name + JSON.stringify(data);
        if (now !== text.current) {
          text.current = now;
          setFound({ name, data });
        }
        setWrong(null);
      } catch (error) {
        if (over) return;
        setWrong({ name, trouble: troubleOf(error) });
      }
      asking = false;
      setBusy(false);
      timer = setTimeout(read, once ? 0 : everyMs);
      if (once) last = 0;
      once = false;
    };
    // What changed while an answer was on its way may not be in it.
    const again = (): void => {
      if (asking) once = true;
      else {
        last = 0;
        void read();
      }
    };
    document.addEventListener('visibilitychange', read);
    void read();
    const leave = follows ? follow(again) : () => {};
    return () => {
      over = true;
      clearTimeout(timer);
      leave();
      document.removeEventListener('visibilitychange', read);
    };
  }, [method, sent, name, everyMs, follows, turn]);
  return { data: found?.name === name ? found.data : null, trouble: wrong?.name === name ? wrong.trouble : null, busy, again: () => setTurn((n) => n + 1) };
}
