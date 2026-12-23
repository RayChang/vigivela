// Running a check command: the exit status is the result, the output is hashed
// and only its end is kept, the time limit and a stop end the whole process
// group, and the command's environment holds only the listed variables.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkEnvironment, OUTPUT_TAIL_CHARS, runCommand, type CommandOptions, type CommandResult } from '../../src/engine/command.ts';
import { startToken, type ProcessRecord } from '../../src/executor/process.ts';
import { cleanup, makeTempDir, waitFor } from '../helpers/harness.ts';

const started: number[] = [];
afterEach(async () => {
  for (const pid of started.splice(0)) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {}
  }
  await cleanup();
});

function options(cwd: string, overrides: Partial<CommandOptions> = {}): CommandOptions {
  return {
    cwd,
    env: checkEnvironment(process.env),
    timeoutMs: 20_000,
    signal: new AbortController().signal,
    startedAt: new Date().toISOString(),
    onStart: (record) => void started.push(record.pid),
    ...overrides,
  };
}

function ended(result: CommandResult): Extract<CommandResult, { kind: 'ended' }> {
  assert.equal(result.kind, 'ended');
  if (result.kind !== 'ended') throw new Error('unreachable');
  return result;
}

const sha = (text: string | Buffer): string => `sha256:${createHash('sha256').update(text).digest('hex')}`;

async function pidIn(path: string): Promise<number> {
  return waitFor(`a PID in ${path}`, async () => {
    const text = readFileSync(path, 'utf8').trim();
    return text === '' ? undefined : Number(text);
  });
}

test('the exit status is the result, and both output streams are hashed together', async () => {
  const dir = await makeTempDir('vgv-cmd-');
  const pass = ended(await runCommand(['sh', '-c', 'echo out; pwd'], options(dir)));
  assert.equal(pass.exitCode, 0);
  assert.equal(pass.signal, null);
  assert.equal(pass.timedOut, false);
  assert.equal(pass.stopped, false);
  assert.equal(pass.groupGone, true);
  assert.equal(pass.outputTail, `out\n${dir}\n`, 'it runs in the given directory');
  assert.equal(pass.outputBytes, Buffer.byteLength(pass.outputTail));
  assert.equal(pass.outputDigest, sha(pass.outputTail));

  // Standard error is output too. The two streams are separate pipes, so only
  // what each carried is fixed, not the order between them.
  const both = ended(await runCommand(['sh', '-c', 'echo to-out; echo to-err >&2'], options(dir)));
  assert.deepEqual(both.outputTail.trim().split('\n').sort(), ['to-err', 'to-out']);
  assert.equal(both.outputBytes, 14);
  assert.equal(both.outputDigest, sha(both.outputTail));

  const fail = ended(await runCommand(['sh', '-c', 'exit 7'], options(dir)));
  assert.equal(fail.exitCode, 7);
  assert.equal(fail.outputBytes, 0);
  assert.equal(fail.outputTail, '');
  assert.equal(fail.outputDigest, sha(''));
});

test('only the end of a long output is kept, and the digest covers all of it', async () => {
  const dir = await makeTempDir('vgv-cmd-');
  // 2,000 lines of 1,000 bytes, then a last line with multi-byte characters.
  const result = ended(await runCommand(['sh', '-c', 'i=0; while [ $i -lt 2000 ]; do printf "%0999d\\n" 0; i=$((i+1)); done; printf "最後一行\\n"'], options(dir)));
  const whole = Buffer.concat([Buffer.from(`${'0'.repeat(999)}\n`.repeat(2000)), Buffer.from('最後一行\n')]);
  assert.equal(result.exitCode, 0);
  assert.equal(result.outputBytes, whole.length);
  assert.equal(result.outputDigest, sha(whole));
  assert.equal(result.outputTail.length, OUTPUT_TAIL_CHARS);
  assert.ok(result.outputTail.endsWith('最後一行\n'));
  assert.equal(result.outputTail.includes('�'), false, 'no character is cut in half');
  // A caller may ask for more of it.
  const more = ended(await runCommand(['seq', '1', '10000'], { ...options(dir), tailChars: 16_000 }));
  assert.deepEqual([more.outputTail.length, more.outputTail.endsWith('\n9999\n10000\n'), more.outputCut, result.outputCut], [16_000, true, true, true]);
  // Whether something is missing is told of output that is no text too.
  const junk = async (bytes: number) => ended(await runCommand(['sh', '-c', `head -c ${bytes} /dev/zero | tr '\\0' '\\377'`], options(dir)));
  const [long, short] = [await junk(20_000), await junk(100)];
  assert.deepEqual([long.outputTail.length, long.outputCut, short.outputTail.length, short.outputCut], [OUTPUT_TAIL_CHARS, true, 100, false]);
});

test('a command that runs past its time limit is stopped with everything it started', async () => {
  const dir = await makeTempDir('vgv-cmd-');
  const result = ended(await runCommand(['sh', '-c', 'sleep 30 & echo $! > child; echo waiting; wait'], options(dir, { timeoutMs: 300 })));
  assert.equal(result.timedOut, true);
  assert.equal(result.stopped, false);
  assert.equal(result.exitCode, null);
  assert.equal(result.groupGone, true);
  assert.equal(result.outputTail, 'waiting\n');
  assert.ok(result.durationMs >= 300);
  assert.equal(startToken(await pidIn(join(dir, 'child'))), null, 'the process it started is gone');
});

test('a process the command leaves behind is stopped when the command ends', async () => {
  const dir = await makeTempDir('vgv-cmd-');
  const result = ended(await runCommand(['sh', '-c', 'sleep 30 >/dev/null 2>&1 & echo $! > child'], options(dir)));
  assert.equal(result.exitCode, 0);
  assert.equal(result.groupGone, true);
  assert.equal(startToken(await pidIn(join(dir, 'child'))), null);
});

test('a run ends when the command ends, also when a process it left behind holds its output', async () => {
  const dir = await makeTempDir('vgv-cmd-');
  // The sleep inherits the output pipe. The run does not wait for the time limit:
  // the command's exit status is the result, and what it left is stopped.
  const result = ended(await runCommand(['sh', '-c', 'sleep 30 & echo $! > child; echo done'], options(dir)));
  assert.deepEqual([result.exitCode, result.timedOut, result.stopped, result.groupGone, result.outputOpen], [0, false, false, true, false]);
  assert.equal(result.outputTail, 'done\n');
  assert.ok(result.durationMs < 10_000, `the run took ${result.durationMs} ms`);
  assert.equal(startToken(await pidIn(join(dir, 'child'))), null, 'the process it left is gone');
});

test('a process that left the group cannot hold a run open', async () => {
  const dir = await makeTempDir('vgv-cmd-');
  // A daemon: started in a session of its own, with the command's output.
  const daemon =
    "const c = require('node:child_process').spawn('sleep', ['30'], { detached: true, stdio: ['ignore', 'inherit', 'inherit'] });" +
    "require('node:fs').writeFileSync('child', String(c.pid)); console.log('started'); c.unref();";
  let stray: number | null = null;
  try {
    const began = Date.now();
    const result = ended(await runCommand([process.execPath, '-e', daemon], options(dir)));
    stray = await pidIn(join(dir, 'child'));
    // The exit status stands, and the run neither waits for the daemon nor for the time limit.
    assert.deepEqual([result.exitCode, result.timedOut, result.stopped, result.groupGone], [0, false, false, true]);
    assert.equal(result.outputOpen, true, 'the result says that the output was still open');
    assert.equal(result.outputTail, 'started\n');
    assert.ok(Date.now() - began < 15_000, 'the run returned long before the time limit');
    // Out of reach: it is in no group the service knows.
    assert.notEqual(startToken(stray), null, 'the daemon was not stopped');
  } finally {
    if (stray !== null) {
      try {
        process.kill(stray, 'SIGKILL');
      } catch {}
    }
  }
});

test('stopping the run stops the command; such a run is not a timeout', async () => {
  const dir = await makeTempDir('vgv-cmd-');
  const controller = new AbortController();
  let record: ProcessRecord | undefined;
  const running = runCommand(['sh', '-c', 'echo $$ > pid; sleep 30 & echo $! > child; wait'], options(dir, { signal: controller.signal, onStart: (r) => (record = r) }));
  const child = await pidIn(join(dir, 'child'));
  controller.abort();
  const result = ended(await running);
  assert.equal(result.stopped, true);
  assert.equal(result.timedOut, false);
  assert.equal(result.groupGone, true);
  assert.equal(record?.pid, await pidIn(join(dir, 'pid')));
  assert.equal(record?.executable, 'sh', 'the record names the program, not its arguments');
  assert.equal(startToken(child), null);

  // A signal that is already aborted stops the command as soon as it starts.
  const aborted = new AbortController();
  aborted.abort();
  const never = ended(await runCommand(['sleep', '30'], options(dir, { signal: aborted.signal })));
  assert.equal(never.stopped, true);
});

test('a program that cannot be started is reported, not thrown', async () => {
  const dir = await makeTempDir('vgv-cmd-');
  let recorded = 0;
  const result = await runCommand(['./no-such-program'], options(dir, { onStart: () => void recorded++ }));
  assert.equal(result.kind, 'not_started');
  assert.equal(recorded, 0);
});

test('a command that could not be recorded is stopped at once', async () => {
  const dir = await makeTempDir('vgv-cmd-');
  let pid = 0;
  await assert.rejects(
    runCommand(['sleep', '30'], options(dir, { onStart: (r) => { pid = r.pid; throw new Error('the database is gone'); } })),
    /the database is gone/,
  );
  assert.equal(startToken(pid), null);
});

test('the environment of a check holds the listed variables and nothing else', () => {
  const env = checkEnvironment({
    PATH: '/usr/bin',
    HOME: '/home/someone',
    USER: 'someone',
    LOGNAME: 'someone',
    LANG: 'C.UTF-8',
    LANGUAGE: 'en',
    LC_ALL: 'C',
    LC_TIME: 'C',
    TZ: 'UTC',
    TMPDIR: '/tmp',
    ANTHROPIC_API_KEY: 'sk-secret',
    AWS_SECRET_ACCESS_KEY: 'secret',
    GITHUB_TOKEN: 'ghp_secret',
    VIGIVELA_STATE_DIR: '/state',
    SSH_AUTH_SOCK: '/run/agent.sock',
    PATHEXT: 'x',
    HOME_SECRET: 'x',
    LD_PRELOAD: '/tmp/evil.so',
    NODE_OPTIONS: '--require /tmp/evil.js',
    UNSET: undefined,
  });
  assert.deepEqual(Object.keys(env).sort(), ['HOME', 'LANG', 'LANGUAGE', 'LC_ALL', 'LC_TIME', 'LOGNAME', 'PATH', 'TMPDIR', 'TZ', 'USER']);
  assert.equal(env.PATH, '/usr/bin');
});
