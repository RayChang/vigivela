// Executor processes: stopping one stops its whole process group, and a record
// whose start time does not match the running process (a reused PID) is never
// signalled.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRunning, MAX_LINE_BYTES, startChild, startToken, stopGroup } from '../../src/executor/process.ts';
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

test('stopping a recorded process stops its group; a record with another start time is left alone', async () => {
  const dir = await makeTempDir('vgv-proc-');
  const child = startChild(['/bin/sh', '-c', 'sleep 30 & echo $! > grandchild; wait'], { cwd: dir, env: process.env }, new Date().toISOString());
  started.push(child.record.pid);
  assert.equal(child.record.pgid, child.record.pid, 'the child leads its own process group');
  assert.ok(child.record.startToken, 'the start time is recorded');
  assert.equal(child.record.executable, '/bin/sh', 'only the executable is recorded, not its arguments');
  const grandchild = await waitFor('the grandchild PID', async () => {
    const text = readFileSync(join(dir, 'grandchild'), 'utf8').trim();
    return text === '' ? undefined : Number(text);
  });

  const impostor = { ...child.record, startToken: 'not-this-process' };
  assert.equal(isRunning(impostor), false);
  assert.equal(await stopGroup(impostor), true);
  assert.ok(isRunning(child.record), 'a PID with another start time was not signalled');
  assert.equal(isRunning({ ...child.record, startToken: null }), false, 'an unconfirmed identity is not ours');

  assert.equal(await stopGroup(child.record), true);
  const exit = await child.exited;
  assert.equal(exit.signal, 'SIGTERM');
  await waitFor('the grandchild to end', async () => (startToken(grandchild) === null ? true : undefined), 5_000);
});

test('a group whose leader has exited is still stopped through its remaining members', async () => {
  const dir = await makeTempDir('vgv-proc-');
  const child = startChild(['/bin/sh', '-c', 'sleep 30 >/dev/null 2>&1 & echo $! > grandchild'], { cwd: dir, env: process.env }, new Date().toISOString());
  started.push(child.record.pid);
  const grandchild = await waitFor('the grandchild PID', async () => {
    const text = readFileSync(join(dir, 'grandchild'), 'utf8').trim();
    return text === '' ? undefined : Number(text);
  });
  await child.exited;
  assert.equal(startToken(child.record.pid), null, 'the leader has exited');
  assert.ok(isRunning(child.record), 'its group still has a running member');
  assert.ok(isRunning({ ...child.record, startToken: null }), 'also when the leader exited before its start time was read');
  assert.equal(await stopGroup(child.record), true);
  await waitFor('the grandchild to end', async () => (startToken(grandchild) === null ? true : undefined), 5_000);
  assert.equal(isRunning(child.record), false);
});

test('a command that cannot start is refused', () => {
  assert.throws(() => startChild([], { cwd: '/', env: {} }, new Date().toISOString()), /needs a command/);
});

test('a process is given its standard input in one piece and then sees its end; without one it has none', async () => {
  const dir = await makeTempDir('vgv-proc-');
  // More than a pipe holds at once, so that the write is shown to complete.
  const input = `${'a line of the request\n'.repeat(20_000)}the end\n`;
  const fed = startChild(['/bin/sh', '-c', 'wc -c; echo read'], { cwd: dir, env: process.env, stdin: input }, new Date().toISOString());
  started.push(fed.record.pid);
  const exit = await fed.exited;
  assert.equal(exit.code, 0);
  assert.equal(exit.stdout.replace(/\s+/g, ' ').trim(), `${Buffer.byteLength(input)} read`);

  // A process that ends without reading leaves an unread pipe: that is not an error of the service.
  const deaf = startChild(['/bin/sh', '-c', 'exit 3'], { cwd: dir, env: process.env, stdin: input }, new Date().toISOString());
  started.push(deaf.record.pid);
  assert.equal((await deaf.exited).code, 3);

  const none = startChild(['/bin/sh', '-c', 'cat; echo done'], { cwd: dir, env: process.env }, new Date().toISOString());
  started.push(none.record.pid);
  assert.equal((await none.exited).stdout, 'done\n', 'no input: the read ends at once');
});

test('with a line handler, standard output arrives line by line and is not kept; standard error stays apart', async () => {
  const dir = await makeTempDir('vgv-proc-');
  const lines: string[] = [];
  // Two chunks split inside the two bytes of "é"; a CRLF line; a last line with no newline.
  const script = String.raw`printf 'one\r\ntw\303'; sleep 0.2; printf '\251o\n\nlast'; echo oops >&2`;
  const child = startChild(['/bin/sh', '-c', script], { cwd: dir, env: process.env, onLine: (line) => lines.push(line) }, new Date().toISOString());
  started.push(child.record.pid);
  const exit = await child.exited;
  assert.deepEqual(lines, ['one', 'twéo', '', 'last']);
  assert.equal(exit.stdout, '', 'standard output is not kept');
  assert.equal(exit.stderr, 'oops\n', 'standard error is kept apart');
});

test('a line over the bound is dropped whole, and the lines around it arrive', async () => {
  const dir = await makeTempDir('vgv-proc-');
  const lines: string[] = [];
  const script = `echo before; head -c ${MAX_LINE_BYTES + 10} /dev/zero | tr '\\0' 'x'; echo; echo after`;
  const child = startChild(['/bin/sh', '-c', script], { cwd: dir, env: process.env, onLine: (line) => lines.push(line) }, new Date().toISOString());
  started.push(child.record.pid);
  await child.exited;
  assert.deepEqual(lines, ['before', 'after']);
});

test('a duplex child exchanges successive JSON frames and keeps stderr separate', async () => {
  const dir = await makeTempDir('vgv-proc-');
  const child = startChild(['/bin/sh', '-c', 'while IFS= read -r line; do printf "%s\\n" "$line"; done; echo done >&2'], { cwd: dir, env: process.env, duplex: true }, new Date().toISOString());
  started.push(child.record.pid);
  const channel = child.channel!;
  await channel.send({ first: '中文' });
  assert.deepEqual(await channel.receive(), { first: '中文' });
  await channel.send({ second: [1, 2] });
  assert.deepEqual(await channel.receive(), { second: [1, 2] });
  channel.closeInput();
  assert.deepEqual(await child.exited, { code: 0, signal: null, stdout: '', stderr: 'done\n' });
  await assert.rejects(channel.receive(), /output is closed/);
});

test('duplex rejects malformed, incomplete and overlong frames and stops the process', async () => {
  const dir = await makeTempDir('vgv-proc-');
  for (const [script, expected] of [
    ["printf 'not json\\n'; exec sleep 20", /invalid JSON/],
    ["printf '{' ", /incomplete JSON/],
    [`head -c ${MAX_LINE_BYTES + 1} /dev/zero | tr '\\0' x; exec sleep 20`, /frame exceeds/],
  ] as const) {
    const child = startChild(['/bin/sh', '-c', script], { cwd: dir, env: process.env, duplex: true }, new Date().toISOString());
    started.push(child.record.pid);
    await assert.rejects(child.channel!.receive(), expected);
    await child.ended;
    assert.equal(await stopGroup(child.record, 0), true);
  }
});

test('a malformed trailing frame cannot be reported as successful completion', async () => {
  const dir = await makeTempDir('vgv-proc-');
  const child = startChild(['/bin/sh', '-c', `printf '%s\\n' '{"done":true}' broken`], { cwd: dir, env: process.env, duplex: true }, new Date().toISOString());
  started.push(child.record.pid);
  await child.exited;
  const exit = await child.exited;
  assert.equal(exit.code, null);
  assert.match(exit.stderr, /invalid JSON/);
  await assert.rejects(child.channel!.receive(), /invalid JSON/);
});
