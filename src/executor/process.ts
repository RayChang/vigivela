// Executor child processes. The service starts each one as the leader of its
// own process group and records it on the attempt, so it can stop the whole
// group when the call is cancelled, and stop a group that a crashed service
// left running before the step runs again. A recorded process is identified
// by its PID and the kernel's start time for that PID, so a PID that was
// reused by an unrelated process is never signalled.
import { spawn, spawnSync } from 'node:child_process';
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
  // Stop reading its output.
  release: () => void;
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

// Start argv[0] with the remaining arguments, without a shell, in a new process
// group. Throws if it cannot be started. With onOutput, every chunk of standard
// output and standard error goes to it as it arrives and nothing is kept here,
// so a process with a lot of output does not grow the service's memory.
// `label` names the program in the record when argv starts with something
// that only carries it (the wall). `stdin` is written to the process's
// standard input, which is then closed; without it the process has none.
export function startChild(
  argv: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; onOutput?: (chunk: Buffer) => void; label?: string; stdin?: string },
  now: string,
): StartedChild {
  const [executable, ...args] = argv;
  if (!executable) throw new Error('A process needs a command.');
  const child = spawn(executable, args, { cwd: options.cwd, env: options.env, detached: true, stdio: [options.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
  const pid = child.pid;
  if (pid === undefined) {
    child.on('error', () => {});
    throw new Error(`Cannot start ${options.label ?? executable}.`);
  }
  if (options.stdin !== undefined && child.stdin) {
    // A process that ends without reading its input closes the pipe: that is its exit to report, not an error here.
    child.stdin.on('error', () => {});
    child.stdin.end(options.stdin);
  }
  const record: ProcessRecord = { pid, pgid: pid, startToken: startToken(pid), executable: options.label ?? executable, startedAt: now };
  let stdout = '';
  let stderr = '';
  const onOutput = options.onOutput;
  child.stdout?.on('data', (chunk: Buffer) => (onOutput ? onOutput(chunk) : (stdout += chunk.toString('utf8'))));
  child.stderr?.on('data', (chunk: Buffer) => (onOutput ? onOutput(chunk) : (stderr += chunk.toString('utf8'))));
  const exited = new Promise<ChildExit>((resolve) => {
    child.on('error', (error) => resolve({ code: null, signal: null, stdout, stderr: `${stderr}${error.message}` }));
    child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
  const ended = new Promise<{ code: number | null; signal: string | null }>((resolve) => {
    child.on('error', () => resolve({ code: null, signal: null }));
    child.on('exit', (code, signal) => resolve({ code, signal }));
  });
  const release = (): void => {
    child.stdout?.destroy();
    child.stderr?.destroy();
  };
  return { record, exited, ended, release };
}
