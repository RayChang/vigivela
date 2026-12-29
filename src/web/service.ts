// What the page asks of the service, and with which key (src/service/dashboard.ts).
import { useEffect, useRef, useState } from 'react';
import type { PageMethod } from '../core/protocol.ts';

const KEPT = 'vigivela-key';
// This browser has no key, or one of a service that is gone.
class NotLetIn extends Error {}
// Nothing answers at the address of the page.
class Lost extends Error {}

const post = (path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> =>
  fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

// Trade the ticket of the address for the key, and take it out of the address bar. False for one that is used or over.
export async function enter(): Promise<boolean> {
  const ticket = new URLSearchParams(location.hash.slice(1)).get('ticket');
  if (ticket === null) return true;
  history.replaceState(null, '', location.pathname);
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
  const answer = (await response.json()) as { ok: true; result: T } | { ok: false; error: { message: string } };
  if (!answer.ok) throw new Error(answer.error.message);
  return answer.result;
}

export interface Asked<T> {
  data: T | null;
  // `out`: this browser is not let in. `lost`: the service does not answer. Else what the service said went wrong.
  // The data of before stays.
  trouble: 'out' | 'lost' | { said: string } | null;
  busy: boolean;
  again: () => void;
}

// Ask, and again every so often while the page is looked at. A page nobody sees asks nothing.
export function useAsked<T>(method: PageMethod, params: unknown, everyMs: number): Asked<T> {
  const [data, setData] = useState<T | null>(null);
  const [trouble, setTrouble] = useState<Asked<T>['trouble']>(null);
  const [busy, setBusy] = useState(false);
  const [turn, setTurn] = useState(0);
  const text = useRef('');
  const sent = JSON.stringify(params);
  useEffect(() => {
    let over = false;
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async (): Promise<void> => {
      clearTimeout(timer);
      if (document.hidden) return;
      const wait = last + everyMs - Date.now();
      if (wait > 0) {
        timer = setTimeout(look, wait);
        return;
      }
      last = Date.now();
      setBusy(true);
      try {
        const found = await ask<T>(method, JSON.parse(sent));
        if (over) return;
        // The same answer draws nothing anew.
        const now = JSON.stringify(found);
        if (now !== text.current) {
          text.current = now;
          setData(found);
        }
        setTrouble(null);
      } catch (error) {
        if (over) return;
        setTrouble(error instanceof NotLetIn ? 'out' : error instanceof Lost ? 'lost' : { said: (error as Error).message });
      }
      setBusy(false);
      timer = setTimeout(look, everyMs);
    };
    document.addEventListener('visibilitychange', look);
    void look();
    return () => {
      over = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [method, sent, everyMs, turn]);
  return { data, trouble, busy, again: () => setTurn((n) => n + 1) };
}
