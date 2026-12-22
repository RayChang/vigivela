// What the kernel says of the other end of the service's socket (src/service/peer.ts, the audit trail's slice 2): the
// uid, gid and pid of a connected pair of sockets, the program, start time and parents of that process, and what is
// recorded where the native calls fail or the system is another. The parts of a Mac that can be read without one (the
// struct of proc_pidinfo, the number of a terminal) are read here from bytes; the calls themselves run only on a Mac.
import { afterEach, expect, test } from 'bun:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { brokenCalls, linuxTerminal, macTerminal, MAX_PARENTS, nativeCalls, parseBsdInfo, parseLinuxStat, readPeer, type Native, type Peer } from '../../src/service/peer.ts';
import { addCleanup, cleanup, shortTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

type Proven = Extract<Peer, { uid: number }>;

function proven(peer: Peer): Proven {
  if ('unproven' in peer) return assert.fail(`the peer is unproven: ${peer.unproven}`);
  return peer;
}

// A socket in a directory of its own, and the peer of each connection as the listener read it when it opened, with
// the reading the test asks for.
async function listening(read: (fd: number | undefined) => Peer): Promise<{ path: string; next: () => Promise<Peer> }> {
  const path = join(await shortTempDir(), 'peer.sock');
  const seen: Peer[] = [];
  const waiting: ((peer: Peer) => void)[] = [];
  const listener = Bun.listen({
    unix: path,
    socket: {
      open(socket) {
        // Bun gives the descriptor of an accepted socket as `fd`, which its types do not declare.
        const peer = read((socket as unknown as { fd?: number }).fd);
        const take = waiting.shift();
        if (take) take(peer);
        else seen.push(peer);
      },
      // The connection is ended once the other end has written: then it has seen its connection open. Ended at once,
      // a busy machine could close it before the other end saw it open, and Bun reports that as "Failed to connect".
      data(socket) {
        socket.end();
      },
    },
  });
  addCleanup(async () => {
    listener.stop(true);
    rmSync(path, { force: true });
  });
  const next = (): Promise<Peer> => {
    const ready = seen.shift();
    return ready ? Promise.resolve(ready) : new Promise((resolve) => waiting.push(resolve));
  };
  return { path, next };
}

// A process of its own that connects to the socket, writes one byte and ends when the listener closes the connection.
function connectFrom(path: string): { pid: number; ended: Promise<number | null> } {
  const code = `await Bun.connect({ unix: ${JSON.stringify(path)}, socket: { open(s) { s.write('x'); }, data() {}, close() { process.exit(0); } } }); setTimeout(() => process.exit(3), 10000);`;
  const child = spawn(process.execPath, ['-e', code], { stdio: 'ignore' });
  addCleanup(async () => void child.kill('SIGKILL'));
  return { pid: child.pid ?? -1, ended: new Promise((resolve) => child.once('exit', (c) => resolve(c))) };
}

const supported = (process.platform === 'linux' && (process.arch === 'x64' || process.arch === 'arm64')) || process.platform === 'darwin';

test.if(supported)('the peer of a connected pair of sockets is the process at the other end: its uid, gid, pid, program, start time and parents', async () => {
  const before = Date.now();
  const { path, next } = await listening((fd) => readPeer(fd, { servicePid: process.pid }));
  const client = connectFrom(path);
  const peer = proven(await next());
  assert.equal(await client.ended, 0);
  assert.deepEqual([peer.uid, peer.gid, peer.pid], [process.getuid?.(), process.getgid?.(), client.pid]);
  assert.equal(peer.program, realpathSync(process.execPath));
  // Started by this test a moment ago: its start time is the kernel's, to its tick.
  const started = Date.parse(peer.startedAt ?? '');
  assert.ok(started >= before - 2000 && started <= Date.now() + 1000, `${peer.startedAt} is not the start of a process begun at ${new Date(before).toISOString()}`);
  // Its first parent is this test, and the walk goes on from there, each parent once.
  assert.equal(peer.parents[0]?.pid, process.pid);
  assert.equal(typeof peer.parents[0]?.name, 'string');
  assert.ok(peer.parents.length >= 1 && peer.parents.length <= MAX_PARENTS, JSON.stringify(peer.parents));
  assert.equal(new Set(peer.parents.map((p) => p.pid)).size, peer.parents.length);
  assert.ok(peer.terminal === null || typeof peer.terminal === 'string');
  // The service here is this test, which started the client: the client is one of its processes.
  assert.equal(peer.fromService, true);

  // Read for a service that is none of its parents, the same process is not the service's.
  const other = await listening((fd) => readPeer(fd, { servicePid: 2 ** 30 }));
  const second = connectFrom(other.path);
  const outside = proven(await other.next());
  await second.ended;
  assert.deepEqual([outside.pid, outside.fromService], [second.pid, false]);
});

test.if(supported)('a connection from the reading process itself is that process, and counts as the service', async () => {
  const { path, next } = await listening((fd) => readPeer(fd, { servicePid: process.pid }));
  const socket = await Bun.connect({ unix: path, socket: { open: (s) => void s.write('x'), data() {} } });
  const peer = proven(await next());
  socket.end();
  assert.deepEqual([peer.pid, peer.uid, peer.program, peer.parents[0]?.pid, peer.fromService], [process.pid, process.getuid?.(), realpathSync(process.execPath), process.ppid, true]);
});

test('where a native call fails, there is no descriptor or the system is another, the peer is unproven and says why', async () => {
  const { path, next } = await listening((fd) => readPeer(fd, { native: brokenCalls('test: the kernel did not answer') }));
  const socket = await Bun.connect({ unix: path, socket: { open: (s) => void s.write('x'), data() {} } });
  const failed = await next();
  socket.end();
  assert.ok('unproven' in failed);
  assert.match(failed.unproven, /test: the kernel did not answer/);
  // No descriptor from Bun.
  const none = readPeer(undefined, { native: { unavailable: 'unused' } });
  assert.ok('unproven' in none);
  assert.match(none.unproven, /no descriptor/);
  // Another system: nothing is called.
  const plan9 = nativeCalls('plan9', 'x64');
  assert.ok('unavailable' in plan9);
  assert.match(plan9.unavailable, /plan9/);
  const unknown = readPeer(3, { native: plan9 });
  assert.ok('unproven' in unknown);
  assert.match(unknown.unproven, /plan9/);
});

// Native calls of a made-up kernel: the credentials given, and each process as `facts` says, or an error.
function madeUp(pid: number, facts: (pid: number) => { name: string; ppid: number } | null): Native {
  return {
    calls: {
      credentials: () => ({ uid: 501, gid: 20, pid }),
      processOf: (p) => {
        const f = facts(p);
        if (f === null) throw Object.assign(new Error(`ENOENT: /proc/${p}`), { code: 'ENOENT' });
        return { program: `/bin/${f.name}`, name: f.name, ppid: f.ppid, terminal: null, startedAt: '2026-12-22T00:00:00.000Z' };
      },
    },
  };
}

test('the walk of the parents stops at 16, at a parent that cannot be read, and at the first process; a process gone before it was read is unproven', () => {
  const endless = proven(readPeer(3, { native: madeUp(100, (p) => ({ name: `p${p}`, ppid: p + 1 })), servicePid: 116 }));
  assert.equal(endless.parents.length, MAX_PARENTS);
  assert.deepEqual(endless.parents.map((p) => p.pid), Array.from({ length: MAX_PARENTS }, (_, i) => 101 + i));
  assert.equal(endless.fromService, true, 'the 16th parent is the service');
  assert.equal(proven(readPeer(3, { native: madeUp(100, (p) => ({ name: `p${p}`, ppid: p + 1 })), servicePid: 117 })).fromService, false, 'past 16 is not walked');

  const broken = proven(readPeer(3, { native: madeUp(100, (p) => (p < 102 ? { name: `p${p}`, ppid: p + 1 } : null)), servicePid: 1 }));
  assert.deepEqual(broken.parents, [
    { pid: 101, name: 'p101', startedAt: '2026-12-22T00:00:00.000Z' },
    { pid: 102, name: null, startedAt: null },
  ]);
  const first = proven(readPeer(3, { native: madeUp(100, (p) => ({ name: `p${p}`, ppid: p === 100 ? 1 : 0 })), servicePid: 1 }));
  assert.deepEqual(first.parents.map((p) => p.pid), [1]);
  assert.deepEqual([first.uid, first.gid, first.pid, first.program], [501, 20, 100, '/bin/p100']);

  const gone = readPeer(3, { native: madeUp(100, () => null) });
  assert.ok('unproven' in gone);
  assert.match(gone.unproven, /process 100 could not be read.*ENOENT/);
});

test("a process's line of /proc/<pid>/stat is read for its name, parent, terminal and start, whatever its name holds", () => {
  const line = '4242 (a (b) c) S 1 4242 4242 34816 4242 4194560 1 0 0 0 0 0 0 0 20 0 1 0 987654 1000 100 0\n';
  expect(parseLinuxStat(line)).toEqual({ name: 'a (b) c', ppid: 1, ttyNr: 34816, startTicks: 987654 });
});

test('the controlling terminal is named from its device number, on Linux and on a Mac', () => {
  const linux = (major: number, minor: number): number => (minor & 0xff) | (major << 8) | ((minor & ~0xff) << 12);
  assert.equal(linuxTerminal(0), null);
  assert.equal(linuxTerminal(linux(136, 3)), '/dev/pts/3');
  assert.equal(linuxTerminal(linux(137, 44)), '/dev/pts/300');
  assert.equal(linuxTerminal(linux(4, 1)), '/dev/tty1');
  assert.equal(linuxTerminal(linux(4, 64)), '/dev/ttyS0');
  assert.equal(linuxTerminal(linux(5, 1)), '/dev/console');
  assert.equal(linuxTerminal(linux(188, 300)), 'device 188:300');
  assert.equal(macTerminal(0xffffffff), null, 'NODEV: no terminal');
  assert.equal(macTerminal(-1), null);
  assert.equal(macTerminal((16 << 24) | 5), '/dev/ttys005');
  assert.equal(macTerminal((4 << 24) | 2), 'device 4:2');
});

test("a Mac's proc_bsdinfo is read at its offsets: the parent, the name, the terminal and the start", () => {
  const bytes = new Uint8Array(136);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, 4242, true); // pbi_ppid
  bytes.set(new TextEncoder().encode('zsh'), 48); // pbi_comm, 16 bytes
  view.setUint32(108, (16 << 24) | 2, true); // e_tdev
  view.setBigUint64(120, 1766361600n, true); // pbi_start_tvsec
  view.setBigUint64(128, 250000n, true); // pbi_start_tvusec
  assert.deepEqual(parseBsdInfo(bytes), { ppid: 4242, name: 'zsh', tdev: (16 << 24) | 2, startedAt: '2025-12-22T00:00:00.250Z' });
  // A registered name (pbi_name, 32 bytes) is preferred to the short one.
  bytes.set(new TextEncoder().encode('Terminal Helper (Long)'), 64);
  assert.equal(parseBsdInfo(bytes).name, 'Terminal Helper (Long)');
});
