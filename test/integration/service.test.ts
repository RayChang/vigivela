import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { afterEach, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import type { ErrorRecord, InitResult } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import type { HealthResult } from '../../src/core/protocol.ts';
import { cleanup, CLI, countRows, isAlive, makeProject, makeSandbox, runCli, startService } from '../helpers/harness.ts';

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
