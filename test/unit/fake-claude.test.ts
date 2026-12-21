// The stand-in for `claude` (test/helpers/fake-claude.ts), run directly as a subprocess, as the helpers
// install it: how it plays the renewal of its login. No wall, no network, no model.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FakeScript } from '../helpers/claude.ts';

const STAND_IN = join(import.meta.dir, '..', 'helpers', 'fake-claude.ts');
const MARKER = 'marker-4f1c9e7a-not-a-real-token';
const UNKNOWN_MODEL = ['-p', '--safe-mode', '--strict-mcp-config', '--setting-sources', 'user', '--tools', '', '--no-session-persistence', '--output-format', 'json', '--model', 'vigivela-renewal-not-a-model', 'Reply with OK'];
const WORK = ['-p', '--output-format', 'stream-json', '--verbose', '--tools', 'Read,Edit', '--json-schema', '{"type":"object"}', '--model', 'sonnet'];

interface Setup {
  base: string;
  fake: string;
  login: string;
  lock: string;
  file: string;
}

const made: string[] = [];
afterEach(() => {
  for (const base of made.splice(0)) rmSync(base, { recursive: true, force: true });
});

function setup(script: FakeScript, loginFile: Record<string, unknown> | null = null): Setup {
  const base = mkdtempSync(join(tmpdir(), 'fake-claude-test-'));
  made.push(base);
  const fake = join(base, 'fake');
  const login = join(base, 'login');
  mkdirSync(fake);
  mkdirSync(login);
  // The renewals are logged only for a script that has "renewal"; these tests read the log.
  writeFileSync(join(fake, 'script.json'), JSON.stringify({ renewal: [], ...script }));
  const file = join(login, '.credentials.json');
  if (loginFile !== null) writeFileSync(file, JSON.stringify(loginFile));
  return { base, fake, login, lock: `${login}.lock`, file };
}

interface Ran {
  code: number | null;
  stdout: string;
  stderr: string;
  json: Record<string, unknown>;
  ms: number;
}

function run(s: Setup, args: string[], input = ''): Ran {
  const env: Record<string, string> = { PATH: process.env.PATH ?? '', HOME: s.base, FAKE_CLAUDE_DIR: s.fake, CLAUDE_CONFIG_DIR: s.login };
  const started = Date.now();
  const done = Bun.spawnSync([process.execPath, STAND_IN, ...args], { cwd: s.base, env, stdin: new TextEncoder().encode(input) });
  const stdout = done.stdout.toString();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(stdout) as Record<string, unknown>;
  } catch {
    // Not one object: a stream has its result on the last line; else the test looks at stdout.
    try {
      json = JSON.parse(stdout.trim().split('\n').pop() ?? '') as Record<string, unknown>;
    } catch {
      // Not JSON either.
    }
  }
  return { code: done.exitCode, stdout, stderr: done.stderr.toString(), json, ms: Date.now() - started };
}

const loginOf = (s: Setup): Record<string, unknown> => JSON.parse(readFileSync(s.file, 'utf8')) as Record<string, unknown>;
const logOf = (s: Setup): Record<string, unknown>[] =>
  existsSync(join(s.login, 'fake-renewals.jsonl'))
    ? readFileSync(join(s.login, 'fake-renewals.jsonl'), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Record<string, unknown>)
    : [];
const stale = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ fake: true, marker: MARKER, freshUntil: Date.now() - 60_000, ended: false, ...extra });
const fresh = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ fake: true, marker: MARKER, freshUntil: Date.now() + 3_600_000, ended: false, ...extra });
const tokens = { lifetimeMs: 3_600_000 };

function assertUnknownModel(r: Ran): void {
  assert.equal(r.code, 1);
  assert.equal(r.json.is_error, true);
  assert.equal(r.json.api_error_status, 404);
  assert.deepEqual(Object.values((r.json.usage ?? {}) as Record<string, number>).filter((v) => v > 0), []);
  assert.match(r.stderr, /\[claude-code:unrecognized_model\]/);
}

function assertNoMarker(s: Setup, ...runs: Ran[]): void {
  for (const r of runs) {
    assert.ok(!r.stdout.includes(MARKER));
    assert.ok(!r.stderr.includes(MARKER));
  }
  for (const name of readdirSync(s.login)) if (name !== '.credentials.json') assert.ok(!readFileSync(join(s.login, name), 'utf8').includes(MARKER), name);
  for (const name of readdirSync(s.fake)) assert.ok(!readFileSync(join(s.fake, name), 'utf8').includes(MARKER), name);
}

const scenario = { match: 'hello', intake: [{ answer: { outcome: 'done', summary: 'ok' }, edits: [{ path: 'made.txt', content: 'x' }] }] };

test('a run whose login ran out fails as a run with 401 and writes no edits', () => {
  const s = setup({ tokens, scenarios: [scenario] }, stale());
  const work = join(s.base, 'work');
  mkdirSync(work);
  const done = Bun.spawnSync([process.execPath, STAND_IN, '-p', '--output-format', 'stream-json', '--verbose', '--tools', 'Read', '--json-schema', '{"type":"object"}'], {
    cwd: work,
    env: { PATH: process.env.PATH ?? '', HOME: s.base, FAKE_CLAUDE_DIR: s.fake, CLAUDE_CONFIG_DIR: s.login },
    stdin: new TextEncoder().encode('# The request, as the person wrote it\n\nhello\n'),
  });
  const json = JSON.parse(done.stdout.toString()) as Record<string, unknown>;
  assert.equal(done.exitCode, 1);
  assert.equal(json.is_error, true);
  assert.equal(json.api_error_status, 401);
  assert.match(String(json.result), /expired/);
  assert.deepEqual(readdirSync(work), []);
  assertNoMarker(s, { code: 1, stdout: done.stdout.toString(), stderr: done.stderr.toString(), json, ms: 0 });
});

test('a run with a fresh login is played as before', () => {
  const s = setup({ tokens, scenarios: [scenario] }, fresh());
  const r = run(s, ['-p', '--output-format', 'stream-json', '--verbose', '--tools', 'Read', '--json-schema', '{"type":"object"}'], '# The request, as the person wrote it\n\nhello\n');
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(r.json.is_error, false);
  assert.deepEqual(r.json.structured_output, { outcome: 'done', summary: 'ok' });
});

test('a run with no login file, or an ended one, says the program is not logged in', () => {
  for (const file of [null, fresh({ ended: true })]) {
    const s = setup({ tokens }, file);
    const r = run(s, WORK, 'anything');
    assert.equal(r.code, 1);
    assert.match(String(r.json.result), /Not logged in/);
  }
});

test('auth status says not logged in when the login file is missing or ended, and else gives the script', () => {
  const script: FakeScript = { tokens, auth: { loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max' } };
  const missing = run(setup(script, null), ['auth', 'status', '--json']);
  assert.equal(missing.code, 1);
  assert.equal(missing.json.loggedIn, false);
  const ended = run(setup(script, fresh({ ended: true })), ['auth', 'status', '--json']);
  assert.equal(ended.code, 1);
  assert.equal(ended.json.loggedIn, false);
  const ok = run(setup(script, fresh()), ['auth', 'status', '--json']);
  assert.equal(ok.code, 0);
  assert.equal(ok.json.loggedIn, true);
  assert.equal(ok.json.subscriptionType, 'max');
});

test('a renewal of a stale login renews by a rename, keeps the marker, answers the unknown model, takes and drops the lock', () => {
  const s = setup({ tokens, renewal: [{}], renewalLockHoldMs: 0 }, stale());
  const inode = statSync(s.file).ino;
  const before = loginOf(s);
  const r = run(s, UNKNOWN_MODEL);
  assertUnknownModel(r);
  const after = loginOf(s);
  assert.equal(after.marker, MARKER);
  assert.equal(after.ended, false);
  assert.ok(Number(after.freshUntil) > Date.now() + 3_000_000);
  assert.notEqual(after.freshUntil, before.freshUntil);
  assert.notEqual(statSync(s.file).ino, inode, 'the file was replaced by a rename');
  assert.ok(!existsSync(s.lock), 'the lock was dropped');
  assert.deepEqual(readdirSync(s.login).sort(), ['.credentials.json', 'fake-renewals.jsonl']);
  const [line] = logOf(s);
  assert.equal(line?.renewed, true);
  assert.equal(line?.lockTaken, true);
  assertNoMarker(s, r);
  // The next call finds a fresh login: a run is no longer refused.
  const run2 = run(s, WORK, 'anything');
  assert.notEqual(run2.json.api_error_status, 401);
});

test('the lock is held for renewalLockHoldMs, and a lock that cannot be taken does not stop the renewal', async () => {
  const s = setup({ tokens, renewalLockHoldMs: 400 }, stale());
  const env = { PATH: process.env.PATH ?? '', HOME: s.base, FAKE_CLAUDE_DIR: s.fake, CLAUDE_CONFIG_DIR: s.login };
  const child = Bun.spawn([process.execPath, STAND_IN, ...UNKNOWN_MODEL], { env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
  const deadline = Date.now() + 5000;
  while (!existsSync(s.lock) && Date.now() < deadline) await Bun.sleep(10);
  assert.ok(existsSync(s.lock), 'the lock is seen while it is held');
  assert.equal(await child.exited, 1);
  assert.ok(!existsSync(s.lock));
  // Held by someone else: the renewal goes on without it.
  const t = setup({ tokens }, stale());
  mkdirSync(t.lock);
  const r = run(t, UNKNOWN_MODEL);
  assertUnknownModel(r);
  assert.ok(existsSync(t.lock), 'the other holder keeps its lock');
  assert.ok(Number(loginOf(t).freshUntil) > Date.now());
  assert.equal(logOf(t)[0]?.lockTaken, false);
  assert.equal(logOf(t)[0]?.renewed, true);
});

test('a renewal of a current login leaves the file as it is and answers the unknown model', () => {
  const s = setup({ tokens }, fresh());
  const text = readFileSync(s.file, 'utf8');
  const inode = statSync(s.file).ino;
  const r = run(s, UNKNOWN_MODEL);
  assertUnknownModel(r);
  assert.equal(readFileSync(s.file, 'utf8'), text);
  assert.equal(statSync(s.file).ino, inode);
  assert.ok(!existsSync(s.lock));
  assert.equal(logOf(s)[0]?.renewed, false);
  assert.equal(logOf(s)[0]?.lockTaken, false);
});

test('renew "always" renews a fresh login, and renew false leaves a stale one alone', () => {
  const s = setup({ tokens, renewal: [{ renew: 'always' }, { renew: false }] }, fresh({ freshUntil: Date.now() + 1000 }));
  const first = run(s, UNKNOWN_MODEL);
  assertUnknownModel(first);
  const renewed = Number(loginOf(s).freshUntil);
  assert.ok(renewed > Date.now() + 3_000_000);
  writeFileSync(s.file, JSON.stringify(stale()));
  const text = readFileSync(s.file, 'utf8');
  const second = run(s, UNKNOWN_MODEL);
  assertUnknownModel(second);
  assert.equal(readFileSync(s.file, 'utf8'), text);
  assert.deepEqual(
    logOf(s).map((l) => l.renewed),
    [true, false],
  );
});

test('the n-th renewal plays the n-th step, and the default plays after the list', () => {
  const s = setup({ tokens, renewal: [{ renew: false }] }, stale());
  run(s, UNKNOWN_MODEL);
  assert.ok(Number(loginOf(s).freshUntil) < Date.now());
  run(s, UNKNOWN_MODEL);
  assert.ok(Number(loginOf(s).freshUntil) > Date.now());
  assert.deepEqual(
    logOf(s).map((l) => [l.n, l.renewed]),
    [
      [1, false],
      [2, true],
    ],
  );
});

test('a renewal that reached the model exits 0 with usage above 0', () => {
  const s = setup({ tokens, renewal: [{ reached: true }] }, stale());
  const text = readFileSync(s.file, 'utf8');
  const r = run(s, UNKNOWN_MODEL);
  assert.equal(r.code, 0);
  assert.equal(r.json.is_error, false);
  const usage = r.json.usage as Record<string, number>;
  assert.ok(Object.values(usage).some((v) => v > 0));
  assert.equal(readFileSync(s.file, 'utf8'), text);
});

test('each failure status gives an error result with that status, and the text on standard error', () => {
  for (const status of [401, 403, 400, 429, 503] as const) {
    const text = status === 400 ? 'invalid_grant: the refresh token is not valid' : `refused with ${status}`;
    const s = setup({ tokens, renewal: [{ failure: { status, text } }] }, stale());
    const r = run(s, UNKNOWN_MODEL);
    assert.equal(r.code, 1, String(status));
    assert.equal(r.json.is_error, true);
    assert.equal(r.json.api_error_status, status);
    assert.equal(r.json.result, text);
    assert.ok(r.stderr.includes(text));
    assert.ok(Number(loginOf(s).freshUntil) < Date.now(), 'a failed renewal leaves the file');
    assert.equal(logOf(s)[0]?.renewed, false);
  }
});

test('end sets ended in the login file, fails with 401, and the status then says not logged in', () => {
  const s = setup({ tokens, renewal: [{ end: true }], auth: { loggedIn: true, authMethod: 'claude.ai' } }, fresh());
  const r = run(s, UNKNOWN_MODEL);
  assert.equal(r.code, 1);
  assert.equal(r.json.api_error_status, 401);
  const after = loginOf(s);
  assert.equal(after.ended, true);
  assert.equal(after.marker, MARKER);
  const status = run(s, ['auth', 'status', '--json']);
  assert.equal(status.code, 1);
  assert.equal(status.json.loggedIn, false);
  assertNoMarker(s, r, status);
});

test('delayMs delays the renewal, and the log line spans the delay', () => {
  const s = setup({ tokens, renewal: [{ delayMs: 500 }] }, fresh());
  const r = run(s, UNKNOWN_MODEL);
  assertUnknownModel(r);
  assert.ok(r.ms >= 500);
  const [line] = logOf(s);
  assert.ok(Number(line?.endedAt) - Number(line?.startedAt) >= 450);
});

test('each renewal appends one log line: times, the step, the outcome, the directory and the names of the variables', () => {
  const s = setup({ tokens, renewal: [{ failure: { status: 503, text: 'down' } }, {}] }, stale());
  run(s, UNKNOWN_MODEL);
  run(s, UNKNOWN_MODEL);
  const lines = logOf(s);
  assert.equal(lines.length, 2);
  const [a, b] = lines;
  assert.equal(a?.n, 1);
  assert.equal(b?.n, 2);
  assert.deepEqual(a?.step, { failure: { status: 503, text: 'down' } });
  assert.equal(a?.renewed, false);
  assert.equal(b?.renewed, true);
  assert.equal(b?.lockTaken, true);
  assert.equal(b?.configDir, s.login);
  assert.ok(Number(b?.endedAt) >= Number(b?.startedAt));
  assert.ok((b?.env as string[]).includes('CLAUDE_CONFIG_DIR'));
  assertNoMarker(s);
});

test('a login directory that cannot be written leaves no log line, and the renewal still answers', () => {
  const s = setup({ tokens }, stale());
  const text = readFileSync(s.file, 'utf8');
  chmodSync(s.login, 0o555);
  try {
    const r = run(s, UNKNOWN_MODEL);
    assertUnknownModel(r);
    assert.equal(readFileSync(s.file, 'utf8'), text);
    assert.deepEqual(readdirSync(s.login), ['.credentials.json']);
  } finally {
    chmodSync(s.login, 0o755);
  }
});

test('the probe file lists, by path, ok or the error code', () => {
  const probeBase = mkdtempSync(join(tmpdir(), 'fake-claude-probe-base-'));
  made.push(probeBase);
  const missingDir = join(probeBase, 'missing-dir', 'x.txt');
  const okFile = join(probeBase, 'ok.txt');
  const s = setup(
    { tokens, renewalLockHoldMs: 50, renewalProbe: { write: [okFile, missingDir], read: [probeBase, join(probeBase, 'nothing-here')], into: 'probe.json' } },
    stale(),
  );
  const r = run(s, UNKNOWN_MODEL);
  assertUnknownModel(r);
  const probe = JSON.parse(readFileSync(join(s.login, 'probe.json'), 'utf8')) as Record<string, unknown>;
  assert.deepEqual(probe.write, { [okFile]: 'ok', [missingDir]: 'ENOENT' });
  assert.deepEqual(probe.read, { [probeBase]: 'ok', [join(probeBase, 'nothing-here')]: 'ENOENT' });
  assert.equal(probe.rename, 'ok');
  assert.equal(probe.lockExists, true);
  assert.ok(!existsSync(okFile), 'a file the probe made is removed');
  assertNoMarker(s, r);
});

test('without tokens the renewal is answered as a current login does, and only the log is written to the login directory', () => {
  const s = setup({ scenarios: [{ match: 'x', tryout: [{ text: 'fine' }] }] });
  const r = run(s, UNKNOWN_MODEL, 'x');
  assertUnknownModel(r);
  assert.deepEqual(readdirSync(s.login), ['fake-renewals.jsonl']);
  assert.ok(!existsSync(s.lock));
  assert.equal(logOf(s)[0]?.renewed, false);
  // The status and a run are as before, with no login file.
  const status = run(s, ['auth', 'status', '--json']);
  assert.equal(status.json.loggedIn, true);
  const work = run(s, ['-p', '--output-format', 'stream-json', '--verbose', '--tools', 'Read', '--json-schema', '{"type":"object"}'], '# The request, as the person wrote it\n\nx\n');
  assert.equal(work.json.is_error, true);
  assert.match(String(work.json.result), /no intake step 1/);
});

test('a script with neither tokens nor renewal still gets the unknown-model answer to a renewal, and nothing is written', () => {
  const s = setup({ scenarios: [] });
  writeFileSync(join(s.fake, 'script.json'), JSON.stringify({ scenarios: [] }));
  const r = run(s, UNKNOWN_MODEL);
  assertUnknownModel(r);
  assert.deepEqual(readdirSync(s.login), []);
});

test('a step may put fields into the result as they stand ("result"), and a step without it writes the result it always did', () => {
  const extra = { modelUsage: { 'm-a': { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4 } }, num_turns: 3, duration_ms: 1200, subtype: 'error_max_turns' };
  const s = setup({ scenarios: [{ match: 'hello', intake: [{ answer: { outcome: 'done', summary: 'ok' }, result: extra }, { answer: { outcome: 'done', summary: 'ok' } }, { failure: { status: 500, text: 'x' }, result: { num_turns: 7 } }] }] });
  const ask = (): Ran => run(s, ['-p', '--output-format', 'stream-json', '--verbose', '--tools', 'Read', '--json-schema', '{"type":"object"}'], '# The request, as the person wrote it\n\nhello\n');
  const first = ask();
  assert.deepEqual([first.json.modelUsage, first.json.num_turns, first.json.duration_ms, first.json.subtype], [extra.modelUsage, 3, 1200, 'error_max_turns']);
  assert.deepEqual(first.json.structured_output, { outcome: 'done', summary: 'ok' });
  const plain = ask();
  assert.deepEqual(['modelUsage' in plain.json, 'num_turns' in plain.json, 'duration_ms' in plain.json, plain.json.subtype], [false, false, false, 'success']);
  const failed = ask();
  assert.deepEqual([failed.json.is_error, failed.json.num_turns, failed.json.api_error_status], [true, 7, 500]);
});

test('a stream call writes one JSON object per line, the planted word in every line but the last, and fails without --verbose', () => {
  const s = setup({ planted: 'plant-7', scenarios: [{ match: 'hello', execute: [{ answer: { outcome: 'done', summary: 'ok' } }] }] } as FakeScript);
  const input = '# The request, as the person wrote it\n\nhello\n';
  const r = run(s, WORK, input);
  assert.equal(r.code, 0, r.stderr);
  const lines = r.stdout.trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
  assert.deepEqual(lines.map((l) => [l.type, l.subtype]), [['system', 'init'], ['assistant', undefined], ['user', undefined], ['result', 'success']]);
  assert.deepEqual(r.stdout.trim().split('\n').map((l) => l.includes('plant-7')), [true, true, true, false]);
  assert.deepEqual(r.json.structured_output, { outcome: 'done', summary: 'ok' });
  // The default word where the script names none.
  assert.ok(run(setup({ scenarios: [{ match: 'hello', execute: [{ answer: { outcome: 'done', summary: 'ok' } }] }] }), WORK, input).stdout.includes('planted-word-default'));
  // Without --verbose it fails as the real program does.
  const bare = run(s, WORK.filter((a) => a !== '--verbose'), input);
  assert.equal(bare.code, 1);
  assert.equal(bare.stdout, '');
  assert.match(bare.stderr, /^Error: When using --print, --output-format=stream-json requires --verbose/);
  // "json" is still one object.
  const one = run(s, WORK.map((a) => (a === 'stream-json' ? 'json' : a)).filter((a) => a !== '--verbose'), input);
  assert.equal(one.stdout.trim().split('\n').length, 1);
});

test('a step may play a refusing event, an odd one, a cut-off line, or no result at all', () => {
  const event = { status: 'rejected', resetsAt: 1_800_000_000 };
  const step = (extra: Record<string, unknown>) => ({ failure: { status: 429, text: 'limit' }, ...extra });
  const s = setup({ scenarios: [{ match: 'hello', execute: [step({ limitEvent: event }), step({ limitEvent: 'odd' }), step({ cutLine: true }), step({ noResult: true })] }] });
  const input = '# The request, as the person wrote it\n\nhello\n';
  const types = (r: Ran): string[] => r.stdout.trim().split('\n').map((l) => { try { return String((JSON.parse(l) as Record<string, unknown>).type); } catch { return 'cut'; } });
  const first = run(s, WORK, input);
  assert.deepEqual(types(first), ['system', 'assistant', 'user', 'rate_limit_event', 'result']);
  assert.deepEqual(JSON.parse(first.stdout.split('\n')[3] ?? ''), { type: 'rate_limit_event', rate_limit_info: event });
  assert.equal(first.json.api_error_status, 429);
  const odd = run(s, WORK, input);
  assert.deepEqual(types(odd), ['system', 'assistant', 'user', 'rate_limit_event', 'result']);
  assert.equal(typeof (JSON.parse(odd.stdout.split('\n')[3] ?? '') as { rate_limit_info: unknown }).rate_limit_info, 'number');
  assert.deepEqual(types(run(s, WORK, input)), ['system', 'assistant', 'user', 'cut', 'result']);
  const none = run(s, WORK, input);
  assert.deepEqual(types(none), ['system', 'assistant', 'user']);
  assert.equal(none.code, 1);
  assert.ok(none.stderr.trim().length > 0 && none.stderr.length < 100);
});
