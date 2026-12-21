// The service cuts its own log at a bound (spec of the audit trail, section 8): copy to service.log.1, shift the older
// ones up to .4, truncate; only where its standard error is that file; a failure never stops it.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LOG_CUT_BYTES, LOG_KEPT, cutLog, isLogFile, logCutBytes, serviceLog } from '../../src/service/log-file.ts';

const dirs: string[] = [];
const fds: number[] = [];
afterEach(() => {
  for (const fd of fds.splice(0)) closeSync(fd);
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'vgv-log-'));
  dirs.push(d);
  return d;
};
const append = (path: string): number => {
  const fd = openSync(path, 'a', 0o600);
  fds.push(fd);
  return fd;
};
const read = (path: string): string => readFileSync(path, 'utf8');

test('the bound is 10 MiB, and a drill may set it', () => {
  assert.equal(LOG_CUT_BYTES, 10 * 1024 * 1024);
  assert.equal(logCutBytes({}), LOG_CUT_BYTES);
  assert.equal(logCutBytes({ VIGIVELA_TEST_TIMES: 'log_cut_bytes=300' }), LOG_CUT_BYTES, 'only with the scripted test executor');
  assert.equal(logCutBytes({ VIGIVELA_TEST_EXECUTOR: 'x', VIGIVELA_TEST_TIMES: 'log_cut_bytes=300' }), 300);
});

test('cutLog shifts the older copies, drops the oldest, and leaves the file empty', () => {
  const path = join(tmp(), 'service.log');
  writeFileSync(path, 'new\n');
  writeFileSync(`${path}.1`, 'one\n');
  writeFileSync(`${path}.2`, 'two\n');
  writeFileSync(`${path}.3`, 'three\n');
  writeFileSync(`${path}.4`, 'four\n');
  const fd = append(path);
  cutLog(path, fd);
  assert.equal(LOG_KEPT, 4);
  assert.equal(read(path), '');
  assert.deepEqual([1, 2, 3, 4].map((n) => read(`${path}.${n}`)), ['new\n', 'one\n', 'two\n', 'three\n']);
  assert.equal(existsSync(`${path}.5`), false);
});

test('isLogFile tells the log from another file by device and inode', () => {
  const d = tmp();
  const log = join(d, 'service.log');
  const other = join(d, 'other.log');
  const logFd = append(log);
  const otherFd = append(other);
  assert.equal(isLogFile(logFd, log), true);
  assert.equal(isLogFile(otherFd, log), false);
  assert.equal(isLogFile(logFd, join(d, 'missing.log')), false);
  assert.equal(isLogFile(9999, log), false);
});

test('the log is cut between two lines once it passes the bound, and every line is whole', () => {
  const path = join(tmp(), 'service.log');
  const fd = append(path);
  const lines: string[] = [];
  const log = serviceLog({ logPath: path, fd, bound: 100, write: (line) => void writeFileSync(fd, line) });
  for (let i = 0; i < 12; i++) log(`line ${i} ${'x'.repeat(20)}`);
  const files = readdirSync(join(path, '..')).sort();
  assert.deepEqual(files, ['service.log', 'service.log.1', 'service.log.2', 'service.log.3', 'service.log.4']);
  for (const name of files) {
    const text = read(join(path, '..', name));
    for (const l of text.split('\n').filter(Boolean)) lines.push(l);
    assert.ok(text === '' || text.endsWith('\n'), name);
    assert.ok(text.split('\n').filter(Boolean).every((l) => /^\d{4}-\d\d-\d\dT[\d:.]+Z line \d+ x{20}$/.test(l)), `${name}: ${text}`);
  }
  assert.ok(lines.some((l) => l.includes('line 11 ')), 'the last line was not lost');
  assert.ok(read(path).includes('line 11 '), 'the last line is in service.log');
});

test('a standard error that is not the log cuts nothing', () => {
  const d = tmp();
  const path = join(d, 'service.log');
  writeFileSync(path, 'x'.repeat(500));
  // The file standing in for the journal is already past the bound, so only the check of which file it is can hold the cut back.
  writeFileSync(join(d, 'journal'), 'y'.repeat(200));
  const otherFd = append(join(d, 'journal'));
  const written: string[] = [];
  const log = serviceLog({ logPath: path, fd: otherFd, bound: 10, write: (line) => void written.push(line) });
  for (let i = 0; i < 5; i++) log(`line ${i}`);
  assert.equal(written.length, 5);
  assert.equal(read(path).length, 500);
  assert.equal(existsSync(`${path}.1`), false);
});

test('a failure to cut is logged once and the line is not lost', () => {
  const d = tmp();
  const path = join(d, 'service.log');
  const fd = append(path);
  writeFileSync(path, 'x'.repeat(400));
  // A directory stands where the first copy goes, so that the shift fails.
  mkdirSync(`${path}.4`);
  writeFileSync(join(`${path}.4`, 'keep'), '');
  const written: string[] = [];
  const log = serviceLog({ logPath: path, fd, bound: 100, write: (line) => void written.push(line) });
  log('first');
  log('second');
  assert.equal(written.length, 3, written.join(''));
  assert.match(written[0]!, /could not cut the log/);
  assert.match(written[1]!, / first\n$/);
  assert.match(written[2]!, / second\n$/);
});
