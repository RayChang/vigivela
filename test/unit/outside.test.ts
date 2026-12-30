// What a check outside the wall needs besides the command: the environment of the owner's login shell, its turn on the
// machine, and an end to everything it started, also to what left its process group.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OneAtATime } from '../../src/core/one-at-a-time.ts';
import { loginEnvironment, outsideEnvironment, RUN_MARK, stopMarked } from '../../src/engine/outside.ts';
import { addCleanup, cleanup, isAlive, makeTempDir, waitFor } from '../helpers/harness.ts';

afterEach(cleanup);

const service = (home: string): NodeJS.ProcessEnv => ({ PATH: '/made/up/by/an/agent', HOME: home, USER: 'owner', LANG: 'C.UTF-8', SOME_KEY: 'of-the-service' });

test('the environment is the one of the login shell, whatever its files print, and nothing of the service comes along', async () => {
  const home = await makeTempDir('vgv-login-');
  writeFileSync(join(home, '.profile'), 'echo "Welcome back"\nexport DATABASE_URL=postgres://localhost/dev\nexport TWO_LINES="one\nTWO=2"\nPATH="$HOME/bin:$PATH"\nexport PATH\n');
  const env = await loginEnvironment({ shell: '/bin/sh', env: service(home) });
  assert.equal(env.DATABASE_URL, 'postgres://localhost/dev');
  assert.equal(env.TWO_LINES, 'one\nTWO=2');
  assert.equal(env.TWO, undefined);
  assert.equal(env.HOME, home);
  assert.ok(env.PATH?.startsWith(`${home}/bin:`), env.PATH);
  assert.ok(env.PATH?.split(':').includes('/usr/bin'), env.PATH);
  assert.equal(env.PATH?.includes('/made/up'), false);
  assert.deepEqual([env.SOME_KEY, env.SHLVL, env.PWD, env._], [undefined, undefined, undefined, undefined]);
  // What the run itself is given on top.
  const given = outsideEnvironment(env, 'run_1');
  assert.deepEqual([given.CI, given[RUN_MARK], given.DATABASE_URL], ['1', 'run_1', 'postgres://localhost/dev']);
});

test('a login shell that hangs or says nothing is told of, and nothing of it stays', async () => {
  const home = await makeTempDir('vgv-login-');
  const shell = join(home, 'shell');
  const write = (body: string): void => {
    writeFileSync(shell, `#!/bin/sh\n${body}\n`);
    chmodSync(shell, 0o755);
  };
  write('echo $$ > "$HOME/pid"; sleep 60');
  await assert.rejects(loginEnvironment({ shell, env: service(home), timeoutMs: 300 }), /did not answer within 0\.3 s/);
  const pid = Number(await Bun.file(join(home, 'pid')).text());
  assert.equal(isAlive(pid), false);
  write('exit 3');
  await assert.rejects(loginEnvironment({ shell, env: service(home) }), /ended with 3 and did not tell its environment/);
  await assert.rejects(loginEnvironment({ shell: join(home, 'none'), env: service(home) }), /could not be started|did not tell its environment/);
});

test('what a run left is found by its mark, also in a process group of its own; nothing else is touched', async () => {
  const started = (mark: string): number => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore', env: { ...process.env, [RUN_MARK]: mark } });
    child.unref();
    const pid = child.pid as number;
    addCleanup(async () => {
      if (isAlive(pid)) process.kill(pid, 'SIGKILL');
    });
    return pid;
  };
  const [mine, other] = [started('run_a'), started('run_ab')];
  await waitFor('both to run', async () => (isAlive(mine) && isAlive(other) ? true : undefined));
  assert.equal(await stopMarked('run_a'), true);
  assert.deepEqual([isAlive(mine), isAlive(other)], [false, true]);
  assert.equal(await stopMarked('run_a'), true, 'nothing left is an end too');
  await assert.rejects(stopMarked(''), /mark/);
});

test('one run at a time: the next begins when the one before it has ended, and one that is stopped leaves the line', async () => {
  const line = new OneAtATime();
  const order: string[] = [];
  let endFirst = (): void => {};
  const go = (): AbortSignal => new AbortController().signal;
  const first = line.within('outside', () => new Promise<void>((resolve) => (endFirst = resolve)), go());
  const second = line.within('outside', () => order.push('second'), go());
  const stopped = new AbortController();
  const third = line.within('outside', () => order.push('third'), stopped.signal).catch(() => order.push('gone'));
  const fourth = line.within('outside', () => order.push('fourth'), go());
  stopped.abort();
  await third;
  assert.deepEqual(order, ['gone'], 'the fourth does not begin because the third left');
  endFirst();
  await Promise.all([first, second, fourth]);
  assert.deepEqual(order, ['gone', 'second', 'fourth']);

  // Nor does one that asks once the last in the line has left, while the first still runs.
  const again = line.within('outside', () => new Promise<void>((resolve) => (endFirst = resolve)), go());
  const last = new AbortController();
  const left = line.within('outside', () => order.push('last'), last.signal).catch(() => order.push('left'));
  last.abort();
  await left;
  const next = line.within('outside', () => order.push('next'), go());
  await new Promise((turn) => setImmediate(turn));
  assert.deepEqual(order.slice(3), ['left'], 'the first still runs');
  endFirst();
  await Promise.all([again, next]);
  assert.deepEqual(order.slice(3), ['left', 'next']);
});
