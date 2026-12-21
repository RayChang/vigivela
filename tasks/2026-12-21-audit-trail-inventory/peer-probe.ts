// What a server learns of the other end of a Unix socket under Bun, for section 2 of spec.md.
//
//   bun run tasks/2026-12-21-audit-trail-inventory/peer-probe.ts
//   bun build --compile tasks/2026-12-21-audit-trail-inventory/peer-probe.ts --outfile <scratch>/peer-probe && <scratch>/peer-probe
//
// It needs no network, no key and no coding agent, and leaves nothing behind but a directory under the system's
// temporary directory. It prints one JSON line per way of listening. A client process is started for each, so that
// its pid differs from the server's. Tried on a Mac on 2026-12-21 (Bun 1.4.5); not yet on Linux.
import { dlopen, FFIType, ptr } from 'bun:ffi';
import { mkdtempSync, readFileSync, readlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const darwin = process.platform === 'darwin';
const symbols = darwin
  ? {
      getpeereid: { args: [FFIType.i32, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
      getsockopt: { args: [FFIType.i32, FFIType.i32, FFIType.i32, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
      proc_pidpath: { args: [FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
    }
  : { getsockopt: { args: [FFIType.i32, FFIType.i32, FFIType.i32, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 } };
// The two sets of symbols have different shapes; a probe calls them by name.
const c = dlopen(darwin ? '/usr/lib/libSystem.B.dylib' : 'libc.so.6', symbols).symbols as unknown as Record<string, (...args: unknown[]) => number>;

// The kernel's word on the other end: uid, gid and pid.
function peerOf(fd: number): { rc: number; uid: number; gid: number; pid: number } {
  if (darwin) {
    const uid = new Uint32Array(1);
    const gid = new Uint32Array(1);
    const pid = new Int32Array(1);
    const len = new Uint32Array([4]);
    const rc = c.getpeereid!(fd, ptr(uid), ptr(gid));
    const rc2 = c.getsockopt!(fd, 0 /* SOL_LOCAL */, 2 /* LOCAL_PEERPID */, ptr(pid), ptr(len));
    return { rc: rc || rc2, uid: uid[0]!, gid: gid[0]!, pid: pid[0]! };
  }
  const cred = new Int32Array(3); // struct ucred { pid, uid, gid }
  const len = new Uint32Array([12]);
  const rc = c.getsockopt!(fd, 1 /* SOL_SOCKET */, 17 /* SO_PEERCRED */, ptr(cred), ptr(len));
  return { rc, pid: cred[0]!, uid: cred[1]!, gid: cred[2]! };
}

// The program of a pid, by its name only, and its parent.
function processOf(pid: number): { program: string | null; parent: number | null } {
  if (darwin) {
    const buf = new Uint8Array(4096);
    const n = c.proc_pidpath!(pid, ptr(buf), buf.length);
    const ps = Bun.spawnSync(['ps', '-o', 'ppid=', '-p', String(pid)]).stdout.toString().trim();
    return { program: n > 0 ? basename(new TextDecoder().decode(buf.subarray(0, n))) : null, parent: ps === '' ? null : Number(ps) };
  }
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const parent = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
    return { program: basename(readlinkSync(`/proc/${pid}/exe`)), parent };
  } catch {
    return { program: null, parent: null };
  }
}

const dir = mkdtempSync(join(tmpdir(), 'peer-probe-'));
const clientOf = (path: string, http: boolean) =>
  Bun.spawn(['/bin/sh', '-c', http ? `exec curl -s --unix-socket '${path}' http://localhost/ >/dev/null` : `exec nc -U '${path}' </dev/null`]);
const report = (way: string, facts: unknown) => console.log(JSON.stringify({ way, serverPid: process.pid, ...(facts as object) }));

// 1. Bun.serve on a Unix socket: what the service uses today.
{
  const path = join(dir, 'serve.sock');
  const seen = Promise.withResolvers<unknown>();
  const server = Bun.serve({
    unix: path,
    fetch(req, srv) {
      seen.resolve({ requestIP: srv.requestIP(req), fd: (req as unknown as { fd?: unknown }).fd ?? null });
      return new Response('ok');
    },
  });
  const client = clientOf(path, true);
  report('Bun.serve', { clientPid: client.pid, ...((await Promise.race([seen.promise, Bun.sleep(3000).then(() => ({ timeout: true }))])) as object) });
  await client.exited;
  server.stop(true);
}

// 2. Bun.listen on a Unix socket: the socket's descriptor, then the kernel.
{
  const path = join(dir, 'listen.sock');
  const seen = Promise.withResolvers<unknown>();
  const listener = Bun.listen({
    unix: path,
    socket: {
      open(socket) {
        const fd = (socket as unknown as { fd?: number }).fd;
        if (typeof fd !== 'number') return seen.resolve({ fd: null });
        const peer = peerOf(fd);
        seen.resolve({ fd, ...peer, ...processOf(peer.pid) });
      },
      data() {},
    },
  });
  const client = clientOf(path, false);
  report('Bun.listen', { clientPid: client.pid, ...((await Promise.race([seen.promise, Bun.sleep(3000).then(() => ({ timeout: true }))])) as object) });
  client.kill();
  listener.stop(true);
}
