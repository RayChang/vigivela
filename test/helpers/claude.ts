// Helpers for drills with the Claude Code adapter: a stand-in program takes
// the place of `claude`, so no drill uses the network, a login or a model.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { ConfigView } from '../../src/core/contracts.ts';
import { makeProject, makeSandbox, runCli, startService, type CliResult, type Sandbox } from './harness.ts';
import { writeFiles, type Drill } from './orders.ts';
import { MAC, wallEnv } from './wall.ts';

const STAND_IN = join(import.meta.dir, 'fake-claude.ts');

export interface FakeScript {
  version?: string;
  auth?: Record<string, unknown>;
  // The status when ANTHROPIC_API_KEY is among the program's variables.
  authWithKey?: Record<string, unknown>;
  scenarios?: { match: string; intake?: unknown[]; execute?: unknown[] }[];
}

export interface FakeCall {
  kind: 'auth' | 'print';
  purpose?: 'intake' | 'execute';
  n?: number;
  argv?: string[];
  cwd?: string;
  prompt?: string;
  pid?: number;
  hasApiKey?: boolean;
}

export interface FakeClaude {
  dir: string;
  // The path the service is told the program is at.
  program: string;
  // Replace the script; the next call reads it.
  set(script: FakeScript): Promise<void>;
  // Every call so far; `prints` leaves out the status queries.
  calls(): FakeCall[];
  // On a Mac: what lies in the process's home under Library besides Caches/bun (Bun's own transpiler cache), one path per line, over every call.
  libraryExtras(): string[];
  prints(): FakeCall[];
  // Take the program away, and put it back.
  remove(): Promise<void>;
  install(): Promise<void>;
}

export const SUBSCRIPTION = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max' };
export const BILLING = 'subscription:max';

// Put the stand-in in the sandbox and point the service at it.
export async function useFakeClaude(sb: Sandbox, script: FakeScript): Promise<FakeClaude> {
  const dir = join(sb.base, 'fake-claude');
  await mkdir(dir, { recursive: true });
  const program = join(dir, 'claude');
  const fake: FakeClaude = {
    dir,
    program,
    set: (next) => writeFile(join(dir, 'script.json'), JSON.stringify(next, null, 2)),
    calls: () =>
      existsSync(join(dir, 'calls.jsonl'))
        ? readFileSync(join(dir, 'calls.jsonl'), 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((line) => JSON.parse(line) as FakeCall)
        : [],
    libraryExtras: () =>
      existsSync(join(dir, 'library-extras.txt')) ? readFileSync(join(dir, 'library-extras.txt'), 'utf8').split('\n').filter(Boolean) : [],
    prints: () => fake.calls().filter((c) => c.kind === 'print'),
    remove: async () => {
      await writeFile(program, '');
      await chmod(program, 0o644);
    },
    install: async () => {
      // The program names its own directory: behind a wall no variable of the service reaches it.
      await writeFile(program, `#!/bin/sh\nFAKE_CLAUDE_DIR="${dir}" exec "${process.execPath}" "${STAND_IN}" "$@"\n`);
      if (MAC) {
        // The same program, but not by `exec`: when it ends, the program lists what the wall's home holds under
        // Library besides Bun's transpiler cache, which Bun writes there when it runs a source file.
        const extras = join(dir, 'library-extras.txt');
        const lib = '"$HOME/Library"';
        await writeFile(
          program,
          `#!/bin/sh\nFAKE_CLAUDE_DIR="${dir}" "${process.execPath}" "${STAND_IN}" "$@"\ncode=$?\n: >> "${extras}"\nfind ${lib} ! -path ${lib} ! -path ${lib}/Caches ! -path ${lib}/Caches/bun ! -path "${'$'}HOME/Library/Caches/bun/*" >> "${extras}" 2>/dev/null\nexit $code\n`,
        );
      }
      await chmod(program, 0o755);
    },
  };
  await fake.set(script);
  await fake.install();
  sb.env.VIGIVELA_CLAUDE = program;
  return fake;
}

// What a wall must show for the stand-in to run behind it: the runtime that
// runs it, its source, and its script. The real program is one file, which
// the adapter names by itself.
export function standInPaths(sb: Sandbox): string[] {
  return [dirname(process.execPath), dirname(STAND_IN), join(sb.base, 'fake-claude')];
}

export interface ClaudeDrill extends Drill {
  fake: FakeClaude;
}

export async function config(d: Pick<Drill, 'sb' | 'project'>): Promise<ConfigView> {
  const result = await runCli(d.sb, d.project, ['config', '--json']);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  return result.json<ConfigView>();
}

export function choose(d: Pick<Drill, 'sb' | 'project'>, name: string, extra: string[] = []): Promise<CliResult> {
  return runCli(d.sb, d.project, ['config', 'executor', name, ...extra, '--json']);
}

// A registered project with the given files and a running service that finds
// the stand-in. Without `choose: false` its owner chooses Claude Code for it,
// agreeing to the billing source the stand-in reports. The wall is off unless
// `wall` says otherwise: the wall this machine has gives a process no network.
export async function setupClaude(
  script: FakeScript,
  files: Record<string, string> = {},
  options: { choose?: boolean; wall?: 'off' | 'default' | 'srt'; env?: Record<string, string>; settings?: string[]; billing?: string } = {},
): Promise<ClaudeDrill> {
  const sb = await makeSandbox();
  if (options.wall === 'srt') Object.assign(sb.env, wallEnv('srt', standInPaths(sb)));
  else if (options.wall !== 'default') sb.env.VIGIVELA_WALL = 'off';
  Object.assign(sb.env, options.env ?? {});
  const fake = await useFakeClaude(sb, script);
  const project = await makeProject(sb, 'project');
  await writeFiles(project, files);
  const service = await startService(sb);
  const init = await runCli(sb, project, ['init', '--accept-discovered', '--json']);
  assert.equal(init.code, 0, init.stdout + init.stderr);
  const d: ClaudeDrill = { sb, project, service, fake };
  if (options.choose !== false) {
    const chosen = await choose(d, 'claude-code', ['--billing', options.billing ?? BILLING, ...(options.settings ?? [])]);
    assert.equal(chosen.code, 0, chosen.stdout + chosen.stderr);
  }
  return d;
}

// The agent's answers, as the stand-in gives them.
export const proposalAnswer = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  outcome: 'proposal',
  proposal: {
    goal: 'Write the greeting file.',
    scope: null,
    constraints: [],
    deliverables: [{ path: 'greeting.txt', description: 'The greeting.' }],
    criteria: [{ id: 'A', expected: 'greeting.txt says hello', check: 'text_contains', path: 'greeting.txt', text: 'hello' }],
    stopConditions: [],
    ...overrides,
  },
});

export const doneAnswer = (summary = 'Wrote the file.'): Record<string, unknown> => ({ outcome: 'done', summary });
