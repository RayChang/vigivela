// How setup and login offer Codex CLI in their choice of coding agent. A closed
// release gate is "not available in this version"; any other reason the
// service gives is told as it is, since that is what a person can act on.
import { CODEX_LOGIN_PENDING } from '../executor/codex-login.ts';
import type { LoginShowResult } from '../core/protocol.ts';

export interface CodexChoice {
  usable: boolean;
  // The entry after its number: the first line, then any further lines to indent under it.
  lines: string[];
  // What to say when Codex is chosen though it cannot be used.
  refusal: string | null;
}

export function codexChoice(codex: LoginShowResult | null): CodexChoice {
  if (codex?.ok) return { usable: true, lines: ['Codex CLI'], refusal: null };
  const reason = codex?.reason ?? null;
  if (reason === null || reason === CODEX_LOGIN_PENDING) {
    return { usable: false, lines: ['Codex CLI     not available in this version of Vigivela'], refusal: 'Codex CLI is not available in this version of Vigivela.' };
  }
  return { usable: false, lines: ['Codex CLI     cannot be used now', reason], refusal: `Codex CLI cannot be used now: ${reason}` };
}
