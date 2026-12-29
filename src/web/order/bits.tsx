// Small parts of the order's page that count time, and so draw themselves anew, and no more than that.
import type { ReactNode } from 'react';
import { useNow } from '../parts.tsx';
import { since, type Language } from '../words.ts';
import { durationSaid } from '../words/standing.ts';

// The time somebody was at work, with what is under way since `from`.
export function Lasting({ ms = 0, from, language }: { ms?: number; from: string | null; language: Language }): ReactNode {
  return from === null ? durationSaid(ms, language) : <Counting ms={ms} from={from} language={language} />;
}

function Counting({ ms, from, language }: { ms: number; from: string; language: Language }): ReactNode {
  const now = useNow();
  return durationSaid(ms + Math.max(0, now - Date.parse(from)), language);
}

export function Ago({ at, language }: { at: string; language: Language }): ReactNode {
  const now = useNow(60_000);
  return since(at, language, now);
}
