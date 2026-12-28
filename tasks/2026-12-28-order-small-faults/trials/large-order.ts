// By hand, not in the suite: a whole order in a project of 54,000 files (1.5 GB, all but two of them ignored by git, as
// installed packages are), with a scripted executor, while a client asks the service all the time. No answer may take over
// a second. A second order is cancelled while it is copied: no agent starts for it and no copy stays.
//   bun run build && bun large-order.ts [files] [KB of each]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OrderStatus } from '../../../src/core/contracts.ts';
import { cleanup, runCli } from '../../../test/helpers/harness.ts';
import { decideOk, pendingKind, proposal, serviceRpc, setup, status, submit, until } from '../../../test/helpers/orders.ts';

const [count = '54000', kb = '28'] = process.argv.slice(2);
const record = join(tmpdir(), `vigivela-large-${process.pid}.jsonl`);
const says = { id: 'A', expected: 'a.txt says two', check: { kind: 'tool', tool: 'text_contains', path: 'a.txt', text: 'two' } };
const scenario = (match: string): object => ({
  match,
  intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: 'a.txt', description: 'The text.' }], criteria: [says] }) }],
  execute: [{ respond: 'artifacts', edits: [{ path: 'a.txt', content: 'two\n' }] }],
});
const d = await setup({ record, name: 'scripted', version: '1', capabilities: ['workspace.write'], writes: 'work_copy', scenarios: [scenario('Change'), scenario('Never mind')] }, { 'a.txt': 'one\n', '.gitignore': 'node_modules/\n.vigivela/secrets/\n' });
const began = performance.now();
const s = (): string => `${((performance.now() - began) / 1000).toFixed(1).padStart(6)} s`;
const git = (...args: string[]): string => execFileSync('git', args, { cwd: d.project, encoding: 'utf8' });
git('init', '-q', '-b', 'main');
git('config', 'user.name', 'Owner');
git('config', 'user.email', 'owner@example.com');
git('add', '-A');
git('commit', '-qm', 'one');
const body = Buffer.alloc(Number(kb) * 1024, 'x');
for (let i = 0; i < Number(count); i += 1) {
  const dir = join(d.project, 'node_modules', `p${Math.floor(i / 60)}`);
  if (i % 60 === 0) mkdirSync(dir, { recursive: true });
  body.writeUInt32LE(i, 0);
  writeFileSync(join(dir, `f${i % 60}.js`), body);
}
console.log(s(), `${count} files are there`);
const init = await runCli(d.sb, d.project, ['init', '--accept-discovered', '--deliver', 'branch', '--json']);
if (init.code !== 0) throw new Error(init.stdout + init.stderr);

const slow: { at: string; ms: number }[] = [];
let asked = 0;
let worst = { ms: 0, at: '' };
let over = false;
let stage = '';
const loop = (async () => {
  while (!over) {
    const from = performance.now();
    await serviceRpc(d.sb, 'order.list', { cwd: d.project });
    const ms = performance.now() - from;
    asked += 1;
    if (ms > worst.ms) worst = { ms: Math.round(ms), at: stage };
    if (ms > 200) slow.push({ at: `${s()} ${stage}`, ms: Math.round(ms) });
    await Bun.sleep(5);
  }
})();
const place = async (request: string): Promise<string> => {
  const id = await submit(d, request);
  const p = await until(d, id, 'the proposal', pendingKind('approve_revision'), 120_000);
  await decideOk(d, 'approve', id, p.stateVersion);
  return id;
};
try {
  stage = 'first order';
  const first = await place('Change the text');
  console.log(s(), 'the first order was approved');
  let last = '';
  let now: OrderStatus = await status(d, first);
  while (now.pendingDecision === null && !['closed', 'blocked'].includes(now.state)) {
    const at = `${now.state}${now.step ? `/${now.step}` : ''}`;
    if (at !== last) console.log(s(), (last = at));
    stage = `first order, ${at}`;
    await Bun.sleep(100);
    now = await status(d, first);
  }
  console.log(s(), `the first order ended: ${now.state}, ${now.pendingDecision?.kind ?? now.outcome}`);

  stage = 'second order';
  const second = await place('Never mind');
  // Once the copy for its worker is being made.
  const copies = join(d.sb.stateDir, 'work');
  for (let i = 0; i < 1200 && !(await status(d, second).then((x) => x.state === 'running')); i += 1) await Bun.sleep(100);
  await Bun.sleep(1500);
  const holds = existsSync(copies) ? readdirSync(copies) : [];
  now = await status(d, second);
  console.log(s(), `the second order is ${now.state}; copies being made: ${holds.length}`);
  stage = 'cancel';
  await decideOk(d, 'cancel', second, now.stateVersion, 'Not wanted.');
  console.log(s(), 'cancelled');
  for (let i = 0; i < 600 && existsSync(copies) && readdirSync(copies).length > 0; i += 1) await Bun.sleep(100);
  console.log(s(), `copies left: ${existsSync(copies) ? readdirSync(copies).length : 0}`);
  const calls = readFileSync(record, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { purpose: string; request: { orderId: string } });
  console.log('work calls:', calls.filter((c) => c.purpose === 'execute').map((c) => (c.request.orderId === first ? 'first order' : 'SECOND ORDER')).join(', '));
} finally {
  over = true;
  await loop;
  console.log(`${asked} answers; the slowest took ${worst.ms} ms (${worst.at}); over 200 ms: ${slow.length === 0 ? 'none' : slow.slice(0, 12).map((x) => `${x.ms} ms at ${x.at}`).join('; ')}`);
  await cleanup();
}
process.exit(0);
