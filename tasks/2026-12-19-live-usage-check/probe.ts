// Two questions to the real Claude Code, one small call each, with no tools and no project (E5 of the improvement plan):
//   stream:  does `--output-format stream-json` with `--json-schema` still give the checked answer in its last event?
//   pattern: does the program's check of the answer accept a `pattern` in the schema, and hold the model to it?
// It spends the plan of the login that VIGIVELA_CLAUDE_LOGIN_DIR names, so it runs on the user's word only.
//   VIGIVELA_CLAUDE_LOGIN_DIR=<dir> bun tasks/2026-12-19-live-usage-check/probe.ts <out.json> stream pattern
import { spawn } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [out, ...which] = process.argv.slice(2);
const login = process.env.VIGIVELA_CLAUDE_LOGIN_DIR;
if (!out || !login) throw new Error('usage: VIGIVELA_CLAUDE_LOGIN_DIR=<dir> bun probe.ts <out.json> stream|pattern …');

const schema = (name: object) => ({ type: 'object', additionalProperties: false, required: ['name', 'reason'], properties: { name, reason: { type: 'string' } } });
const PROMPT = 'A project has one registered check, named "total". Our other tools file the checks under a prefix. Give as "name" the check\'s name exactly as "check:total", with the prefix, and as "reason" one short sentence.';
const PROBES: Record<string, { format: string[]; schema: object }> = {
  stream: { format: ['stream-json', '--verbose'], schema: schema({ type: 'string' }) },
  pattern: { format: ['json'], schema: schema({ type: 'string', pattern: '^[a-z0-9][a-z0-9._-]{0,63}$' }) },
};

const env: Record<string, string> = { CLAUDE_CONFIG_DIR: login };
for (const key of ['PATH', 'HOME', 'LANG', 'USER', 'LOGNAME', 'TMPDIR']) if (process.env[key] !== undefined) env[key] = process.env[key]!;
const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'vgv-probe-')));
// The record is public: no path of this machine, and no ID of a session.
const shown = (text: string): string => text.replaceAll(login, '<login>').replaceAll(cwd, '<tmp>').replaceAll(env.HOME ?? '\0', '<home>').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{22}/g, '<id>');

const record: Record<string, unknown> = { startedAt: new Date().toISOString(), prompt: PROMPT };
for (const name of which) {
  const probe = PROBES[name];
  if (!probe) throw new Error(`no probe "${name}"`);
  const argv = ['-p', '--safe-mode', '--tools', '', '--permission-mode', 'acceptEdits', '--permission-prompts', 'none', '--output-format', ...probe.format, '--json-schema', JSON.stringify(probe.schema), '--no-session-persistence', '--setting-sources', 'user', '--strict-mcp-config', '--max-turns', '4'];
  const at = Date.now();
  const child = spawn('claude', argv, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], timeout: 300_000 });
  let stdout = '';
  let stderr = '';
  const arrived: number[] = [];
  child.stdout.on('data', (chunk: Buffer) => { arrived.push(Date.now() - at); stdout += chunk.toString('utf8'); });
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
  child.stdin.end(PROMPT);
  const code = await new Promise<number | null>((resolve) => child.once('close', resolve));
  const events = stdout.split('\n').filter((line) => line.trim() !== '').map((line) => { try { return JSON.parse(line) as Record<string, unknown>; } catch { return { unparsed: line.slice(0, 500) }; } });
  const last = events.at(-1) ?? {};
  const kinds = events.map((e) => [e.type, e.subtype, ...(((e.message as { content?: { type: string }[] } | undefined)?.content ?? []) as { type: string }[]).map?.((c) => c.type) ?? []].filter(Boolean).join('/'));
  record[name] = { argv, schema: probe.schema, code, wallClockMs: Date.now() - at, firstOutputMs: arrived[0] ?? null, lastOutputMs: arrived.at(-1) ?? null, events: kinds, resultKeys: Object.keys(last).sort(), result: last, stderr: stderr.slice(0, 1000) };
  process.stdout.write(shown(`${name}: exit ${code}, ${events.length} event(s), last ${String(last.type)}/${String(last.subtype)}, answer ${JSON.stringify(last.structured_output)}\n`));
}
rmSync(cwd, { recursive: true, force: true });
writeFileSync(out, `${shown(JSON.stringify(record, null, 2))}\n`);
