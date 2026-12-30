// The sandbox runtime's bridges are processes of their own, with a socket each. A
// service that is killed leaves them behind: the next one ends them by the
// sockets the last one wrote down, whatever wall it has itself. Apart from the
// wall, so that a service without one does not load the runtime for it.
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const BRIDGES = 'bridges.json';
const BRIDGE_SOCKET = /^\/.*\/claude-(http|socks)-[0-9a-f]{16}\.sock$/;

export function rememberBridges(dir: string, sockets: readonly string[]): void {
  writeFileSync(join(dir, BRIDGES), `${JSON.stringify({ sockets })}\n`, { mode: 0o600 });
}

export function forgetBridges(dir: string): void {
  rmSync(join(dir, BRIDGES), { force: true });
}

export function endLeftoverBridges(dir: string, log: (message: string) => void): void {
  let sockets: string[] = [];
  try {
    const record: unknown = JSON.parse(readFileSync(join(dir, BRIDGES), 'utf8'));
    const list = typeof record === 'object' && record !== null ? (record as { sockets?: unknown }).sockets : null;
    if (Array.isArray(list)) sockets = list.filter((s): s is string => typeof s === 'string' && BRIDGE_SOCKET.test(s));
  } catch {
    return;
  }
  for (const socket of sockets) {
    for (const name of readdirSync('/proc')) {
      if (!/^\d+$/.test(name)) continue;
      try {
        const args = readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0');
        if (!args.some((arg) => arg.startsWith(`UNIX-LISTEN:${socket},`))) continue;
        process.kill(Number(name), 'SIGTERM');
        log(`wall: ended a bridge process (${name}) that an earlier run of the service left behind`);
      } catch {
        // Gone meanwhile, or not ours to read.
      }
    }
    rmSync(socket, { force: true });
  }
  forgetBridges(dir);
}
