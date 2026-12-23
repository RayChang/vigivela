// Running a check command. The service starts it without a shell, as the
// leader of its own process group, in the project root, with an environment
// that holds no credentials, and behind the wall (wall.ts), where the project
// is read-only. It stops the whole group at the check's time
// limit or when the run is stopped, and returns only once the group is gone.
// The exit status is the result; the output is hashed as it arrives and only
// its last characters are kept.
//
// A run ends when the command itself ends, not when its output closes: what it
// left running in its group is stopped then. Behind the wall a process that
// left the group ends with the wall. Without the wall (turned off by the
// owner) such a process is out of reach; if it holds the output open, the
// service stops reading after a short wait and says so.
import { createHash } from 'node:crypto';
import { startChild, stopGroup, type ProcessRecord } from '../executor/process.ts';

export const OUTPUT_TAIL_CHARS = 2000;

// How long to wait for the output to close once the command and its group are gone.
export const OUTPUT_CLOSE_MS = 2000;

// What a check command inherits from the service's environment: enough to find
// programs and its own cache directories. Everything else is left out, so a key
// or token in the service's environment never reaches a check or its output.
const INHERITED = new Set(['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LANGUAGE', 'TZ', 'TMPDIR']);

export function checkEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && (INHERITED.has(name) || name.startsWith('LC_'))) out[name] = value;
  }
  return out;
}

export type CommandResult =
  // The program could not be started at all.
  | { kind: 'not_started'; reason: string }
  | {
      kind: 'ended';
      exitCode: number | null;
      signal: string | null;
      // The service stopped it at the time limit.
      timedOut: boolean;
      // The service stopped it because the run was stopped (cancellation, shutdown).
      stopped: boolean;
      durationMs: number;
      outputBytes: number;
      outputDigest: string;
      outputTail: string;
      // The command printed more than `outputTail` holds.
      outputCut: boolean;
      // False when a process of the group could not be stopped.
      groupGone: boolean;
      // True when the output was still open after the command and its group
      // were gone: a process that left the group holds it. It was not stopped.
      outputOpen: boolean;
    };

export interface CommandOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  // The command's own program, when argv starts with the wall that carries it.
  label?: string;
  timeoutMs: number;
  // How much of the end of the output is given back, in characters; OUTPUT_TAIL_CHARS when left out.
  tailChars?: number;
  signal: AbortSignal;
  startedAt: string;
  // Called as soon as the process exists, before anything is awaited, so the
  // caller can record it while it can still be found after a crash.
  onStart: (record: ProcessRecord) => void;
}

export async function runCommand(argv: readonly string[], options: CommandOptions): Promise<CommandResult> {
  const hash = createHash('sha256');
  let outputBytes = 0;
  // The last chunks, enough bytes for the tail whatever the encoding.
  let tail: Buffer[] = [];
  let tailBytes = 0;
  const tailChars = options.tailChars ?? OUTPUT_TAIL_CHARS;
  const keep = tailChars * 4;
  const onOutput = (chunk: Buffer): void => {
    hash.update(chunk);
    outputBytes += chunk.length;
    tail.push(chunk);
    tailBytes += chunk.length;
    while (tail.length > 1 && tailBytes - (tail[0]?.length ?? 0) >= keep) tailBytes -= tail.shift()?.length ?? 0;
  };
  const began = Date.now();
  let child;
  try {
    child = startChild(argv, { cwd: options.cwd, env: options.env, onOutput, label: options.label }, options.startedAt);
  } catch (error) {
    return { kind: 'not_started', reason: (error as Error).message };
  }
  try {
    options.onStart(child.record);
  } catch (error) {
    // An unrecorded process could not be found after a restart: stop it now.
    await stopGroup(child.record, 0);
    throw error;
  }
  const record = child.record;
  let timedOut = false;
  let stopped = false;
  const stopping: Promise<boolean>[] = [];
  const timer = setTimeout(() => {
    timedOut = true;
    stopping.push(stopGroup(record));
  }, options.timeoutMs);
  const onAbort = (): void => {
    stopped = true;
    stopping.push(stopGroup(record));
  };
  if (options.signal.aborted) onAbort();
  else options.signal.addEventListener('abort', onAbort, { once: true });
  const exit = await child.ended;
  const durationMs = Date.now() - began;
  clearTimeout(timer);
  options.signal.removeEventListener('abort', onAbort);
  await Promise.all(stopping);
  // Nothing the command started may outlive it: not a process it left behind
  // in its group either.
  const groupGone = await stopGroup(record);
  // With the group gone the output closes at once, unless a process that left
  // the group holds it. The run does not wait for that process.
  let waiting: ReturnType<typeof setTimeout> | undefined;
  const closed = await Promise.race([
    child.exited.then(() => true),
    new Promise<boolean>((resolve) => {
      waiting = setTimeout(() => resolve(false), OUTPUT_CLOSE_MS);
    }),
  ]);
  clearTimeout(waiting);
  if (!closed) child.release();
  // Where chunks were dropped, the first kept one may start inside a character: at most three bytes of it.
  const dropped = tailBytes < outputBytes;
  const decoded = Buffer.concat(tail).toString('utf8');
  const text = dropped ? decoded.replace(/^�{1,3}/, '') : decoded;
  tail = [];
  return {
    kind: 'ended',
    exitCode: exit.code,
    signal: exit.signal,
    // Stopping for a cancellation wins: such a run is not a result.
    timedOut: timedOut && !stopped,
    stopped,
    durationMs,
    outputBytes,
    outputDigest: `sha256:${hash.digest('hex')}`,
    outputTail: text.length > tailChars ? text.slice(-tailChars) : text,
    outputCut: dropped || text.length > tailChars,
    groupGone,
    outputOpen: !closed,
  };
}
