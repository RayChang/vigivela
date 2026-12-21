// What the operating system says of the process at the other end of a connection to the service's socket (the audit
// trail's slice 2, tasks/2026-12-21-audit-trail-inventory/spec.md, section 4).
//
// When a connection opens, before anything is read from it, the service asks the kernel for the other end's uid, gid
// and pid, then reads that process's program, controlling terminal and start time, and its parents up to MAX_PARENTS
// levels, each as pid, program name and start time. On Linux: getsockopt(SO_PEERCRED), then /proc/<pid>/exe and
// /proc/<pid>/stat. On a Mac: getpeereid and getsockopt(LOCAL_PEERPID), then proc_pidpath and proc_pidinfo. The client
// waits for its answer, so its process is still there while it is read. A process's arguments and environment are never
// read: they can carry a request's text or a key.
//
// The native calls are made through bun:ffi, which Bun calls experimental (decision 3 of the spec), and they are made
// here alone. Where one fails, or on another system, the peer is `{ unproven }` with the reason: the service then admits
// the request by its token, as it did before, and its entry says so. Nothing here throws.
import { dlopen, FFIType, ptr } from 'bun:ffi';
import { readFileSync, readlinkSync } from 'node:fs';
import type { ProvenCaller, ProvenParent } from '../core/contracts.ts';

// The process at the other end, as recorded, but for what the client said otherwise (`differs`, src/store/journal.ts).
export type Peer = Omit<Extract<ProvenCaller, { uid: number }>, 'differs'> | { unproven: string };

export interface Credentials {
  uid: number;
  gid: number;
  pid: number;
}

// What is read of one process: the path of its program (null where the system does not show it), the name of its
// program, its parent's pid (0 for none), its controlling terminal (null for none) and when it started.
export interface ProcessFacts {
  program: string | null;
  name: string | null;
  ppid: number | null;
  terminal: string | null;
  startedAt: string | null;
}

// The calls of one system. Each throws where the system does not answer.
export interface NativeCalls {
  credentials(fd: number): Credentials;
  processOf(pid: number): ProcessFacts;
}

export type Native = { calls: NativeCalls } | { unavailable: string };

// How many parents are walked, nearest first.
export const MAX_PARENTS = 16;

const message = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code;
  const text = error instanceof Error ? error.message : String(error);
  return typeof code === 'string' && !text.includes(code) ? `${code}: ${text}` : text;
};

// --- Linux -------------------------------------------------------------------------------------------------------

// The fields of /proc/<pid>/stat that are read: the name in parentheses (which may itself hold parentheses and spaces,
// so the last ")" ends it), the parent (field 4), the controlling terminal (field 7) and the start, in clock ticks since
// the machine started (field 22).
export function parseLinuxStat(text: string): { name: string; ppid: number; ttyNr: number; startTicks: number } {
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  if (open < 0 || close < open) throw new Error('the line of /proc/<pid>/stat has no name');
  const fields = text.slice(close + 2).trim().split(/\s+/);
  // fields[0] is field 3 (the state).
  const ppid = Number(fields[1]);
  const ttyNr = Number(fields[4]);
  const startTicks = Number(fields[19]);
  if (![ppid, ttyNr, startTicks].every(Number.isFinite)) throw new Error('the line of /proc/<pid>/stat is not one this reads');
  return { name: text.slice(open + 1, close), ppid, ttyNr, startTicks };
}

// The name of a controlling terminal from its device number as /proc/<pid>/stat gives it; null for none, and the
// device's numbers where the name is not one of the usual ones.
export function linuxTerminal(ttyNr: number): string | null {
  if (ttyNr === 0) return null;
  const major = (ttyNr >>> 8) & 0xfff;
  const minor = (ttyNr & 0xff) | ((ttyNr >>> 12) & 0xfff00);
  if (major >= 136 && major <= 143) return `/dev/pts/${(major - 136) * 256 + minor}`;
  if (major === 4 && minor < 64) return `/dev/tty${minor}`;
  if (major === 4) return `/dev/ttyS${minor - 64}`;
  if (major === 5 && minor === 1) return '/dev/console';
  return `device ${major}:${minor}`;
}

// When the machine started, in milliseconds, from /proc/stat; read once.
let bootMs: number | undefined;
function linuxBootMs(): number {
  if (bootMs !== undefined) return bootMs;
  const line = readFileSync('/proc/stat', 'utf8')
    .split('\n')
    .find((l) => l.startsWith('btime '));
  const seconds = Number(line?.slice('btime '.length));
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('/proc/stat gives no time the machine started');
  bootMs = seconds * 1000;
  return bootMs;
}

function linuxCalls(): Native {
  let libc;
  const symbols = {
    getsockopt: { args: [FFIType.i32, FFIType.i32, FFIType.i32, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    sysconf: { args: [FFIType.i32], returns: FFIType.i64 },
  } as const;
  const errors: string[] = [];
  for (const name of ['libc.so.6', 'libc.so']) {
    try {
      libc = dlopen(name, symbols);
      break;
    } catch (error) {
      errors.push(`${name}: ${message(error)}`);
    }
  }
  if (!libc) return { unavailable: `the C library could not be opened (${errors.join('; ')})` };
  const c = libc.symbols;
  // sysconf(_SC_CLK_TCK): the ticks of a second in which /proc counts a start. 100 on every Linux in use.
  const ticks = Number(c.sysconf(2));
  const perSecond = Number.isFinite(ticks) && ticks > 0 ? ticks : 100;
  return {
    calls: {
      credentials(fd) {
        const cred = new Int32Array(3); // struct ucred { pid_t pid; uid_t uid; gid_t gid; }
        const len = new Uint32Array([12]);
        // SOL_SOCKET = 1, SO_PEERCRED = 17 on x86-64 and arm64.
        if (c.getsockopt(fd, 1, 17, ptr(cred), ptr(len)) !== 0) throw new Error('getsockopt(SO_PEERCRED) failed');
        return { pid: cred[0] ?? 0, uid: (cred[1] ?? 0) >>> 0, gid: (cred[2] ?? 0) >>> 0 };
      },
      processOf(pid) {
        const stat = parseLinuxStat(readFileSync(`/proc/${pid}/stat`, 'utf8'));
        let program: string | null = null;
        try {
          program = readlinkSync(`/proc/${pid}/exe`);
        } catch {
          // A process of another user, or a thread of the kernel: its program is not shown.
        }
        return {
          program,
          name: stat.name,
          ppid: stat.ppid,
          terminal: linuxTerminal(stat.ttyNr),
          startedAt: new Date(linuxBootMs() + Math.round((stat.startTicks * 1000) / perSecond)).toISOString(),
        };
      },
    },
  };
}

// --- A Mac -------------------------------------------------------------------------------------------------------

// struct proc_bsdinfo (<sys/proc_info.h>), as proc_pidinfo(PROC_PIDTBSDINFO) fills it: 136 bytes.
export const BSDINFO_BYTES = 136;

// The fields of struct proc_bsdinfo that are read: pbi_ppid (offset 16), pbi_comm (48, 16 bytes), pbi_name (64, 32
// bytes; empty where no name is registered), e_tdev (108) and pbi_start_tvsec and _tvusec (120 and 128).
export function parseBsdInfo(bytes: Uint8Array): { ppid: number; name: string; tdev: number; startedAt: string } {
  if (bytes.length < BSDINFO_BYTES) throw new Error('proc_bsdinfo is shorter than its struct');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (from: number, size: number): string => {
    const field = bytes.subarray(from, from + size);
    const end = field.indexOf(0);
    return new TextDecoder().decode(end < 0 ? field : field.subarray(0, end));
  };
  const name = text(64, 32);
  const seconds = Number(view.getBigUint64(120, true));
  const micros = Number(view.getBigUint64(128, true));
  return {
    ppid: view.getUint32(16, true),
    name: name !== '' ? name : text(48, 16),
    tdev: view.getUint32(108, true),
    startedAt: new Date(seconds * 1000 + Math.floor(micros / 1000)).toISOString(),
  };
}

// The name of a Mac's controlling terminal from its device number; null for none (NODEV). A pseudo-terminal is major 16.
export function macTerminal(dev: number): string | null {
  const d = dev >>> 0;
  if (d === 0xffffffff) return null;
  const major = (d >>> 24) & 0xff;
  const minor = d & 0xffffff;
  if (major === 16) return `/dev/ttys${String(minor).padStart(3, '0')}`;
  return `device ${major}:${minor}`;
}

function macCalls(): Native {
  let lib;
  try {
    lib = dlopen('/usr/lib/libSystem.B.dylib', {
      getpeereid: { args: [FFIType.i32, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
      getsockopt: { args: [FFIType.i32, FFIType.i32, FFIType.i32, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
      proc_pidpath: { args: [FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
      proc_pidinfo: { args: [FFIType.i32, FFIType.i32, FFIType.u64, FFIType.ptr, FFIType.i32], returns: FFIType.i32 },
    });
  } catch (error) {
    return { unavailable: `libSystem could not be opened (${message(error)})` };
  }
  const c = lib.symbols;
  return {
    calls: {
      credentials(fd) {
        const uid = new Uint32Array(1);
        const gid = new Uint32Array(1);
        if (c.getpeereid(fd, ptr(uid), ptr(gid)) !== 0) throw new Error('getpeereid failed');
        const pid = new Int32Array(1);
        const len = new Uint32Array([4]);
        // SOL_LOCAL = 0, LOCAL_PEERPID = 2.
        if (c.getsockopt(fd, 0, 2, ptr(pid), ptr(len)) !== 0) throw new Error('getsockopt(LOCAL_PEERPID) failed');
        return { uid: uid[0] ?? 0, gid: gid[0] ?? 0, pid: pid[0] ?? 0 };
      },
      processOf(pid) {
        const info = new Uint8Array(BSDINFO_BYTES);
        // PROC_PIDTBSDINFO = 3; it answers with the bytes it filled.
        if (c.proc_pidinfo(pid, 3, 0, ptr(info), BSDINFO_BYTES) !== BSDINFO_BYTES) throw new Error(`proc_pidinfo(${pid}) gave no process`);
        const bsd = parseBsdInfo(info);
        const path = new Uint8Array(4096); // PROC_PIDPATHINFO_MAXSIZE
        const n = c.proc_pidpath(pid, ptr(path), path.length);
        return {
          program: n > 0 ? new TextDecoder().decode(path.subarray(0, n)) : null,
          name: bsd.name,
          ppid: bsd.ppid,
          terminal: macTerminal(bsd.tdev),
          startedAt: bsd.startedAt,
        };
      },
    },
  };
}

// --- Reading the peer --------------------------------------------------------------------------------------------

const loaded = new Map<string, Native>();

// The native calls of this system, opened once. Another system has none, and says which it is.
export function nativeCalls(platform: string = process.platform, arch: string = process.arch): Native {
  const key = `${platform}/${arch}`;
  const known = loaded.get(key);
  if (known) return known;
  let native: Native;
  try {
    native =
      platform === 'linux' && (arch === 'x64' || arch === 'arm64')
        ? linuxCalls()
        : platform === 'darwin'
          ? macCalls()
          : { unavailable: `the process at the other end of a socket is not read on ${platform} (${arch})` };
  } catch (error) {
    native = { unavailable: `the native calls could not be made ready: ${message(error)}` };
  }
  loaded.set(key, native);
  return native;
}

// Calls that fail with `reason`: what a test fault puts in place of the system's (src/service/server.ts).
export function brokenCalls(reason: string): Native {
  const fail = (): never => {
    throw new Error(reason);
  };
  return { calls: { credentials: fail, processOf: fail } };
}

// The process at the other end of the connection whose descriptor is `fd`, and whether the service (`servicePid`, this
// process unless said otherwise) is that process or among its parents. Never throws.
export function readPeer(fd: number | undefined, o: { native?: Native; servicePid?: number } = {}): Peer {
  if (typeof fd !== 'number' || !Number.isInteger(fd) || fd < 0) return { unproven: 'Bun gave no descriptor for the connection' };
  const native = o.native ?? nativeCalls();
  if ('unavailable' in native) return { unproven: native.unavailable };
  const service = o.servicePid ?? process.pid;
  let cred: Credentials;
  try {
    cred = native.calls.credentials(fd);
  } catch (error) {
    return { unproven: `the kernel was not asked of the other end: ${message(error)}` };
  }
  // A process in another pid namespace is shown as 0: there is no process here to read.
  if (cred.pid <= 0) return { unproven: `the kernel gave no process for the other end (pid ${cred.pid}, uid ${cred.uid})` };
  let self: ProcessFacts;
  try {
    self = native.calls.processOf(cred.pid);
  } catch (error) {
    return { unproven: `the process ${cred.pid} could not be read (it may have ended): ${message(error)}` };
  }
  const parents: ProvenParent[] = [];
  const seen = new Set([cred.pid]);
  let next = self.ppid;
  while (next !== null && next > 0 && parents.length < MAX_PARENTS && !seen.has(next)) {
    seen.add(next);
    let facts: ProcessFacts;
    try {
      facts = native.calls.processOf(next);
    } catch {
      // The walk ends at a parent that cannot be read, which is named by its pid alone.
      parents.push({ pid: next, name: null, startedAt: null });
      break;
    }
    parents.push({ pid: next, name: facts.name, startedAt: facts.startedAt });
    next = facts.ppid;
  }
  return {
    uid: cred.uid,
    gid: cred.gid,
    pid: cred.pid,
    program: self.program,
    terminal: self.terminal,
    startedAt: self.startedAt,
    parents,
    fromService: cred.pid === service || parents.some((p) => p.pid === service),
  };
}
