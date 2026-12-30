// What the service needs to run an accepted check outside the wall (`"outside": true` in the checks file): an end-to-end
// test wants a database, a browser or the network, which the wall keeps away. The owner said yes to the command, and what
// it runs was written by an agent and read by nobody, so everything about the run is as narrow as it can be made without
// the wall: only the accepted command, in a copy of the order's files, one at a time, and ended with all it started.
//
// Its environment is the one of the owner's login shell. The service's own is that of whoever started it, which may be
// another program with other tools on its PATH.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { basename, isAbsolute } from 'node:path';
import { startToken, stopGroup, type ProcessRecord } from '../executor/process.ts';

// How long the files of a login shell may take. Some ask the network for something.
const SHELL_MS = 20_000;
const MAX_ENVIRONMENT_BYTES = 4 * 1024 * 1024;
const PLAIN_PATH = '/usr/local/bin:/usr/bin:/bin:/usr/local/sbin:/usr/sbin:/sbin';
// What a session of the owner has before the shell begins. No PATH: that is what the shell is asked for.
const OF_THE_SESSION = ['HOME', 'USER', 'LOGNAME', 'LANG', 'LANGUAGE', 'TZ', 'TMPDIR', 'XDG_RUNTIME_DIR'];
// What only speaks of the shell that was asked.
const OF_THE_SHELL = ['_', 'SHLVL', 'PWD', 'OLDPWD'];

// The owner's login shell: what the session names, else what the system has on record.
export function loginShell(env: NodeJS.ProcessEnv): string {
  const recorded = (): string | undefined => {
    const { username } = userInfo();
    if (process.platform === 'darwin') return /^UserShell: (.+)$/m.exec(spawnSync('/usr/bin/dscl', ['.', '-read', `/Users/${username}`, 'UserShell'], { encoding: 'utf8' }).stdout)?.[1];
    try {
      return readFileSync('/etc/passwd', 'utf8').split('\n').find((line) => line.startsWith(`${username}:`))?.split(':')[6];
    } catch {
      return undefined;
    }
  };
  const usable = (shell: string | undefined): shell is string => shell !== undefined && isAbsolute(shell) && existsSync(shell);
  if (usable(env.SHELL)) return env.SHELL;
  const shell = recorded();
  return usable(shell) ? shell : '/bin/sh';
}

export interface ShellAsk {
  shell: string;
  // The service's: what belongs to the owner's session is taken from it, and nothing else.
  env: NodeJS.ProcessEnv;
  timeoutMs?: number;
  signal?: AbortSignal;
}

// What a new terminal of the owner's would have. The shell reads its own files, which may print, start something or hang;
// so the answer stands between two marks, and the shell and its group are stopped once it is there. Throws where it is not.
export async function loginEnvironment({ shell, env, timeoutMs = SHELL_MS, signal }: ShellAsk): Promise<NodeJS.ProcessEnv> {
  const mark = randomUUID();
  const given: NodeJS.ProcessEnv = { PATH: PLAIN_PATH, SHELL: shell, TERM: 'dumb' };
  for (const name of Object.keys(env)) if (env[name] !== undefined && (OF_THE_SESSION.includes(name) || name.startsWith('LC_'))) given[name] = env[name];
  const command = `printf '\\0%s\\0' '${mark}'; /usr/bin/env -0; printf '%s\\0' '${mark}'`;
  // The C shells take `-l` only by itself, and read what matters without it.
  const how = /^t?csh$/.test(basename(shell)) ? ['-i', '-c'] : ['-l', '-i', '-c'];
  const failed = (what: string): Error => new Error(`your login shell (${shell}) ${what}, so the command would have run without what your terminal has.`);
  const child = spawn(shell, [...how, command], { cwd: given.HOME ?? '/', env: given, detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const pid = child.pid;
  if (pid === undefined) {
    child.on('error', () => {});
    throw failed('could not be started');
  }
  const record: ProcessRecord = { pid, pgid: pid, startToken: startToken(pid), executable: shell, startedAt: new Date().toISOString() };
  let said = Buffer.alloc(0);
  const [start, end] = [Buffer.from(`\0${mark}\0`), Buffer.from(`\0${mark}\0`)];
  const between = (): string | null => {
    const from = said.indexOf(start);
    const to = from === -1 ? -1 : said.indexOf(end, from + start.length - 1);
    return to === -1 ? null : said.subarray(from + start.length, to).toString('utf8');
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort = (): void => {};
  try {
    const answer = await new Promise<string>((resolve, reject) => {
      timer = setTimeout(() => reject(failed(`did not answer within ${timeoutMs / 1000} s`)), timeoutMs);
      onAbort = () => reject(new Error('It was stopped.'));
      if (signal?.aborted) onAbort();
      signal?.addEventListener('abort', onAbort, { once: true });
      child.stdout?.on('data', (chunk: Buffer) => {
        said = Buffer.concat([said, chunk]);
        const answered = between();
        if (answered !== null) resolve(answered);
        else if (said.length > MAX_ENVIRONMENT_BYTES) reject(failed('printed without end and did not tell its environment'));
      });
      child.on('error', () => reject(failed('could not be started')));
      child.on('close', (code, by) => reject(failed(`ended with ${code ?? by ?? 'a signal'} and did not tell its environment`)));
    });
    const told: NodeJS.ProcessEnv = {};
    for (const entry of answer.split('\0')) {
      const at = entry.indexOf('=');
      if (at > 0 && !OF_THE_SHELL.includes(entry.slice(0, at))) told[entry.slice(0, at)] = entry.slice(at + 1);
    }
    return told;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    child.stdout?.destroy();
    await stopGroup(record, 200);
  }
}

// By this variable a process of a run is known, wherever it went: it is handed on to all that a process starts.
export const RUN_MARK = 'VIGIVELA_RUN';

// `CI`: a test tool then starts a server of its own and does not take one that listens already, which would be the owner's
// own and not the work under review; and it asks nothing.
export const outsideEnvironment = (login: NodeJS.ProcessEnv, runId: string): NodeJS.ProcessEnv => ({ ...login, CI: '1', [RUN_MARK]: runId });

// The processes of the owner that carry the mark. On a Mac the system's own programs do not show their environment.
function marked(mark: string): { pid: number; token: string }[] {
  const found: number[] = [];
  if (existsSync('/proc/self/environ')) {
    for (const entry of readdirSync('/proc')) {
      if (!/^\d+$/.test(entry)) continue;
      try {
        if (`\0${readFileSync(`/proc/${entry}/environ`, 'latin1')}`.includes(`\0${RUN_MARK}=${mark}\0`)) found.push(Number(entry));
      } catch {
        // Gone, or another user's.
      }
    }
  } else {
    const ps = spawnSync('ps', ['-A', '-E', '-ww', '-o', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const carries = new RegExp(`\\s${RUN_MARK}=${mark}(?:\\s|$)`);
    for (const line of (ps.stdout ?? '').split('\n')) if (carries.test(line)) found.push(Number(line.trim().split(/\s+/)[0]));
  }
  return found.flatMap((pid) => {
    const token = pid > 1 && pid !== process.pid ? startToken(pid) : null;
    return token === null ? [] : [{ pid, token }];
  });
}

// End every process that carries the mark, each by its own number and never a group: SIGTERM, then SIGKILL after graceMs.
// Whether none is left.
export async function stopMarked(mark: string, graceMs = 2_000): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]+$/.test(mark)) throw new Error('A run is known by a mark of letters and digits.');
  for (const [signal, waitMs] of [['SIGTERM', graceMs], ['SIGKILL', 2_000]] as const) {
    let left = marked(mark);
    if (left.length === 0) return true;
    for (const { pid } of left) {
      try {
        process.kill(pid, signal);
      } catch {
        // Gone meanwhile.
      }
    }
    const deadline = Date.now() + waitMs;
    while (left.length > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      left = left.filter(({ pid, token }) => startToken(pid) === token);
    }
  }
  return marked(mark).length === 0;
}
