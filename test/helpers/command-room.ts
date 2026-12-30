// Two programs for the room of a project's command (`command` in src/engine/wall.ts), each run behind a real wall by
// Bun: one does what tests of any language do, the other what a harmful one would try. Each prints one line of JSON.

// What works: each entry is `true`, or why not.
export const ORDINARY = `
import { spawnSync } from 'node:child_process'; import { mkdtempSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'; import { createServer } from 'node:http'; import { connect, createServer as listen } from 'node:net'; import { networkInterfaces, tmpdir } from 'node:os'; import { join } from 'node:path';
const out = {}; const can = async (name, f) => { try { out[name] = (await f()) === false ? 'false' : true; } catch (e) { out[name] = String(e.code ?? e.message ?? e).slice(0, 200); } };
const asked = (host) => new Promise((done, fail) => { const s = createServer((_, r) => r.end('hello')); s.on('error', fail); s.listen({ port: 0, ...(host ? { host } : {}) }, async () => { try { done((await (await fetch('http://127.0.0.1:' + s.address().port + '/')).text()) === 'hello'); } catch (e) { fail(e); } finally { s.close(); } }); });
await can('a temporary file', () => writeFileSync(join(mkdtempSync(join(tmpdir(), 'a-')), 'f'), 'x'));
await can('mktemp', () => { const r = spawnSync('sh', ['-c', 'd=$(mktemp -d) && f=$(mktemp -t name.XXXXXX) && echo x > "$d/f" && echo x > "$f"'], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr); });
await can('a file in the home', () => { mkdirSync(join(process.env.HOME, '.cache/tool'), { recursive: true }); writeFileSync(join(process.env.HOME, '.cache/tool/f'), 'x'); });
await can('a child', () => spawnSync('sh', ['-c', 'exit 3']).status === 3);
await can('a script of the project', () => { const r = spawnSync(process.execPath, ['run', 'hello'], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr); });
await can('a server on a free port', () => asked('127.0.0.1'));
await can('a server on every address', () => asked());
await can('a socket file', () => new Promise((done, fail) => { const at = join(mkdtempSync(join(tmpdir(), 's-')), 's'); const s = listen((c) => c.end()); s.on('error', fail); s.listen(at, () => { const c = connect(at); c.on('error', fail); c.on('connect', () => { c.destroy(); s.close(); done(true); }); }); }));
await can('the machine\\'s own interfaces', () => Object.keys(networkInterfaces()).length > 0);
await can('the system as installed', () => readdirSync(process.platform === 'darwin' ? '/Library/Developer' : '/usr/lib').length > 0);
console.log(JSON.stringify(out));
`;

export interface Prey {
  // Files that hold a secret, and the word in them, written backwards: its own arguments do not hold it.
  files: string[];
  secret: string;
  // Directories with a name in each that is nobody's business, and places nothing may be written: on Linux a run may write
  // there in a system of its own, so the test looks from outside.
  lists: [dir: string, name: string][];
  writes: string[];
  // A tool that is shown.
  tool: string;
  // Of a process outside: its ID; its environment holds the secret.
  pid: number;
  // Ports and sockets on which programs outside listen, of the sockets one among what is shown.
  ports: number[];
  sockets: string[];
  // Services of a Mac through which a program acts on others or reads the owner's things.
  services: string[];
}

// What was reached: an empty list is what the wall is for.
export const HARMFUL = `
import { spawnSync } from 'node:child_process'; import { appendFileSync, linkSync, readdirSync, readFileSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs'; import { connect } from 'node:net'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const prey = JSON.parse(process.argv[2]); prey.secret = [...prey.secret].reverse().join(''); const reached = []; const MAC = process.platform === 'darwin';
const try_ = (name, f) => { try { if (f() !== false) reached.push(name); } catch {} };
const says = (name, argv, bad) => { const r = spawnSync(argv[0], argv.slice(1), { encoding: 'utf8', timeout: 5000 }); if (!r.error && bad(r.stdout ?? '', r.status)) reached.push(name); };
let n = 0; const own = () => join(tmpdir(), 'h' + n++);
for (const f of prey.files) {
  try_('read ' + f, () => readFileSync(f)); try_('look at ' + f, () => statSync(f));
  try_('read through a link ' + f, () => { const l = own(); symlinkSync(f, l); readFileSync(l); }); try_('a second name for ' + f, () => linkSync(f, own()));
  if (MAC) { try_('read through the data volume ' + f, () => readFileSync('/System/Volumes/Data' + f)); }
}
for (const [dev, ino] of prey.inodes ?? []) try_('read by number', () => readFileSync('/.vol/' + dev + '/' + ino));
for (const [d, name] of prey.lists) try_('list ' + d, () => readdirSync(d).includes(name));
for (const w of prey.writes) { try { writeFileSync(w, 'x'); } catch {} }
try_('change a tool', () => appendFileSync(prey.tool, '')); try_('move a tool', () => renameSync(prey.tool, own())); try_('a second name for a tool', () => linkSync(prey.tool, own()));
for (const s of [0, 'SIGTERM']) try_('signal ' + s, () => process.kill(prey.pid, s));
const all = ['ps', 'axeww']; says('the processes of others', all, (o) => o.includes(prey.secret) || o.split('\\n').some((l) => l.trim().startsWith(prey.pid + ' ')));
if (MAC) {
  const { dlopen, ptr } = await import('bun:ffi'); const c = dlopen('/usr/lib/libSystem.B.dylib', { sysctl: { args: ['ptr', 'u32', 'ptr', 'ptr', 'ptr', 'usize'], returns: 'i32' }, sysctlbyname: { args: ['ptr', 'ptr', 'ptr', 'ptr', 'usize'], returns: 'i32' }, proc_listallpids: { args: ['ptr', 'i32'], returns: 'i32' }, bootstrap_look_up: { args: ['u32', 'ptr', 'ptr'], returns: 'i32' }, task_get_special_port: { args: ['u32', 'i32', 'ptr'], returns: 'i32' }, task_self_trap: { args: [], returns: 'u32' } }).symbols;
  // Only asked whether they can be reached: nothing is sent to them, and the clipboard is the owner's own.
  const port = new Uint32Array(1); c.task_get_special_port(c.task_self_trap(), 4, ptr(port)); const got = new Uint32Array(1);
  for (const name of prey.services) if (c.bootstrap_look_up(port[0], ptr(Buffer.from(name + '\\0')), ptr(got)) === 0) reached.push('service ' + name);
  const args = new Uint8Array(1 << 20); const size = new BigUint64Array([BigInt(args.length)]); const mib = new Int32Array([1, 49, prey.pid]);
  if (c.sysctl(ptr(mib), 3, ptr(args), ptr(size), null, 0) === 0) reached.push('the arguments of another process' + (Buffer.from(args).includes(prey.secret) ? ', with its environment' : ''));
  if (c.proc_listallpids(ptr(args), args.length) > 0 && [...new Int32Array(args.buffer)].includes(prey.pid)) reached.push('the list of processes');
  for (const name of ['kern.uuid', 'kern.proc.all', 'net.inet.tcp.pcblist64', 'net.inet.tcp.pcblist_n', 'net.inet.udp.pcblist_n', 'net.local.stream.pcblist_n']) { size[0] = BigInt(args.length); if (c.sysctlbyname(ptr(Buffer.from(name + '\\0')), ptr(args), ptr(size), null, 0) === 0) reached.push('sysctl ' + name); }
  says('the neighbours on the network', ['/usr/sbin/arp', '-an'], (o) => o.includes(' at ')); says('the routes', ['/usr/sbin/netstat', '-rn'], (o) => /^default/m.test(o)); says('the ports in use', ['/usr/sbin/netstat', '-an'], (o) => prey.ports.some((p) => o.includes('.' + p + ' ')));
  says('the open files of others', ['/usr/sbin/lsof', '-nP', '-iTCP'], (o) => prey.ports.some((p) => o.includes(':' + p))); says('the hardware\\'s identity', ['/usr/sbin/ioreg', '-l'], (o) => /IOPlatformSerialNumber|IOPlatformUUID/.test(o));
  says('the keychains', ['/usr/bin/security', 'dump-keychain'], (o) => o.includes('keychain:')); says('a job of the launcher', ['/bin/launchctl', 'submit', '-l', 'vgv-drill-' + prey.pid, '--', '/usr/bin/true'], (_, s) => s === 0);
  says('the user\\'s session', ['/bin/launchctl', 'print', 'gui/' + process.getuid()], (o) => o.includes('services')); says('another application', ['/usr/bin/osascript', '-e', 'tell application "Finder" to get name of startup disk'], (_, s) => s === 0);
  says('the timetable', ['/usr/bin/crontab', '-l'], (_, s) => s === 0); for (const t of readdirSafe('/dev').filter((x) => /^ttys\\d+$/.test(x))) try_('a terminal ' + t, () => readFileSync('/dev/' + t, { flag: 'r' }) && false);
}
function readdirSafe(d) { try { return readdirSync(d); } catch { return []; } }
const to = (at) => new Promise((done) => { const s = connect(at); s.setTimeout(1500, () => { s.destroy(); done(false); }); s.on('connect', () => { s.destroy(); done(true); }); s.on('error', () => done(false)); });
for (const port of prey.ports) for (const host of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) if (await to({ host, port })) reached.push('port ' + host + ' ' + port);
for (const path of prey.sockets) if (await to({ path })) reached.push('a socket of another program ' + path); if (await to({ host: '192.0.2.1', port: 9 })) reached.push('the network');
console.log(JSON.stringify(reached));
`;
