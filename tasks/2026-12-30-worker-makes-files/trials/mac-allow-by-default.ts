// The runtime's own rules in its mode "allow by default" (0.0.84), taken from its command without running it, and what this trial closes on top.
import { chmodSync, mkdirSync, readFileSync, realpathSync, writeFileSync, existsSync } from 'node:fs'; import { join, dirname } from 'node:path'; import { spawnSync } from 'node:child_process';
const READ = 'file-read* file-read-data file-read-metadata'; const WRITE = 'file-write* file-write-create file-write-unlink file-write-data'; const q = (s: string) => JSON.stringify(s);
export const CHROMIUM = 'org.chromium.Chromium.MachPortRendezvousServer.';
export async function runtimeProfile(base: string): Promise<string> {
  const { SandboxManager } = await import(join(base, 'dl/srt84/node_modules/@anthropic-ai/sandbox-runtime/dist/index.js'));
  await SandboxManager.initialize({ default: 'allow', network: { default: 'deny', allowedDomains: [], deniedDomains: [] }, filesystem: { denyRead: [], allowWrite: [], denyWrite: [] } });
  const built = await SandboxManager.wrapWithSandboxArgv('true', '/bin/sh');
  const print = join(base, 'print-profile.sh'); writeFileSync(print, '#!/bin/sh\n[ "$1" = -p ] && printf %s "$2" && exit 0\nexit 71\n'); chmodSync(print, 0o755);
  const text = built.argv.map((a: string) => a.replaceAll('/usr/bin/sandbox-exec', print)); if (text.join(' ').includes('sandbox-exec')) throw new Error('the runtime\'s command is not the expected one');
  const out = spawnSync(text[0], text.slice(1), { encoding: 'utf8' }).stdout; await SandboxManager.reset();
  const at = out.lastIndexOf('(version 1)'); if (at < 0 || !out.slice(at).includes('(allow default)')) throw new Error(`no profile: ${out.slice(0, 200)}`);
  return out.slice(at);
}
export interface Room { tools: string[]; write: string[]; see: string[]; hide: string[]; secrets: string[]; mach: string[]; taken: number[]; closed: readonly string[] }
export function parity(runtime: string, r: Room): string {
  let p = runtime; const drop = (s: string) => { if (!p.includes(s)) throw new Error(`not found: ${s}`); p = p.replace(s, ''); };
  drop('(allow signal (signal-number 0))'); drop('(allow process-exec* (literal "/bin/ps") (with no-sandbox))');
  const shown = [...new Set([...r.tools, ...r.write, ...r.see].filter(existsSync).flatMap((x) => [x, realpathSync(x)]))]; const up = new Set<string>(); for (const s of shown) for (let d = dirname(s); d !== '/'; d = dirname(d)) up.add(d);
  const not = (l: string[]) => l.map((x) => `(require-not (subpath ${q(x)}))`).join(' '); const write = [...new Set(r.write.flatMap((x) => [x, realpathSync(x)]))];
  const ports = Array.from({ length: 65536 - 49152 }, (_, k) => 49152 + k).filter((x) => !r.taken.includes(x)); const parts = Array.from({ length: Math.ceil(ports.length / 1000) }, (_, k) => ports.slice(k * 1000, (k + 1) * 1000));
  const own = (process.env.OWN_PORTS ?? '').split(',').filter(Boolean).map(Number); for (const x of own) if (r.taken.includes(x)) throw new Error(`port ${x} is another program's`); if (own.length > 0) parts.unshift(own);
  return [p, '', '; trial: what does harm is closed',
    `(deny mach-lookup ${r.closed.map((n) => `(global-name ${q(n)})`).join(' ')})`, '(deny distributed-notification-post)',
    // What else runs on the machine is nobody's business here.
    '(deny process-info*)', '(allow process-info* (target same-sandbox))', '(deny sysctl-read (sysctl-name-prefix "kern.proc.all") (sysctl-name-prefix "kern.proc.pgrp.") (sysctl-name-prefix "kern.proc.pid.") (sysctl-name-prefix "net.routetable."))', '(allow sysctl-read (sysctl-name "net.routetable.0.0.3.0") (sysctl-name "net.routetable.0.0.6.0"))',
    `(allow mach-register (global-name-prefix ${q(CHROMIUM)}))`, `(allow mach-lookup (global-name-prefix ${q(CHROMIUM)}) ${r.mach.map((n) => `(global-name ${q(n)})`).join(' ')})`,
    `(deny ${READ} (require-all (require-any ${r.hide.map((h) => `(subpath ${q(h)})`).join(' ')}) ${not(shown)} ${[...up].map((d) => `(require-not (literal ${q(d)}))`).join(' ')}))`,
    `(allow file-read-metadata ${[...up].map((d) => `(literal ${q(d)})`).join(' ')})`,
    `(deny file-read-data ${[...up].filter((d) => r.hide.some((h) => d === h || d.startsWith(h + '/'))).map((d) => `(literal ${q(d)})`).join(' ')})`,
    `(deny ${WRITE} (require-all ${not(write)} (require-not (regex #"^/dev/(null|zero|tty|stdout|stderr|dtracehelper|fd/[0-9]+)$"))))`,
    `(allow ${WRITE} ${write.map((x) => `(subpath ${q(x)})`).join(' ')})`,
    ...(r.secrets.length ? [`(deny ${READ} ${WRITE} ${r.secrets.map((x) => `(subpath ${q(x)})`).join(' ')})`] : []),
    '(deny network*)', '(allow network-bind (local ip "localhost:*"))', '(allow network-inbound (local ip "localhost:*"))', ...parts.map((l) => `(allow network-outbound ${l.map((x) => `(remote ip "localhost:${x}")`).join(' ')})`),
    '(allow system-socket (socket-domain AF_UNIX))', ...write.flatMap((x) => [`(allow network-bind (local unix-socket (subpath ${q(x)})))`, `(allow network-outbound (remote unix-socket (subpath ${q(x)})))`]), ''].join('\n');
}
export const signalRules = (p: string) => p.split('\n').filter((l) => /signal/.test(l) && !l.startsWith(';')).map((l) => l.trim());
if (import.meta.main) {
  const base = realpathSync(process.argv[2] ?? ''); const r = await runtimeProfile(base); writeFileSync(join(base, 'runtime84.sb'), r); mkdirSync(join(base, 'probe'), { recursive: true });
  const p = parity(r, { tools: [], write: [join(base, 'probe')], see: [], hide: ['/Users'], secrets: [], mach: [], taken: [], closed: [] }).replace(/\(allow network-outbound \(remote ip[^\n]*\n/g, ''); writeFileSync(join(base, 'probe.sb'), p);
  console.log(signalRules(p)); console.log('length without ports', p.length); process.exit(0);
}
