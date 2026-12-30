// Executor child processes. The service starts each one as the leader of its
// own process group and records it on the attempt, so it can stop the whole
// group when the call is cancelled, and stop a group that a crashed service
// left running before the step runs again. A recorded process is identified
// by its PID and the kernel's start time for that PID, so a PID that was
// reused by an unrelated process is never signalled.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

export interface ProcessRecord {
  pid: number;
  // The child leads its own process group, so the group ID equals its PID.
  pgid: number;
  // The start time the kernel reports for the PID; null if it could not be read.
  startToken: string | null;
  // The executable only: arguments can carry request text and stay out of records.
  executable: string;
  startedAt: string;
}

export interface ChildExit {
  code: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
}

export interface StartedChild {
  record: ProcessRecord;
  // The process ended and its output is complete: both output pipes closed.
  exited: Promise<ChildExit>;
  // The process itself ended. Its output pipes can still be open: something
  // it started, and left running, may hold them.
  ended: Promise<{ code: number | null; signal: string | null }>;
  // Present for an interactive JSON-lines child; independent of its stderr.
  channel?: DuplexChannel;
  // Present for a child whose standard input was kept open after `stdin`.
  input?: ChildInput;
  // Stop reading its output.
  release: () => void;
}

// The standard input of a child that goes on reading it. A child that is gone takes nothing more: that is its exit to
// report, not an error here.
export interface ChildInput {
  write(text: string): void;
  close(): void;
}

// Linux: field 22 of /proc/<pid>/stat (clock ticks after boot). Elsewhere: ps.
// Returns null when no such process is running; a zombie has already exited.
export function startToken(pid: number): string | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    if (fields[0] === 'Z') return null;
    return fields[19] ?? null;
  } catch {
    // No /proc entry: the process is gone, or this is not Linux.
  }
  const ps = spawnSync('ps', ['-o', 'stat=,lstart=', '-p', String(pid)], { encoding: 'utf8' });
  const out = ps.status === 0 ? ps.stdout.trim() : '';
  if (out === '' || out.startsWith('Z')) return null;
  return out.slice(out.indexOf(' ') + 1).trim();
}

// Running (not zombie) members of a process group.
export function groupMembers(pgid: number): number[] {
  if (existsSync('/proc/self/stat')) {
    const members: number[] = [];
    for (const entry of readdirSync('/proc')) {
      if (!/^\d+$/.test(entry)) continue;
      try {
        const stat = readFileSync(`/proc/${entry}/stat`, 'utf8');
        const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
        if (fields[0] !== 'Z' && Number(fields[2]) === pgid) members.push(Number(entry));
      } catch {
        // It exited while the list was read.
      }
    }
    return members;
  }
  const ps = spawnSync('ps', ['-A', '-o', 'pid=,pgid=,stat='], { encoding: 'utf8' });
  if (ps.status !== 0) return [];
  return ps.stdout
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((f) => f.length >= 3 && Number(f[1]) === pgid && !(f[2] ?? '').startsWith('Z'))
    .map((f) => Number(f[0]));
}

// Whether the recorded process group is ours and still has a running member.
// While the leader runs, its start time must match the record. The start time
// of a running process can always be read on Linux, so a record without one was
// made after the child had already exited; a process running at that PID now is
// a reuse and is never signalled. Once the leader has exited, the kernel keeps
// its PID out of use for as long as any process remains in its group, so the
// remaining members are the record's, with or without a start time.
export function isRunning(record: ProcessRecord): boolean {
  const leader = startToken(record.pid);
  if (leader !== null) return record.startToken !== null && leader === record.startToken;
  return groupMembers(record.pgid).length > 0;
}

function signalGroup(record: ProcessRecord, signal: NodeJS.Signals): void {
  try {
    process.kill(-record.pgid, signal);
  } catch {
    // The group is already gone.
  }
}

async function goneWithin(record: ProcessRecord, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (!isRunning(record)) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return !isRunning(record);
}

// Stop the process group: SIGTERM, then SIGKILL after graceMs. Returns whether
// the recorded process is gone.
export async function stopGroup(record: ProcessRecord, graceMs = 2_000): Promise<boolean> {
  if (!isRunning(record)) return true;
  signalGroup(record, 'SIGTERM');
  if (await goneWithin(record, graceMs)) return true;
  signalGroup(record, 'SIGKILL');
  return goneWithin(record, 2_000);
}

// The longest line of standard output that is handed to `onLine`: a longer one is dropped whole.
export const MAX_LINE_BYTES = 4 * 1024 * 1024;

// Splits a byte stream on 0x0A. Bytes are split, not decoded chunks, so that a character cut across two chunks stays
// whole. A line that grows past the bound is discarded up to its newline and nothing of it is handed on.
function lineSplitter(handler: (line: string) => void): { push: (chunk: Buffer) => void; end: () => void } {
  let parts: Buffer[] = [];
  let size = 0;
  let dropping = false;
  const emit = (): void => {
    const bytes = Buffer.concat(parts, size);
    parts = [];
    size = 0;
    const text = bytes.toString('utf8');
    handler(text.endsWith('\r') ? text.slice(0, -1) : text);
  };
  return {
    push(chunk) {
      let start = 0;
      for (;;) {
        const newline = chunk.indexOf(0x0a, start);
        const stop = newline === -1 ? chunk.length : newline;
        if (!dropping) {
          if (size + (stop - start) > MAX_LINE_BYTES) {
            dropping = true;
            parts = [];
            size = 0;
          } else if (stop > start) {
            parts.push(chunk.subarray(start, stop));
            size += stop - start;
          }
        }
        if (newline === -1) return;
        if (dropping) dropping = false;
        else emit();
        start = newline + 1;
      }
    },
    end() {
      if (!dropping && size > 0) emit();
      parts = [];
      size = 0;
      dropping = false;
    },
  };
}

// One request/reply stream owned by the service. Each value is a single JSON line.
export interface DuplexChannel {
  send(message: unknown): Promise<void>;
  receive(): Promise<unknown>;
  closeInput(): void;
}

interface DuplexReader {
  channel: DuplexChannel;
  push(chunk: Buffer): void;
  end(): void;
  release(): void;
  failure(): Error | null;
}

function duplexReader(child: ChildProcess, record: ProcessRecord): DuplexReader {
  const messages: { value: unknown; size: number }[] = [];
  let queuedBytes = 0;
  let parts: Buffer[] = [];
  let size = 0;
  let pending: { resolve(value: unknown): void; reject(error: Error): void } | null = null;
  let failure: Error | null = null;
  let eof = false;
  let inputClosed = false;
  let writing = false;

  const fail = (message: string): void => {
    if (failure !== null) return;
    failure = new Error(message);
    messages.length = 0;
    parts = [];
    size = 0;
    queuedBytes = 0;
    pending?.reject(failure);
    pending = null;
    child.stdin?.destroy();
    void stopGroup(record, 0);
  };

  const channel: DuplexChannel = {
    async send(message) {
      if (failure !== null) throw failure;
      if (inputClosed || eof || !child.stdin || child.stdin.destroyed) throw new Error('The agent input is closed.');
      if (writing) throw new Error('An agent request is already being written.');
      let line: string | undefined;
      try { line = JSON.stringify(message); } catch { throw new Error('The agent request is not JSON.'); }
      if (line === undefined || Buffer.byteLength(line) > MAX_LINE_BYTES) throw new Error('The agent request exceeds the JSON frame limit or is invalid.');
      writing = true;
      try {
        await new Promise<void>((resolve, reject) => child.stdin!.write(line + '\n', error => {
          if (error) {
            fail('The agent input pipe failed.');
            reject(failure);
          } else if (failure !== null) reject(failure);
          else resolve();
        }));
      } finally {
        writing = false;
      }
    },
    receive() {
      if (failure !== null) return Promise.reject(failure);
      const next = messages.shift();
      if (next !== undefined) {
        queuedBytes -= next.size;
        return Promise.resolve(next.value);
      }
      if (eof) return Promise.reject(new Error('The agent output is closed.'));
      if (pending !== null) return Promise.reject(new Error('An agent response is already awaited.'));
      return new Promise((resolve, reject) => { pending = { resolve, reject }; });
    },
    closeInput() {
      if (inputClosed) return;
      inputClosed = true;
      child.stdin?.end();
    },
  };
  child.stdin?.on('error', () => fail('The agent input pipe failed.'));
  child.stdout?.on('error', () => fail('The agent output pipe failed.'));
  const decoder = new TextDecoder('utf-8', { fatal: true });
  return {
    channel,
    failure: () => failure,
    push(chunk) {
      if (failure !== null) return;
      for (let start = 0; start < chunk.length;) {
        const newline = chunk.indexOf(0x0a, start);
        const stop = newline === -1 ? chunk.length : newline;
        size += stop - start;
        if (size > MAX_LINE_BYTES) { fail('The agent output frame exceeds the size limit.'); return; }
        if (stop > start) parts.push(chunk.subarray(start, stop));
        if (newline === -1) return;
        let value: unknown;
        try { value = JSON.parse(decoder.decode(Buffer.concat(parts, size))); }
        catch { fail('The agent sent an invalid JSON frame.'); return; }
        if (pending !== null) {
          pending.resolve(value);
          pending = null;
        } else {
          queuedBytes += size;
          if (queuedBytes > MAX_LINE_BYTES || messages.length >= 1024) { fail('The agent output queue exceeds its limit.'); return; }
          messages.push({ value, size });
        }
        parts = [];
        size = 0;
        start = newline + 1;
      }
    },
    end() {
      if (size !== 0) { fail('The agent output ended in an incomplete JSON frame.'); return; }
      eof = true;
      pending?.reject(new Error('The agent output is closed.'));
      pending = null;
    },
    release() {
      fail('The agent channel was closed.');
    },
  };
}

// Start argv[0] with the remaining arguments, without a shell, in a new process
// group. Throws if it cannot be started. With onOutput, every chunk of standard
// output and standard error goes to it as it arrives and nothing is kept here,
// so a process with a lot of output does not grow the service's memory. With
// onLine (not together with onOutput), each line of standard output goes to it
// without its newline and standard output is not kept; standard error is kept,
// unless onError takes it as it arrives.
// `label` names the program in the record when argv starts with something
// that only carries it (the wall). `stdin` is written to the process's
// standard input, which is then closed, or with `keepInput` left open for `input` of the
// child to write on and to close; without `stdin` the process has none.
export function startChild(
  argv: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; onOutput?: (chunk: Buffer) => void; onLine?: (line: string) => void; onError?: (chunk: Buffer) => void; label?: string; stdin?: string; keepInput?: true; duplex?: true },
  now: string,
): StartedChild {
  const [executable, ...args] = argv;
  if (!executable) throw new Error('A process needs a command.');
  if (options.duplex && (options.stdin !== undefined || options.onLine || options.onOutput)) throw new Error('Duplex I/O cannot be combined with one-shot input or output handlers.');
  const child = spawn(executable, args, { cwd: options.cwd, env: options.env, detached: true, stdio: [options.stdin === undefined && !options.duplex ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
  const pid = child.pid;
  if (pid === undefined) {
    child.on('error', () => {});
    throw new Error(`Cannot start ${options.label ?? executable}.`);
  }
  if (options.stdin !== undefined && child.stdin) {
    // A process that ends without reading its input closes the pipe: that is its exit to report, not an error here.
    child.stdin.on('error', () => {});
    if (options.keepInput) child.stdin.write(options.stdin);
    else child.stdin.end(options.stdin);
  }
  const record: ProcessRecord = { pid, pgid: pid, startToken: startToken(pid), executable: options.label ?? executable, startedAt: now };
  let stdout = '';
  let stderr = '';
  const duplex = options.duplex ? duplexReader(child, record) : null;
  const onOutput = options.onOutput;
  const lines = options.onLine && !onOutput ? lineSplitter(options.onLine) : null;
  child.stdout?.on('data', (chunk: Buffer) => (duplex ? duplex.push(chunk) : onOutput ? onOutput(chunk) : lines ? lines.push(chunk) : (stdout += chunk.toString('utf8'))));
  child.stdout?.on('end', () => { lines?.end(); duplex?.end(); });
  let stderrBytes = 0;
  child.stderr?.on('data', (chunk: Buffer) => {
    if (onOutput) { onOutput(chunk); return; }
    if (options.onError) { options.onError(chunk); return; }
    if (duplex) {
      const kept = chunk.subarray(0, Math.max(0, MAX_LINE_BYTES - stderrBytes));
      stderrBytes += kept.length;
      stderr += kept.toString('utf8');
    } else stderr += chunk.toString('utf8');
  });
  const exited = new Promise<ChildExit>((resolve) => {
    child.on('error', (error) => {
      duplex?.release();
      resolve({ code: null, signal: null, stdout, stderr: duplex ? 'The agent process failed.' : `${stderr}${error.message}` });
    });
    child.on('close', (code, signal) => {
      duplex?.end();
      const protocolError = duplex?.failure();
      resolve({ code: protocolError ? null : code, signal, stdout, stderr: protocolError ? protocolError.message : stderr });
    });
  });
  const ended = new Promise<{ code: number | null; signal: string | null }>((resolve) => {
    child.on('error', () => resolve({ code: null, signal: null }));
    child.on('exit', (code, signal) => resolve({ code, signal }));
  });
  const release = (): void => {
    duplex?.release();
    child.stdout?.destroy();
    child.stderr?.destroy();
  };
  const stdin = options.keepInput && options.stdin !== undefined ? child.stdin : null;
  const input: ChildInput | null = stdin && {
    write: (text) => { if (stdin.writable) stdin.write(text); },
    close: () => { stdin.end(); },
  };
  return { record, exited, ended, release, ...(duplex ? { channel: duplex.channel } : {}), ...(input ? { input } : {}) };
}
