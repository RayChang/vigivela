// `vigivela open`: the page of a result, started here with the command the owner confirmed. It runs as their own
// programs do, outside the wall, and ends with Ctrl+C: it gets a process group of its own, so that what it started ends with it.
// A program that leaves the group (setsid) is out of reach and goes on. What the page writes is shown as it comes, colours and
// all: it is a program the owner starts, and could write to their terminal by itself.
import { spawn } from 'node:child_process';

// How long a page may take to end by itself once it is told to.
const GRACE_MS = 5_000;
const KEPT = 2_000;

const COLORS = /\u001b\[[0-9;?]*[A-Za-z]/g;
// Said by the server of the page itself. Something must follow it: what comes in pieces may be cut in the middle of its port.
const ADDRESS = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d+)?(?:\/[^\s"'<>)\]]*)?(?=[\s"'<>),.;])/;

// The address of a page in what its server wrote, as a browser on this machine takes it; null where none is in it.
export function addressIn(text: string): string | null {
  const found = ADDRESS.exec(text.replace(COLORS, ''))?.[0];
  return found ? found.replace(/[.,;]+$/, '').replace(/^(https?:\/\/)(?:0\.0\.0\.0|\[::\])/, '$1localhost') : null;
}

export interface PageEnd {
  // Ended by the owner, and not by itself.
  stopped: boolean;
  code: number | null;
}

export function runPage(command: string, cwd: string, atAddress: (address: string) => void, graceMs = GRACE_MS): Promise<PageEnd> {
  return new Promise((resolve, reject) => {
    // Its input stays open and empty: some servers end when theirs does.
    const child = spawn('/bin/sh', ['-c', command], { cwd, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const { pid } = child;
    let stopped = false;
    let kept: string | null = '';
    const timers: ReturnType<typeof setTimeout>[] = [];
    const tell = (signal: NodeJS.Signals): void => {
      // A group is named by its negative number, and -1 is every process there is.
      if (pid === undefined || pid <= 1) return;
      try {
        process.kill(-pid, signal);
      } catch {
        // Nothing of it is left.
      }
    };
    // Told twice, it is ended at once.
    const stop = (signal: NodeJS.Signals): void => {
      if (stopped) return tell('SIGKILL');
      stopped = true;
      tell(signal);
      // What left the group cannot be ended here, and is not waited for.
      timers.push(setTimeout(() => tell('SIGKILL'), graceMs), setTimeout(() => ended(null), graceMs + 1_000));
    };
    const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
    for (const signal of signals) process.on(signal, stop);
    const done = (): void => {
      for (const timer of timers) clearTimeout(timer);
      for (const signal of signals) process.off(signal, stop);
      child.stdout.destroy();
      child.stderr.destroy();
      child.stdin.destroy();
    };
    const ended = (code: number | null): void => {
      done();
      tell('SIGKILL');
      resolve({ stopped, code });
    };
    const pass = (to: NodeJS.WriteStream) => (chunk: Buffer): void => {
      to.write(chunk);
      if (kept === null) return;
      kept = (kept + chunk.toString('utf8')).slice(-KEPT);
      const address = addressIn(kept);
      if (address === null) return;
      kept = null;
      atAddress(address);
    };
    child.stdin.on('error', () => {});
    child.stdout.on('data', pass(process.stdout));
    child.stderr.on('data', pass(process.stderr));
    child.once('error', (error) => {
      done();
      reject(error);
    });
    // Its first program has ended and nothing writes any more. What it left behind without a word ends too.
    child.once('close', ended);
  });
}
