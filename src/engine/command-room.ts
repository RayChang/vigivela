// The room of a project's own command behind the sandbox runtime wall: a check,
// or a command that an agent has the service run (`command` in wall.ts).
//
// An agent's program holds a login and a way out, so it is shown a list of
// things and nothing else. A project's command holds neither, and its tests
// can only be believed where they find what they find in the owner's terminal:
// tools, temporary files, servers, browsers, children. A list never gets to
// the end of that, each language meets the next closed door. So this room is
// built the other way round: open, but for what does harm. What does harm is
// the same for every language: the owner's files and logins, writing outside,
// the network, and every other program on the machine.
//
// On Linux the namespaces give a run its own processes, `localhost`, shared
// memory and `/tmp`, and the socket files of other programs are covered. A Mac
// has one of each for all programs, so there the rules below keep them apart,
// but for shared memory: a rule cannot tell whose it is, and databases and
// Python need it. A segment is opened by its name, which a run has to know.
import { dlopen, FFIType, ptr } from 'bun:ffi';
import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { join, relative } from 'node:path';
import { WallRefusal, within } from './wall.ts';

const quoted = (path: string): string => JSON.stringify(path);

// --- The Mac ----------------------------------------------------------------------

// Where the owner's things lie, other programs' files, and what names every file
// a second time (`/System/Volumes/Data`). The home directory is added to it
// where it lies elsewhere. What a run must find inside is shown back.
export const MAC_CLOSED_DIRS = [
  '/Users',
  '/Volumes',
  '/Network',
  '/System/Volumes/Data',
  '/.vol',
  '/cores',
  '/dev',
  '/private/tmp',
  '/private/var',
  '/Library/Keychains',
  '/Library/Logs',
  '/opt/homebrew/var',
  '/usr/local/var',
];

// What lies in one of them and belongs to the system: which developer tools and
// which shell are chosen, the time zone, and the devices that a program makes for
// itself (a terminal of its own; those of others stay closed, see `macRoomRules`).
export const MAC_ROOM_SYSTEM = ['/private/var/select', '/private/var/db/xcode_select_link', '/private/var/db/timezone', '/dev/ptmx', '/dev/autofs_nowait', '/dev/dtracehelper'];

// Where programs are installed on a Mac outside the directories every process is shown.
export const MAC_PROGRAM_DIRS = ['/Applications', '/Library', '/System', '/opt', '/private/etc'];

// What asks about, or acts on, other programs: closed to every process of this
// wall, an agent's own as well. A process finds itself and its children.
export const MAC_OTHERS = [
  '(deny process-info*)',
  '(allow process-info* (target same-sandbox))',
  '(deny sysctl-read (sysctl-name-prefix "kern.proc.") (sysctl-name-prefix "kern.procargs") (sysctl-name "kern.uuid") (sysctl-name-prefix "net.routetable."))',
  // The connections and sockets of every program.
  `(deny sysctl-read ${['inet.tcp', 'inet.udp', 'inet.raw', 'inet.mptcp', 'inet.udplite', 'local.stream', 'local.dgram', 'local.seqpacket', 'systm.kctl', 'systm.kevt'].map((of) => `(sysctl-name-prefix "net.${of}.pcblist")`).join(' ')})`,
];

// A browser of the Chromium family finds its own parts by a name that it registers:
// those that test tools bring along, not the owner's own browser. By the start of the
// name, never by a pattern: a rule with "global-name-regex" let every service of the
// system through, whatever its pattern said (seen on macOS 27.2.1, 2026-12-30).
const RENDEZVOUS = ['org.chromium.Chromium', 'com.google.chrome.for.testing', 'com.github.Electron'].map((app) => `(global-name-prefix ${quoted(`${app}.MachPortRendezvousServer.`)})`).join(' ');

// The ports a project's servers are usually given. Those in use when a run starts
// are another program's and are left out, as are those of the system's own choice
// (49152 to 65535) on which one listens. A Mac has one `localhost` for all, and "all but
// these" does not hold there: it let about half of the refused ports through
// (tasks/2026-12-30-worker-makes-files/trials/parity-on-a-mac.md).
const USUAL_PORTS: readonly (readonly [number, number])[] = [
  [1313, 1313], [1420, 1421], [3000, 3100], [3306, 3307], [4000, 4010], [4173, 4180], [4200, 4210], [4321, 4330], [5000, 5010], [5173, 5190],
  [5432, 5440], [5500, 5510], [5672, 5672], [6006, 6010], [6379, 6389], [7000, 7010], [8000, 8100], [8443, 8443], [8545, 8545], [8787, 8800],
  [8888, 8900], [9000, 9010], [9090, 9100], [9200, 9200], [9222, 9229], [9323, 9323], [11211, 11211], [19000, 19010], [19777, 19780], [27017, 27020],
];
const FREE_FROM = 49_152;
// One rule with all of them does not compile.
const PORTS_IN_A_RULE = 1000;

export interface FreePorts {
  // Nobody has them.
  all: number[];
  // Of the system's own choice: others have them, but no server of TCP does. The system gives them to a new server
  // all the same, about one in 200 on a Mac at work (2026-12-30). For TCP alone: a datagram would reach its owner.
  tcp: number[];
}

const asked = (random: boolean): number[] => [...USUAL_PORTS, ...(random ? [[FREE_FROM, 65_535] as const] : [])].flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, i) => from + i));

// A socket of each kind a server can have: its family, its type and the size of its address. All four are tried: one of
// IPv6 for every address does not see a server on every address of IPv4 alone.
const KINDS = [[30, 1, 28], [2, 1, 16], [30, 2, 28], [2, 2, 16]] as const;
// How many ports are tried before the service gets to its other work.
const AT_A_TIME = 500;

// The ports that no program of any user has, found by taking each for a moment: nothing listens on it then, and nobody
// is contacted. The lists of the system do not serve: `netstat` started by a compiled program, which this service is,
// leaves out every TCP and UDP port, and says nothing of it (seen on macOS 27.2.1, 2026-12-30).
export async function freePorts(random = true): Promise<FreePorts> {
  const { symbols: c, close } = dlopen('/usr/lib/libSystem.B.dylib', {
    socket: { args: [FFIType.i32, FFIType.i32, FFIType.i32], returns: FFIType.i32 },
    bind: { args: [FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
    setsockopt: { args: [FFIType.i32, FFIType.i32, FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
    inet_pton: { args: [FFIType.i32, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    close: { args: [FFIType.i32], returns: FFIType.i32 },
  });
  const taken = (port: number, address: Uint8Array, type: number, shared: boolean): boolean => {
    address.set([address.length, address[1] ?? 0, port >> 8, port & 255]);
    const socket = c.socket(address[1] ?? 0, type, 0);
    if (socket < 0) return false;
    // SO_REUSEADDR of SOL_SOCKET.
    const bound = (!shared || c.setsockopt(socket, 0xffff, 4, ptr(new Int32Array([1])), 4) === 0) && c.bind(socket, ptr(address), address.length) === 0;
    c.close(socket);
    return bound;
  };
  const isFree = (port: number): boolean => KINDS.every(([family, type, size]) => taken(port, Uint8Array.of(size, family, ...new Uint8Array(size - 2)), type, false));
  // Taken to be shared, a port is refused only where a socket without a peer, such as a server's, has the very same
  // address: so every address of this machine is asked, since "localhost" in a rule means all of them. One that cannot
  // be read, or taken for another reason, keeps these ports closed.
  let readable = true;
  const interfaces = Object.values(networkInterfaces()).flatMap((all) => all ?? []);
  const addresses = [{ address: '0.0.0.0' }, { address: '::' }, ...interfaces].map((one) => {
    const text = one.address;
    const [family, size, at] = text.includes(':') ? ([30, 28, 8] as const) : ([2, 16, 4] as const);
    const address = Uint8Array.of(size, family, ...new Uint8Array(size - 2));
    if (c.inet_pton(family, ptr(Buffer.from(`${text.split('%')[0]}\0`)), ptr(address, at)) !== 1) readable = false;
    // The interface an address of the link belongs to.
    if ('scopeid' in one && one.scopeid) new DataView(address.buffer).setUint32(24, one.scopeid, true);
    return address;
  });
  const hasNoServer = (port: number): boolean => readable && addresses.every((address) => taken(port, address, 1, true));
  const free: FreePorts = { all: [], tcp: [] };
  try {
    for (const [i, port] of asked(random).entries()) {
      if (i > 0 && i % AT_A_TIME === 0) await new Promise((resolve) => setImmediate(resolve));
      if (isFree(port)) free.all.push(port);
      else if (port >= FREE_FROM && hasNoServer(port)) free.tcp.push(port);
    }
  } finally {
    close();
  }
  if (free.all.length === 0) throw new WallRefusal('No process was started: no free port could be found on this machine.');
  return free;
}

// Two things that the runtime opens in its mode "allowed by default" and this wall
// does not: a question by signal to any process (the reaper takes its refusal for
// the proof that no signal leaves the sandbox), and `ps`, outside the sandbox.
// With them gone, one rule on signals is left, and nothing is started without it.
const OPENED = ['(allow signal (signal-number 0))', '(allow process-exec* (literal "/bin/ps") (with no-sandbox))'];

export function macRoomProfile(profile: string): string {
  const lines = profile.split('\n');
  const kept = lines.filter((line) => !OPENED.includes(line.trim()));
  const signals = kept.filter((line) => /^\(allow\b.*\bsignal\b/.test(line.trim())).map((line) => line.trim());
  const denied = kept.some((line) => /^\(deny [^("]*\bsignal\b/.test(line.trim()));
  if (kept.length !== lines.length - OPENED.length || !kept.some((line) => line.trim() === '(allow default)') || !denied || signals.length !== 1 || signals[0] !== '(allow signal (target same-sandbox))' || kept.some((line) => line.includes('no-sandbox'))) {
    throw new WallRefusal('No process was started: the sandbox runtime built its rules in a form this wall does not know.');
  }
  return kept.join('\n');
}

export interface MacRoom {
  // Directories that are closed, where they really are.
  closed: readonly string[];
  // What is shown inside a closed one, and what may be written, where it really is.
  shown: readonly string[];
  written: readonly string[];
  services: readonly string[];
  ports: FreePorts;
}

// What closes the room, after the runtime's rules. In a profile the last rule for an
// operation decides, and one that names the operation beats one for a wildcard, so
// each deny names both (see `macAdditions` in sandbox-runtime.ts).
export function macRoomRules(room: MacRoom, ops: { read: string; write: string; notThere: string }): string {
  const { read, write, notThere } = ops;
  const leading = new Set<string>();
  const inClosed = (path: string): boolean => room.closed.some((dir) => path === dir || path.startsWith(`${dir}/`));
  for (const path of room.shown) for (let up = path.slice(0, path.lastIndexOf('/')); up !== '' && inClosed(up); up = up.slice(0, up.lastIndexOf('/'))) leading.add(up);
  const subpaths = (paths: readonly string[]): string => paths.map((path) => `(subpath ${quoted(path)})`).join(' ');
  const but = (paths: readonly string[]): string => paths.map((path) => `(require-not (subpath ${quoted(path)}))`).join(' ');
  const literals = [...leading].map((path) => `(literal ${quoted(path)})`);
  const reached = (ports: readonly number[], by: 'ip' | 'tcp'): string[] =>
    Array.from({ length: Math.ceil(ports.length / PORTS_IN_A_RULE) }, (_, i) => ports.slice(i * PORTS_IN_A_RULE, (i + 1) * PORTS_IN_A_RULE)).map((some) => `(allow network-outbound ${some.map((port) => `(remote ${by} "localhost:${port}")`).join(' ')})`);
  // A terminal of its own, which the system marks for the sandbox that asked for it.
  const terminals = '(regex #"^/dev/ttys[0-9]+$")';
  const ownTerminal = `(require-all ${terminals} (extension "com.apple.sandbox.pty"))`;
  return [
    '',
    '; Vigivela: the room of a project\'s command, open but for what does harm (src/engine/command-room.ts, macRoomRules)',
    // Other programs, and what acts through them.
    ...MAC_OTHERS,
    // Its own network interfaces, which a JVM asks for; not the routes and the neighbours.
    '(allow sysctl-read (sysctl-name "net.routetable.0.0.3.0") (sysctl-name "net.routetable.0.0.6.0"))',
    `(deny mach-lookup ${room.services.map((name) => (name.endsWith('*') ? `(global-name-prefix ${quoted(name.slice(0, -1))}) (xpc-service-name-prefix ${quoted(name.slice(0, -1))})` : `(global-name ${quoted(name)}) (xpc-service-name ${quoted(name)})`)).join(' ')})`,
    `(deny mach-register)`,
    `(allow mach-register ${RENDEZVOUS})`,
    `(allow mach-lookup ${RENDEZVOUS})`,
    '(deny distributed-notification-post)',
    '(deny user-preference-write)',
    '(deny iokit-get-properties)',
    '(deny iokit-set-properties)',
    // The devices: what the runtime opens to every process, for drawing, and no other, such as the keyboard's and the mouse's.
    '(deny iokit-open)',
    '(allow iokit-open (iokit-registry-entry-class "IOSurfaceRootUserClient") (iokit-registry-entry-class "RootDomainUserClient") (iokit-user-client-class "IOSurfaceSendRight"))',
    '(deny authorization-right-obtain)',
    // Files. A path that is closed is as one that is not there.
    `(deny ${read} (require-all (require-any ${subpaths(room.closed)}) ${but(room.shown)} ${literals.map((l) => `(require-not ${l})`).join(' ')} (require-not ${ownTerminal})) ${notThere})`,
    ...(literals.length === 0 ? [] : [`(deny file-read* file-read-data ${literals.join(' ')})`, `(allow file-read-metadata ${literals.join(' ')})`]),
    // A write is refused as one that is not permitted, so that a tool names the cause; where nothing is shown, as for a path that is not there.
    `(deny ${write} (require-all ${but(room.written)} (require-not (regex #"^/dev/(null|zero|tty|ptmx|stdout|stderr|dtracehelper|fd/[0-9]+)$")) (require-not ${ownTerminal})))`,
    `(deny ${write} (require-all (require-any ${subpaths(room.closed)}) ${but([...room.shown, ...room.written])} (require-not (regex #"^/dev/(null|zero|tty|ptmx|stdout|stderr|dtracehelper|fd/[0-9]+)$")) (require-not ${ownTerminal})) ${notThere})`,
    `(deny file-ioctl (require-all ${terminals} (require-not (extension "com.apple.sandbox.pty"))))`,
    // The network: servers of its own on `localhost`, reached by the ports that are nobody else's, and socket files where it may write.
    '(allow network-bind (local ip "localhost:*"))',
    '(allow network-inbound (local ip "localhost:*"))',
    ...reached(room.ports.all, 'ip'),
    ...reached(room.ports.tcp, 'tcp'),
    '(allow system-socket (socket-domain AF_UNIX))',
    ...room.written.flatMap((path) => [`(allow network-bind (local unix-socket (subpath ${quoted(path)})))`, `(allow network-outbound (remote unix-socket (subpath ${quoted(path)})))`]),
    '',
  ].join('\n');
}

// The system's `mktemp` takes the temporary directory that all programs of the user
// share, whatever TMPDIR says. A call that names no place gets the run's own.
export const MAC_MKTEMP = `#!/bin/sh
prefix=tmp; flags=
while getopts dqut:p: o 2>/dev/null; do
  case $o in d|q|u) flags="$flags -$o" ;; t) prefix=$OPTARG ;; *) exec /usr/bin/mktemp "$@" ;; esac
done
shift $((OPTIND - 1))
[ $# -gt 0 ] && exec /usr/bin/mktemp $flags "$@"
exec /usr/bin/mktemp $flags "\${TMPDIR%/}/$prefix.XXXXXXXXXX"
`;

// --- Linux ------------------------------------------------------------------------

// The runtime's helper closes two things at once: socket files, which databases and
// many tools need and which reach nothing outside here (the host's are not shown), and
// new user namespaces, with their hold on the kernel. This filter closes the second
// alone. It is a program of the kernel's packet filter, for `bwrap --seccomp`: each
// instruction is a code, two jumps and a value.
export function namespaceFilter(arch: string): Uint8Array | null {
  const of = { x64: { audit: 0xc000003e, unshare: 272, clone: 56, setns: 308 }, arm64: { audit: 0xc00000b7, unshare: 97, clone: 220, setns: 268 } }[arch];
  if (of === undefined) return null;
  const [LOAD, IS, AT_LEAST, ANY_OF, RETURN] = [0x20, 0x15, 0x35, 0x45, 0x06];
  const [ALLOW, KILL, NOT_PERMITTED, NO_SUCH_CALL] = [0x7fff0000, 0x80000000, 0x00050001, 0x00050026];
  const [CLONE3, NEW_USER, X32] = [435, 0x10000000, 0x40000000];
  const steps: [code: number, yes: number, no: number, value: number][] = [
    [LOAD, 0, 0, 4], // 0: the architecture of the call
    [IS, 0, 11, of.audit], // 1: another one is ended (13)
    [LOAD, 0, 0, 0], // 2: the number of the call
    [AT_LEAST, 8, 0, X32], // 3: the second table of an x64 kernel is not there (12)
    [IS, 7, 0, CLONE3], // 4: its flags lie in memory, where a filter cannot look; without it a program takes clone (12)
    [IS, 5, 0, of.setns], // 5 (11: refused, see below)
    [IS, 1, 0, of.unshare], // 6
    [IS, 0, 2, of.clone], // 7: any other call is allowed (10)
    [LOAD, 0, 0, 16], // 8: the flags
    [ANY_OF, 1, 0, NEW_USER], // 9
    [RETURN, 0, 0, ALLOW], // 10
    [RETURN, 0, 0, NOT_PERMITTED], // 11
    [RETURN, 0, 0, NO_SUCH_CALL], // 12
    [RETURN, 0, 0, KILL], // 13
  ];
  const bytes = new DataView(new ArrayBuffer(steps.length * 8));
  steps.forEach(([code, yes, no, value], i) => {
    bytes.setUint16(i * 8, code, true);
    bytes.setUint8(i * 8 + 2, yes);
    bytes.setUint8(i * 8 + 3, no);
    bytes.setUint32(i * 8 + 4, value, true);
  });
  return new Uint8Array(bytes.buffer);
}

// Starts bubblewrap with the filter on a descriptor of its own. Arguments: the filter's file, then the command.
export const WITH_FILTER = 'exec 9<"$1" || exit 126; shift; exec "$@"';

// A copy of a directory that shares its content with it until one of the two changes: 3 s for 3.7 GB and 23,000 files.
// False where the file system cannot do that, since a real copy of that size at each run is not wanted; the process then
// finds the directory itself, which it can read and not change. `hidden` is not in the copy: what the wall keeps from
// every process is hidden by its path, and the copy has another.
export async function cloned(dir: string, to: string, hidden: readonly string[]): Promise<boolean> {
  if (statSync(dir).dev !== statSync(join(to, '..')).dev) return false;
  const ended = await new Promise<number | null>((resolve) => {
    const child = spawn('/bin/cp', ['-cpR', dir, to], { stdio: 'ignore' });
    child.once('error', () => resolve(null));
    child.once('close', resolve);
  });
  for (const path of hidden) if (within(path, dir)) await rm(join(to, relative(dir, path)), { recursive: true, force: true });
  if (ended !== 0) await rm(to, { recursive: true, force: true });
  return ended === 0;
}
