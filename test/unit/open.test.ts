// The page of a result as `vigivela open` starts it: its address in what its server writes, and that nothing of it stays
// when it is ended. In the owner's terminal: test/integration/drill-order-branch.test.ts.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runPage } from '../../src/cli/open.ts';
import { addressIn } from '../../src/project/page.ts';
import { cleanup, makeTempDir, waitFor } from '../helpers/harness.ts';

afterEach(cleanup);

test('the address of the page is found among what its server writes, and is one a browser takes', () => {
  assert.equal(addressIn('  \u001b[32m➜\u001b[39m  Local:   \u001b[36mhttp://localhost:\u001b[1m5173\u001b[22m/\u001b[39m\n'), 'http://localhost:5173/');
  assert.equal(addressIn('Serving HTTP on 0.0.0.0 port 8000 (http://0.0.0.0:8000/) ...\n'), 'http://localhost:8000/');
  assert.equal(addressIn('Listening at http://[::]:3000.\n'), 'http://localhost:3000');
  assert.equal(addressIn('https://127.0.0.1:8443/app/index.html, ready'), 'https://127.0.0.1:8443/app/index.html');
  assert.equal(addressIn('See https://vite.dev/config and http://192.0.2.4:5173/\n'), null, 'no address of this machine by that name');
  assert.equal(addressIn('Local: http://localhost:51'), null, 'the rest of the port may still come');
});

const gone = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
};

// Runs the page and hands its end; `pids` are the processes it wrote down.
async function page(command: string, graceMs?: number): Promise<{ dir: string; end: ReturnType<typeof runPage>; seen: string[]; pid: (file: string) => Promise<number> }> {
  const dir = await makeTempDir('vgv-page-');
  const seen: string[] = [];
  const end = runPage(command, dir, (address) => seen.push(address), graceMs);
  const pid = (file: string): Promise<number> =>
    waitFor(`the process of ${file}`, () => {
      try {
        return Promise.resolve(Number(readFileSync(join(dir, file), 'utf8').trim()) || undefined);
      } catch {
        return Promise.resolve(undefined);
      }
    });
  return { dir, end, seen, pid };
}

test('ended by the owner, all it started ends with it, also what does not mind being told', async () => {
  const run = await page(`(trap '' INT TERM; echo $$ > /dev/null; sh -c 'echo $$ > deaf; exec sleep 60') & echo "at http://localhost:4000/ now"; sleep 60`, 100);
  const deaf = await run.pid('deaf');
  await waitFor('the address', () => Promise.resolve(run.seen.length > 0 || undefined));
  process.emit('SIGINT', 'SIGINT');
  assert.deepEqual((await run.end).stopped, true);
  await waitFor('the process that does not listen to be gone', () => Promise.resolve(gone(deaf) || undefined));
  assert.deepEqual(run.seen, ['http://localhost:4000/'], 'told once');
  assert.equal(process.listenerCount('SIGINT'), 0, 'Ctrl+C means again what it did');
});

test('a page that ends by itself says how, and leaves nothing behind', async () => {
  const run = await page('(exec >/dev/null 2>&1; echo $$; sh -c \'echo $$ > left; exec sleep 60\') & while ! test -s left; do :; done; exit 3');
  assert.deepEqual(await run.end, { stopped: false, code: 3 });
  const left = await run.pid('left');
  await waitFor('what it left to be gone', () => Promise.resolve(gone(left) || undefined));
});

test('its input stays open: a server that ends with its input goes on', async () => {
  const run = await page('exec 3<&0; (cat <&3; echo ended > input) > /dev/null & sleep 0.2; test ! -e input && echo open > still');
  await run.end;
  assert.equal(readFileSync(join(run.dir, 'still'), 'utf8'), 'open\n');
});
