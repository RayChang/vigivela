// What a drill needs to run the service behind each wall engine.
import { execFileSync, spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import { findProgram, SYSTEM_DIRS, within } from '../../src/engine/wall.ts';

export const ENGINES = ['bwrap', 'srt'] as const;
export type Engine = (typeof ENGINES)[number];
export const ENGINE_NAME: Record<Engine, string> = { bwrap: 'bubblewrap', srt: 'sandbox runtime' };

export const MAC = process.platform === 'darwin';

// Whether an engine can run on this system at all. bubblewrap is a program
// of Linux: on a Mac its drills are skipped by this condition, and the task
// file of the Mac round lists them.
export const engineMissing = (engine: Engine): boolean => MAC && engine === 'bwrap';

// Where the sandbox runtime's bridge program (socat) is installed, when that
// is outside the system directories: a package manager's own prefix. The
// bridge runs inside the wall, so the owner of such a machine lists the
// prefix in VIGIVELA_WALL_READ. A drill does the same. A Mac needs no bridge.
export function bridgePrefix(path: string | undefined = process.env.PATH): string[] {
  if (MAC) return [];
  const socat = findProgram('socat', path);
  if (socat === null) return [];
  const real = realpathSync(socat);
  if (SYSTEM_DIRS.some((dir) => within(real, dir))) return [];
  const cellar = real.indexOf('/Cellar/');
  return [cellar > 0 ? real.slice(0, cellar) : dirname(dirname(real))];
}

// The service's variables for a wall engine, named. `read` lists more paths
// to show. The list is always set: it takes the place of the harness's own.
export function wallEnv(engine: Engine, read: readonly string[] = []): Record<string, string> {
  return { VIGIVELA_WALL: engine, VIGIVELA_WALL_READ: (engine === 'srt' ? [...read, ...bridgePrefix()] : read).join(':') };
}

// --- The Mac: what a drill's scripts and witnesses use in place of Linux's ---

// A program that leaves its process group and its session, then runs the
// rest of the line: `setsid` on Linux; on a Mac, which has no such program,
// the system's perl does it.
export const SETSID = MAC ? `perl -e 'use POSIX; POSIX::setsid() or die; exec @ARGV or die'` : 'setsid';

// A line of a probe script that prints how many processes of the machine the
// process can list. On Linux the entries of /proc; on a Mac the kernel's
// process table (sysctl kern.proc.all, asked through perl), or 0 when the
// wall refuses the question.
export const COUNT_PROCESSES = MAC
  ? `$(perl -e 'my $m = pack("i4", 1, 14, 0, 0); my $l = pack("Q", 0); print syscall(202, $m, 3, 0, $l, 0, 0) == 0 ? int(unpack("Q", $l) / 648) : 0')`
  : `$(ls /proc | grep -c '^[0-9]')`;

// Processes of the host, as the host's process table shows them: the PID,
// the arguments joined by spaces, and (where asked) the environment after
// them. Zombies, which have ended, are left out.
export function macProcesses(withEnvironment = false): { pid: number; line: string }[] {
  const ps = spawnSync('/bin/ps', ['-axww', ...(withEnvironment ? ['-E'] : []), '-o', 'pid=,stat=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (ps.status !== 0) throw new Error(`ps failed: ${ps.stderr}`);
  const out: { pid: number; line: string }[] = [];
  for (const raw of ps.stdout.split('\n')) {
    const match = /^\s*(\d+)\s+(\S+)\s+(.*)$/.exec(raw);
    if (!match || (match[2] ?? '').startsWith('Z')) continue;
    out.push({ pid: Number(match[1]), line: match[3] ?? '' });
  }
  return out;
}

// Host processes that sleep with `value` as their argument (`sleep <value>`),
// as the drills' markers do. The host's process table gives a command line
// joined by spaces, not its arguments, so a shell whose script text ends in
// the marker would match a looser test; this one matches the whole line.
export function macProcessesWith(value: string): number[] {
  return macProcesses()
    .filter((p) => {
      const words = p.line.trim().split(/\s+/);
      return words.length === 2 && (words[0] === 'sleep' || words[0] === '/bin/sleep') && words[1] === value;
    })
    .map((p) => p.pid);
}

// On a Mac /usr/bin/git only starts the one of Apple's developer tools, which lie where the wall shows nothing by
// itself: a check that calls git needs that directory named by the machine's owner.
export const DEVELOPER_TOOLS: Record<string, string> = process.platform === 'darwin' ? { VIGIVELA_WALL_READ: execFileSync('xcode-select', ['-p'], { encoding: 'utf8' }).trim() } : {};
