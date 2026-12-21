import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import type { ErrorRecord, InitResult } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import type { HealthResult } from '../../src/core/protocol.ts';
import { cleanup, CLI, countRows, isAlive, makeProject, makeSandbox, runCli, startService, useScript, waitFor } from '../helpers/harness.ts';

type ServiceStatus = HealthResult & { running: true };

afterEach(cleanup);

test('without a service and with autostart off, commands fail with service_unavailable', async () => {
  const sb = await makeSandbox();
  const project = await makeProject(sb, 'project');
  const result = await runCli(sb, project, ['init', '--accept-discovered', '--json']);
  assert.equal(result.code, EXIT.serviceUnavailable);
  assert.equal(result.json<ErrorRecord>().error.code, 'service_unavailable');
});

test('concurrent clients autostart one service; stop and autostart again keep the project ID', async () => {
  const sb = await makeSandbox();
  const project = await makeProject(sb, 'project');

  const results = await Promise.all(
    [1, 2, 3].map(() => runCli(sb, project, ['init', '--accept-discovered', '--json'], { autostart: true })),
  );
  for (const r of results) assert.equal(r.code, 0, r.stdout + r.stderr);
  const ids = new Set(results.map((r) => r.json<InitResult>().projectId));
  assert.equal(ids.size, 1, 'every client got the same project');
  assert.equal(countRows(sb, 'projects'), 1);

  const status = await runCli(sb, project, ['service', 'status', '--json']);
  assert.equal(status.code, 0);
  const firstPid = status.json<ServiceStatus>().pid;
  assert.ok(isAlive(firstPid));

  const stopped = await runCli(sb, project, ['service', 'stop', '--json']);
  assert.equal(stopped.code, 0, stopped.stderr);
  assert.equal((await runCli(sb, project, ['service', 'status', '--json'])).code, EXIT.serviceUnavailable);

  const again = await runCli(sb, project, ['init', '--accept-discovered', '--json'], { autostart: true });
  assert.equal(again.code, 0, again.stderr);
  assert.deepEqual(ids, new Set([again.json<InitResult>().projectId]));
  const secondPid = (await runCli(sb, project, ['service', 'status', '--json'])).json<ServiceStatus>().pid;
  assert.notEqual(secondPid, firstPid);
});

test('a second service for the same state directory exits with code 7', async () => {
  const sb = await makeSandbox();
  const first = await startService(sb);
  const second = spawn(CLI, ['service', 'run'], { env: sb.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  second.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
  const code = await new Promise<number | null>((resolve) => second.once('exit', resolve));
  assert.equal(code, EXIT.alreadyRunning);
  assert.match(stderr, /already holds/);
  const status = await runCli(sb, sb.base, ['service', 'status', '--json']);
  assert.equal(status.json<ServiceStatus>().pid, first.pid);
});

test('a database from a newer build is refused before anything is written', async () => {
  const sb = await makeSandbox();
  await mkdir(sb.stateDir, { recursive: true, mode: 0o700 });
  const seed = new Database(sb.dbPath);
  seed.run('PRAGMA user_version = 99');
  seed.close();

  const result = spawn(CLI, ['service', 'run'], { env: sb.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  result.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
  const code = await new Promise<number | null>((resolve) => result.once('exit', resolve));
  assert.equal(code, EXIT.failure);
  assert.match(stderr, /migration version 99/);

  const db = new Database(sb.dbPath, { readonly: true });
  try {
    assert.deepEqual(db.query('PRAGMA user_version').get(), { user_version: 99 });
    assert.deepEqual(db.query('PRAGMA journal_mode').get(), { journal_mode: 'delete' });
    assert.deepEqual(db.query('SELECT count(*) AS n FROM sqlite_schema').get(), { n: 0 });
  } finally {
    db.close();
  }
});

test('service unit runs the compiled executable itself', async () => {
  const sb = await makeSandbox();
  const result = await runCli(sb, sb.base, ['service', 'unit']);
  assert.equal(result.code, 0);
  assert.ok(result.stdout.includes(`ExecStart=${CLI} service run\n`), result.stdout);
  assert.match(result.stdout, /^Restart=on-failure$/m);
  assert.match(result.stdout, /^RestartPreventExitStatus=7$/m);
  assert.match(result.stdout, /^WantedBy=default.target$/m);
});

// The bound is 300 bytes instead of 10 MiB (src/core/test-times.ts): the drill waits for the cuts, not for a log to grow.
test('a service started by the CLI cuts its log at the bound; one whose standard error is not service.log cuts nothing', async () => {
  const sb = await makeSandbox();
  await useScript(sb, { scenarios: [] });
  sb.env.VIGIVELA_TEST_TIMES = 'log_cut_bytes=300';
  const project = await makeProject(sb, 'project');
  const log = join(sb.stateDir, 'service.log');

  const started = await runCli(sb, project, ['init', '--accept-discovered', '--json'], { autostart: true });
  assert.equal(started.code, 0, started.stderr);
  const stopped = await runCli(sb, project, ['service', 'stop', '--json']);
  assert.equal(stopped.code, 0, stopped.stderr);
  await waitFor('the service to write its last line', async () => (readFileSync(log, 'utf8').includes('service stopped') ? true : undefined));

  assert.ok(existsSync(`${log}.1`), 'a cut was made');
  assert.equal(existsSync(`${log}.5`), false, 'no more than four older files');
  const all = [log, ...[1, 2, 3, 4].map((n) => `${log}.${n}`)].filter(existsSync).map((p) => readFileSync(p, 'utf8'));
  for (const text of all) {
    assert.ok(text.split('\n').filter(Boolean).every((l) => /^\d{4}-\d\d-\d\dT/.test(l) || l.startsWith('{"event":"ready"')), `a line is whole (the ready line of stdout is the only one without a time): ${text}`);
  }
  assert.ok(statSync(log).size < 300 + 400, 'service.log is not the whole log');
  assert.ok(readFileSync(log, 'utf8').includes('service stopped'), 'the last line is in service.log');

  // The same service with its standard error a pipe: nothing is cut, nothing is written to service.log.
  const before = [1, 2, 3, 4].map((n) => `${log}.${n}`).concat(log).filter(existsSync).map((p) => [p, readFileSync(p, 'utf8')]);
  const piped = await startService(sb);
  await piped.stop();
  await piped.exited;
  assert.match(piped.log(), /listening on/);
  assert.match(piped.log(), /service stopped/);
  assert.deepEqual([1, 2, 3, 4].map((n) => `${log}.${n}`).concat(log).filter(existsSync).map((p) => [p, readFileSync(p, 'utf8')]), before, 'the files of the log were not touched');
});
