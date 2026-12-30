// From commands that were found (find-checks.ts) to checks of the project: which of them its owner has accepted already, and
// the checks file with the ones that passed.
import type { CheckKind, FoundCheck, RegisteredCheck, TriedCheck } from '../core/contracts.ts';
import { ACCEPTED_AT_MOST, CHECKS_FILE_VERSION, DEFAULT_TIMEOUT_SECONDS, MAX_EXPECTED_CHARS, MAX_TIMEOUT_SECONDS, WHOLE_PROJECT } from './checks-file.ts';

const SAID: Readonly<Record<CheckKind, string>> = {
  lint: 'lint check',
  format: 'format check',
  types: 'type check',
  test: 'tests',
  build: 'build',
  all: 'full check',
  e2e: 'end-to-end tests',
};

export function expectedOf(kind: CheckKind, run: readonly string[]): string {
  const passes = `The project's own ${SAID[kind]} ${kind === 'test' || kind === 'e2e' ? 'pass' : 'passes'}`;
  const said = `${passes}: ${run.join(' ')}`;
  return said.length > MAX_EXPECTED_CHARS ? `${said.slice(0, MAX_EXPECTED_CHARS - 1)}…` : said;
}

const sameRun = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((word, i) => word === b[i]);

// A check that was registered to be put right by an order: attached to no order by itself, and described in Vigivela's own
// words. One that its owner wrote with no paths is theirs, and stays as it is.
export const waitsForRepair = (check: RegisteredCheck): boolean => check.appliesTo.length === 0 && (Object.keys(SAID) as CheckKind[]).some((kind) => check.expected === expectedOf(kind, check.run));

// What there is to offer: not what is accepted already, but for a check that waits for its repair, under the name it has.
// No more than the checks file can hold.
export function stillToOffer(found: readonly FoundCheck[], accepted: readonly RegisteredCheck[]): { found: FoundCheck[]; registered: string[] } {
  const registered: string[] = [];
  const offered: FoundCheck[] = [];
  let room = ACCEPTED_AT_MOST - accepted.length;
  for (const command of found) {
    const same = accepted.find((check) => sameRun(check.run, command.run));
    if (same === undefined) {
      if (room > 0) offered.push(command);
      room -= 1;
    } else if (waitsForRepair(same)) offered.push({ ...command, name: same.name, ...(same.outside ? { outside: true as const } : {}) });
    else registered.push(same.name);
  }
  return { found: offered, registered };
}

export const timeoutFor = (seconds: number): number => Math.min(MAX_TIMEOUT_SECONDS, Math.max(DEFAULT_TIMEOUT_SECONDS, Math.ceil(seconds * 5)));

// The checks file with what passed added to it, for the whole project, and with `toRepair` added for no order by itself.
// `text` is the accepted file, or null where there is none; what it says stays as its owner wrote it.
export function withTried(text: string | null, results: readonly TriedCheck[], toRepair: readonly string[] = []): string {
  const file = (text === null ? { schemaVersion: CHECKS_FILE_VERSION, checks: [] } : JSON.parse(text)) as { checks: Record<string, unknown>[] };
  for (const tried of results) {
    if (!tried.passed && !toRepair.includes(tried.name)) continue;
    const timeoutSeconds = timeoutFor(tried.seconds);
    const measured = { appliesTo: tried.passed ? [WHOLE_PROJECT] : [], ...(timeoutSeconds === DEFAULT_TIMEOUT_SECONDS ? {} : { timeoutSeconds }), ...(tried.outside ? { outside: true } : tried.writes ? { writes: true } : {}), ...(tried.settings === undefined ? {} : { dependsOn: tried.settings }) };
    const waiting = file.checks.find((check) => check.name === tried.name);
    if (waiting !== undefined) {
      // What was measured when it failed says nothing of it now.
      delete waiting.timeoutSeconds;
      delete waiting.writes;
      delete waiting.outside;
      Object.assign(waiting, measured);
    } else file.checks.push({ name: tried.name, expected: expectedOf(tried.kind, tried.run), run: tried.run, ...measured });
  }
  return `${JSON.stringify(file, null, 2)}\n`;
}
