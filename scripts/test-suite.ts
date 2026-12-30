// The whole test suite as one command: `bun run test` (the files side by side, then the time budget) and
// `bun run test:serial` (one file after another, no budget: serial times are not the budget's).
//
// Only one whole suite runs on a machine at a time: the times mean nothing if two runs share it, and some drills would
// disturb their twins. A lock file in dist/ holds the process of the run; a second run refuses to start beside it.
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { cpus, loadavg, platform } from 'node:os';
import { join, resolve } from 'node:path';
import { startToken } from '../src/executor/process.ts';
import { type BudgetFile, machineKey, runCheck, timings } from './test-budget.ts';

const ROOT = resolve(import.meta.dir, '..');
const LOCK = 'test-run.lock';

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Take the lock in `dir` (created if missing), or throw naming the run that holds it. */
export function takeLock(dir: string): void {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, LOCK);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, 'wx');
      try {
        writeSync(fd, `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })}\n`);
      } finally {
        closeSync(fd);
      }
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    let held: unknown;
    try {
      held = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      throw new Error(`the lock ${path} is unreadable; if no suite is running, delete it`);
    }
    const pid = typeof held === 'object' && held !== null ? (held as { pid?: unknown }).pid : undefined;
    if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) {
      throw new Error(`the lock ${path} has no valid process number; if no suite is running, delete it`);
    }
    if (alive(pid)) {
      throw new Error(`another whole suite is running here (process ${pid}, lock ${path}): one whole suite at a time on a machine`);
    }
    rmSync(path, { force: true });
  }
  throw new Error(`could not take the lock ${path}`);
}

/** Remove the lock in `dir` if this process holds it. */
export function releaseLock(dir: string): void {
  const path = join(dir, LOCK);
  try {
    const held = JSON.parse(readFileSync(path, 'utf8')) as { pid?: unknown };
    if (held.pid === process.pid) rmSync(path, { force: true });
  } catch {
    // no lock, or not ours: nothing to remove
  }
}

// Without the times of the files, Bun gives each worker a run of neighbours by name: the two longest files stood in one
// such run, and the other workers waited for it at the end (162 s in place of 125 s on the Mac, 2026-12-28). An older
// Bun does not know the option, and a machine that was never measured has no times: there the files go by name.
function slowFirst(dist: string, machine: string): string[] {
  const measured = (JSON.parse(readFileSync(join(ROOT, 'test', 'budget.json'), 'utf8')) as BudgetFile).machines[machine];
  if (!measured || !Bun.spawnSync([process.execPath, 'test', '--help']).stdout.toString().includes('--timings')) return [];
  const path = join(dist, 'test-timings.json');
  writeFileSync(path, JSON.stringify(timings(measured)));
  return [`--timings=${path}`];
}

export interface Leftover { pid: number; startToken: string; command: string }

/**
 * Processes that a test started and nobody ends any more: the directory of the test they run in is gone. In two weeks 1,202 of them had gathered on a Linux machine. They used no processor time, but the service looks
 * at every process when it stops one, and a file of drills took 29.4 s in place of 25.1 s (2026-12-30). Linux only.
 */
export function leftBehind(): Leftover[] {
  if (!existsSync('/proc/self/stat')) return [];
  return readdirSync('/proc').flatMap((entry) => {
    if (!/^\d+$/.test(entry)) return [];
    try {
      if (!/\/vgv-[^/]+(\/.*)? \(deleted\)$/.test(readlinkSync(`/proc/${entry}/cwd`))) return [];
      const started = startToken(Number(entry));
      if (started === null) return [];
      return [{ pid: Number(entry), startToken: started, command: readFileSync(`/proc/${entry}/cmdline`, 'utf8').split('\0').join(' ').trim().slice(0, 160) }];
    } catch {
      return []; // It ended meanwhile, or is another user's.
    }
  });
}

// Those that this run left. What is on its way out gets a moment.
async function leftByThisRun(before: readonly Leftover[]): Promise<Leftover[]> {
  const known = new Set(before.map((one) => `${one.pid} ${one.startToken}`));
  const now = (): Leftover[] => leftBehind().filter((one) => !known.has(`${one.pid} ${one.startToken}`));
  for (let i = 0; i < 20 && now().length > 0; i++) await Bun.sleep(100);
  return now();
}

async function step(title: string, command: string[]): Promise<number> {
  console.log(`\n== ${title}: ${command.join(' ')}`);
  const child = Bun.spawn(command, { cwd: ROOT, stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' });
  return await child.exited;
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const serial = args.includes('--serial');
  const unknown = args.filter((arg) => arg !== '--serial');
  if (unknown.length > 0) {
    console.error(`unknown argument "${unknown[0]}"\nusage: bun run scripts/test-suite.ts [--serial]`);
    return 2;
  }
  const dist = join(ROOT, 'dist');
  try {
    takeLock(dist);
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }
  const release = () => releaseLock(dist);
  const stop = (code: number) => () => {
    release();
    process.exit(code);
  };
  process.on('SIGINT', stop(130));
  process.on('SIGTERM', stop(143));
  try {
    const load = Math.round((loadavg()[0] ?? 0) * 100) / 100;
    console.log(`one-minute load at the start: ${load}`);
    let code = await step('build', ['bun', 'run', 'build']);
    if (code !== 0) return code;
    mkdirSync(dist, { recursive: true });
    const report = join('dist', 'test-report.xml');
    const machine = machineKey(platform(), cpus().length);
    const before = leftBehind();
    if (before.length > 0) console.log(`${before.length} processes of earlier test runs are still here (${before[0]?.command}); they make every run slower`);
    code = await step('tests', ['bun', 'test', '--timeout', '30000', ...(serial ? [] : ['--parallel', ...slowFirst(dist, machine)]), '--reporter=junit', `--reporter-outfile=${report}`, 'test/']);
    const left = await leftByThisRun(before);
    if (left.length > 0) console.log(`\nRED: the tests left ${left.length} processes running, which make every later run slower. End them, and have the test that started them do it:\n${left.map((one) => `  ${one.pid} ${one.command}`).join('\n')}`);
    if (code !== 0 || left.length > 0) return code || 1;
    code = await step('checkpointer conformance', ['bun', 'run', 'scripts/checkpointer-conformance.ts']);
    if (code !== 0) return code;
    if (serial) return 0;
    console.log('\n== time budget');
    return runCheck({
      junit: join(ROOT, report),
      budget: join(ROOT, 'test', 'budget.json'),
      machine,
      lastRun: join(dist, 'test-last-run.json'),
      rerun: true,
      load,
    });
  } catch (error) {
    console.error((error as Error).message);
    return 2;
  } finally {
    release();
  }
}

if (import.meta.main) process.exit(await main());
