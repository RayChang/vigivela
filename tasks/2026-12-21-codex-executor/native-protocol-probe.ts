// Independent offline proof of the production parser against the pinned
// native binary. No account/control or real-model requests are made. The
// Linux fixture lives in the same network namespace. The Mac fixture needs
// exactly one otherwise-closed loopback port, granted to this probe only.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { detectWall, findProgram, type WalledCommand } from '../../src/engine/wall.ts';
import { startChild, stopGroup } from '../../src/executor/process.ts';
import { CodexProtocol, emptyObservation, runTurn } from '../../src/executor/codex-protocol.ts';
import type { AgentTools } from '../../src/executor/agent-tools.ts';
import { bridgePrefix } from '../../test/helpers/wall.ts';

const root = realpathSync(mkdtempSync('/tmp/vgv-native-'));
const grant = join(root, 'grant');
const home = join(root, 'home');
const empty = join(root, 'empty');
for (const path of [grant, home, empty]) mkdirSync(path, { mode: 0o700 });
const program = findProgram('codex', process.env.PATH);
if (!program) throw new Error('The pinned native Codex binary is absent.');
const codex = realpathSync(program);
const path = process.env.PATH;
const fixture = join(import.meta.dir, 'native-fixture.py');
const env = { PATH: path, HOME: home, CODEX_HOME: grant };
process.env.HOME = home;
const wall = await detectWall({ mode: 'srt', read: bridgePrefix(path).join(':'), hidden: [grant], path, helperDir: join(root, 'wall'), log: line => console.log(line.replaceAll(root, '<scratch>')) });
assert.equal(wall.containment.mode, 'srt');
let host: ReturnType<typeof spawn> | null = null;
let wrapped: WalledCommand | null = null;
let child: ReturnType<typeof startChild> | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
try {
  let argv = ['/usr/bin/python3', fixture, codex];
  const inherited = ['CODEX_HOME'];
  const childEnv: NodeJS.ProcessEnv = { ...env };
  let port: number | null = null;
  if (process.platform === 'darwin') {
    host = spawn('/usr/bin/python3', [fixture, '--server-only'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    port = await new Promise<number>((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error('The loopback fixture did not report its port.')), 5000);
      host!.once('error', error => { clearTimeout(deadline); reject(error); });
      host!.once('exit', () => { clearTimeout(deadline); reject(new Error('The loopback fixture exited.')); });
      host!.stdout!.once('data', chunk => { clearTimeout(deadline); resolve(Number(String(chunk).trim())); });
    });
    assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
    argv = [codex, 'app-server'];
    inherited.push('OPENAI_API_KEY', 'OPENAI_BASE_URL');
    childEnv.OPENAI_API_KEY = 'synthetic-local-fixture';
    childEnv.OPENAI_BASE_URL = 'http://127.0.0.1:' + port + '/v1';
  }
  wrapped = await wall.wrap(argv, { root: empty, source: empty, writable: false }, childEnv, { hosts: [], read: [codex, fixture, grant], write: [grant], inherit: inherited });
  if (port !== null) {
    // This is a probe-only exception to the offline profile, scoped to the
    // loopback mock's one socket. No production policy is changed.
    const args = [...wrapped.argv];
    assert.equal(args[3], 'vigivela-wall');
    assert.ok(args[5]?.includes('(deny network-outbound'));
    args[5] += `\n(allow network-outbound (remote ip "localhost:${port}"))\n`;
    wrapped = { ...wrapped, argv: args };
  }
  child = startChild(wrapped.argv, { cwd: wrapped.cwd, env: wrapped.env, duplex: true }, new Date().toISOString());
  const channel = child.channel!;
  const protocol = new CodexProtocol({
    send: message => channel.send(message),
    receive: async () => {
      const frame = await channel.receive() as Record<string, unknown>;
      console.log('received', typeof frame.method === 'string' ? frame.method : 'response', Object.hasOwn(frame, 'error') ? 'error' : 'ok');
      if (frame.id === 2 && frame.result && typeof frame.result === 'object') {
        const result = frame.result as Record<string, unknown>;
        const thread = result.thread as Record<string, unknown>;
        console.log('ack', JSON.stringify({ isolated: result.isolatedDynamicTools, ephemeral: thread?.ephemeral, version: thread?.cliVersion, provider: result.modelProvider, approval: result.approvalPolicy, environments: thread?.environments }));
      }
      return frame;
    },
    closeInput: () => channel.closeInput(),
  });
  const tools: AgentTools = {
    functions: [{ name: 'inspect_source', description: 'Return synthetic fixture evidence.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } }],
    start: async () => { throw new Error('Unused.'); },
    call: async raw => {
      assert.equal((raw as { name: string }).name, 'inspect_source');
      return { ok: true, value: { text: 'fixture-proof' } };
    },
  };
  timer = setTimeout(() => { if (child) void stopGroup(child.record, 0); }, 25_000);
  try {
    await protocol.initialize();
    const answer = await runTurn(protocol, tools, {
      instructions: 'Use the declared function only and return the fixture response.',
      brief: 'Inspect the synthetic fixture.',
      schema: { type: 'object', properties: { outcome: { type: 'string' }, summary: { type: 'string' } }, required: ['outcome', 'summary'], additionalProperties: false },
      model: 'mock-model', payer: 'subscription:plus',
    }, emptyObservation());
    assert.deepEqual(answer, { outcome: 'done', summary: 'fixture-proof' });
    channel.closeInput();
    assert.equal((await child.exited).code, 0);
    await protocol.finish();
    const requests = JSON.parse(readFileSync(join(grant, 'fixture-observations.json'), 'utf8')) as { tools: string[]; containsToolResult: boolean }[];
    assert.equal(requests.length, 2);
    assert.ok(requests.every(request => request.tools.join(',') === 'inspect_source'));
    assert.ok(requests[1]!.containsToolResult);
    console.log('native-protocol-fixture PASS');
  } catch (error) {
    await stopGroup(child.record, 0);
    console.error('native-protocol-fixture FAIL', error instanceof Error ? error.message : 'unknown', (await child.exited).stderr.slice(0, 1000).replaceAll(root, '<scratch>'));
    throw error;
  }
} finally {
  if (timer) clearTimeout(timer);
  if (child) { await stopGroup(child.record, 0); child.release(); }
  if (host) host.kill();
  wrapped?.release();
  await wall.close();
  rmSync(root, { recursive: true, force: true });
}
