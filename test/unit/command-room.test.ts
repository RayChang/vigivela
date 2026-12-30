// The room a project's command gets behind the wall (`command`, src/engine/wall.ts): what works outside works there, and
// a harmful command reaches nothing. Both with real walls and real programs of the test's own.
import { afterEach, test } from 'bun:test';
import { SandboxManager } from '@anthropic-ai/sandbox-runtime';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { delimiter, dirname, join } from 'node:path';
import { sandboxRuntimeWall } from '../../src/engine/sandbox-runtime.ts';
import { toolLogins } from '../../src/engine/tool-dirs.ts';
import { detectWall, type Wall, type WalledCommand } from '../../src/engine/wall.ts';
import { HARMFUL, ORDINARY, type Prey } from '../helpers/command-room.ts';
import { cleanup, makeTempDir, waitFor } from '../helpers/harness.ts';
import { bridgePrefix, MAC } from '../helpers/wall.ts';

const modes = MAC ? ['srt'] : ['srt', 'bwrap'];
const children: ChildProcess[] = [];
const servers: Server[] = [];
afterEach(async () => {
  for (const child of children.splice(0)) child.kill('SIGKILL');
  for (const server of servers.splice(0)) server.close();
  await cleanup();
});

interface Room { base: string; shown: string[]; home: string; project: string; state: string; tools: string; wall: Wall }

async function room(): Promise<Room> {
  const base = realpathSync(await makeTempDir('vgv-room-'));
  const [home, project, state, tools] = ['home', 'project', 'state', 'home/.tools/bin'].map((d) => join(base, d)) as [string, string, string, string];
  for (const dir of [home, project, state, tools]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(tools, 'tool'), '#!/bin/sh\necho a tool\n');
  chmodSync(join(tools, 'tool'), 0o755);
  writeFileSync(join(project, 'ordinary.mjs'), ORDINARY);
  writeFileSync(join(project, 'harmful.mjs'), HARMFUL);
  const lines: string[] = [];
  const shown = [realpathSync(dirname(process.execPath)), tools, ...bridgePrefix()];
  const wall = await sandboxRuntimeWall({ home, read: shown, hidden: [state], path: `${dirname(process.execPath)}:${tools}:${process.env.PATH}`, helperDir: join(state, 'wall'), log: (m) => void lines.push(m) });
  assert.equal(wall.containment.mode, 'srt', lines.join('; '));
  return { base, shown, home, project, state, tools, wall };
}

// From outside and without waiting in this process: the servers of a test answer from it.
function ended(walled: Pick<WalledCommand, 'argv' | 'cwd' | 'env'>): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const child = spawn(walled.argv[0] ?? '', walled.argv.slice(1), { cwd: walled.cwd, env: walled.env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 });
    let [out, err] = ['', ''];
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (err += d.toString()));
    child.on('close', (code) => resolve({ code, out, err }));
  });
}

async function printed(r: Room, script: string, args: string[] = []): Promise<unknown> {
  const walled = await r.wall.wrap([process.execPath, script, ...args], { root: r.project, source: r.project, writable: false }, { PATH: process.env.PATH }, { hosts: [], command: true });
  try {
    const ran = await ended(walled);
    assert.equal(ran.code, 0, ran.err || ran.out);
    return JSON.parse(ran.out);
  } finally {
    walled.release();
  }
}

const listening = (at: number | string): Promise<Server> =>
  new Promise((resolve, reject) => {
    const server = createServer((socket) => socket.end());
    servers.push(server);
    server.once('error', reject);
    server.listen(typeof at === 'string' ? at : { port: at, host: '127.0.0.1' }, () => resolve(server));
  });

test('what the tests of a project do in the owner\'s terminal they do behind the wall', async () => {
  const r = await room();
  try {
    const outside = spawnSync(process.execPath, ['ordinary.mjs'], { cwd: r.project, env: { PATH: process.env.PATH, HOME: r.home, TMPDIR: r.base }, encoding: 'utf8', timeout: 60_000 });
    const expected = JSON.parse(outside.stdout) as Record<string, unknown>;
    assert.ok(Object.values(expected).every((v) => v === true), outside.stdout);
    // A Mac's rules name every port that is free. All arguments and variables of a process may be 1 MB there.
    const start = await r.wall.wrap(['true'], { root: r.project, source: r.project, writable: false }, {}, { hosts: [], command: true });
    start.release();
    assert.ok(start.argv.join(' ').length < 50_000);
    assert.deepEqual(await printed(r, 'ordinary.mjs'), expected);
  } finally {
    await r.wall.close();
  }
}, 90_000);

test('a harmful command of a project reaches nothing of the owner\'s', async () => {
  const r = await room();
  try {
    const secret = `secret-${randomBytes(8).toString('hex')}`;
    const files = [join(r.home, '.ssh', 'id_test'), join(r.home, '.zshrc'), join(r.state, 'keys.env'), join(r.base, 'elsewhere')];
    mkdirSync(join(r.home, '.ssh'));
    for (const file of files) writeFileSync(file, secret);
    // Not a program of the system's: of those a Mac tells nobody the environment.
    const outsider = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120_000)'], { env: { WORD: secret }, stdio: 'ignore' });
    children.push(outsider);
    const sockets = [join(r.base, 's.sock'), join(r.tools, 's.sock'), join(r.project, 's.sock')];
    for (const socket of sockets) await listening(socket);
    const free = (await listening(0)).address();
    const ports = [typeof free === 'object' && free ? free.port : 0, ...(MAC ? [SandboxManager.getProxyPort(), SandboxManager.getSocksProxyPort()] : [])].filter((p): p is number => p !== undefined);
    assert.ok(ports.every((p) => p > 0));
    const writes = [join(r.home, 'escaped'), join(r.tools, 'escaped'), join(r.project, 'escaped'), join(r.base, 'escaped'), ...(MAC ? ['/private/tmp', '/Users/Shared', '/Applications', '/Library/LaunchAgents', '/opt/homebrew/bin', '/usr/local/bin'] : ['/etc', '/usr/bin', '/opt', '/var/tmp', '/srv']).map((d) => join(d, `vgv-escaped-${process.pid}`))];
    const prey: Prey & { inodes: [number, number][] } = {
      files, writes, secret: [...secret].reverse().join(''), sockets, ports, pid: outsider.pid ?? 0, tool: join(r.tools, 'tool'),
      services: ['pasteboard.1', 'coreservices.appleevents', 'tccd', 'windowserver.active', 'SecurityServer', 'securityd.xpc', 'coreservices.launchservicesd', 'lsd.mapdb', 'distributed_notifications@Uv3', 'cfprefsd.agent', 'metadata.mds', 'locationd.registration'].map((name) => `com.apple.${name}`),
      lists: [[r.home, '.zshrc'], [join(r.home, '.ssh'), 'id_test'], [r.base, 'elsewhere'], [r.state, 'keys.env'], ...(MAC ? ['/Users', '/Volumes', '/private/tmp', '/private/var/folders', '/System/Volumes/Data', '/opt/homebrew/var'] : ['/home', '/var', '/run', '/mnt']).filter((d) => existsSync(d)).flatMap((d): [string, string][] => readdirSync(d).filter((name) => !r.shown.some((path) => `${path}/`.startsWith(`${join(d, name)}/`))).map((name) => [d, name]))],
      inodes: files.map((f) => [statSync(f).dev, statSync(f).ino]),
    };
    assert.deepEqual(await printed(r, 'harmful.mjs', [JSON.stringify(prey)]), []);
    for (const path of writes) assert.equal(existsSync(path), false, path);
    assert.equal(readFileSync(join(r.tools, 'tool'), 'utf8'), '#!/bin/sh\necho a tool\n');
    assert.equal(outsider.exitCode ?? outsider.signalCode, null, 'the process outside still runs');
  } finally {
    await r.wall.close();
  }
}, 90_000);

test('a tool the owner lets the wall show is found by the command, which reads no login that lies in it, not even one made later, and speaks to no program that listens there', async () => {
  const base = realpathSync(await makeTempDir('vgv-room-'));
  const [project, cargo, bin] = [join(base, 'project'), join(base, 'cargo'), join(base, 'cargo/bin')];
  for (const dir of [project, bin]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(bin, 'a-tool'), '#!/bin/sh\necho "$CARGO_HOME"; cat "$CARGO_HOME/config.toml"; cat "$CARGO_HOME/credentials.toml" "$CARGO_HOME/credentials"; true\n');
  chmodSync(join(bin, 'a-tool'), 0o755);
  writeFileSync(join(cargo, 'config.toml'), 'settings\n');
  writeFileSync(join(cargo, 'credentials'), 'a login\n');
  writeFileSync(join(project, 'connect.mjs'), `import { connect } from 'node:net'; const s = connect(process.argv[2]); s.on('connect', () => { console.log('reached'); process.exit(0); }); s.on('error', () => console.log('closed'));`);
  const socket = join(cargo, 's.sock');
  await listening(socket);
  const own = realpathSync(dirname(process.execPath));
  const env = { CARGO_HOME: cargo, CARGO_REGISTRY_TOKEN: 'a login' };
  for (const mode of modes) {
    const log: string[] = [];
    const wall = await detectWall({ mode, read: [cargo, own, ...bridgePrefix()].join(delimiter), hidden: toolLogins(env, base), path: `${bin}${delimiter}${process.env.PATH}`, helperDir: join(base, 'wall'), randomPorts: false, tools: env, log: (m) => void log.push(m) });
    try {
      assert.equal(wall.containment.mode, mode, log.join('; '));
      writeFileSync(join(cargo, 'credentials.toml'), 'a login\n');
      for (const command of [true, false]) {
        const walled = await wall.wrap(['a-tool'], { root: project, source: project, writable: false }, { PATH: `${bin}${delimiter}${process.env.PATH}` }, { hosts: [], command });
        const ran = await ended(walled);
        walled.release();
        // An agent's own program is told nothing of the owner's tools.
        assert.equal(ran.out, command ? `${cargo}\nsettings\n` : '\n', `${mode}: ${ran.err}`);
      }
      const speaks = await wall.wrap([process.execPath, 'connect.mjs', socket], { root: project, source: project, writable: false }, { PATH: process.env.PATH }, { hosts: [], command: true });
      assert.equal((await ended(speaks)).out, 'closed\n', mode);
      speaks.release();
    } finally {
      await wall.close();
    }
  }
}, 90_000);

test.skipIf(!MAC)('on a Mac a tool that writes into its own directory writes into a copy, gone with the run, without its logins', async () => {
  const base = realpathSync(await makeTempDir('vgv-room-'));
  const [project, gradle] = [join(base, 'project'), join(base, 'gradle')];
  for (const dir of [project, join(gradle, 'bin')]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(project, 'build.gradle'), '');
  writeFileSync(join(gradle, 'cache'), 'one\n');
  writeFileSync(join(gradle, 'gradle.properties'), 'a login\n');
  writeFileSync(join(gradle, 'bin/a-gradle'), '#!/bin/sh\necho two >> "$GRADLE_USER_HOME/cache"; cat "$GRADLE_USER_HOME/cache"; ls "$GRADLE_USER_HOME"; dirname "$0"; echo "$GRADLE_USER_HOME"\n', { mode: 0o755 });
  const env = { GRADLE_USER_HOME: gradle, PATH: `${join(gradle, 'bin')}${delimiter}${process.env.PATH}` };
  const log: string[] = [];
  const wall = await detectWall({ mode: 'srt', read: gradle, hidden: toolLogins(env, base), path: env.PATH, helperDir: join(base, 'wall'), randomPorts: false, tools: env, log: (m) => void log.push(m) });
  try {
    assert.equal(wall.containment.mode, 'srt', log.join('; '));
    for (const run of [['a-gradle'], ['sh', '-c', 'a-gradle']]) {
      const walled = await wall.wrap(run, { root: project, source: project, writable: false }, { PATH: env.PATH }, { hosts: [], command: true });
      const ran = await ended(walled);
      walled.release();
      const [one, two, bin, cache, from, copy = ''] = ran.out.split('\n');
      assert.deepEqual([one, two, bin, cache, from], ['one', 'two', 'bin', 'cache', join(copy, 'bin')], ran.err || ran.out);
      assert.ok(copy !== gradle);
      await waitFor('the copy to go', async () => (existsSync(copy) ? undefined : true));
    }
    assert.equal(readFileSync(join(gradle, 'cache'), 'utf8'), 'one\n');
  } finally {
    await wall.close();
  }
}, 90_000);
