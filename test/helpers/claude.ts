// Helpers for drills with the Claude Code adapter: a stand-in program takes
// the place of `claude`, so no drill uses the network, a login or a model.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import type { ConfigView } from '../../src/core/contracts.ts';
import { makeProject, makeSandbox, queryDb, runCli, startService, type CliResult, type Sandbox } from './harness.ts';
import { writeFiles, type Drill } from './orders.ts';
import { MAC, wallEnv, type Engine } from './wall.ts';

const STAND_IN = join(import.meta.dir, 'fake-claude.ts');

// A step of the renewal of the login, by the n-th renewal; see the stand-in. No field: renew when the login ran out.
export interface RenewalStep {
  // "always": renew even if the login is fresh. false: answer the unknown-model error and touch nothing.
  renew?: 'always' | false;
  // Exit 0 with a success result and usage above 0, as a renewal that reached a model would.
  reached?: true;
  // An error result with this status, and the text on standard error. For 400 the text may hold `invalid_grant`.
  failure?: { status: 401 | 403 | 400 | 429 | 503; text: string };
  // Set `ended` in the login file, then fail with 401: the status afterwards says not logged in.
  end?: true;
  // Wait this long before anything else.
  delayMs?: number;
}

// What a renewal tries while it runs, for a drill of its wall. Each path is recorded by name as `ok` or the error's code.
export interface RenewalProbe {
  // Paths to create a small file at (made with an exclusive create and removed again).
  write: string[];
  // Directories to list or files to read.
  read: string[];
  // The file in the login directory that gets the record: { write, read, rename, lockExists }.
  into: string;
}

export interface FakeScript {
  version?: string;
  auth?: Record<string, unknown>;
  // The status when ANTHROPIC_API_KEY is among the program's variables.
  authWithKey?: Record<string, unknown>;
  // The steps of each purpose; see the stand-in for how one is chosen. `negotiate`, `resolve`, `arbitrate`, `commands` and `judge` are the judging roles.
  scenarios?: { match: string; intake?: unknown[]; execute?: unknown[]; negotiate?: unknown[]; resolve?: unknown[]; arbitrate?: unknown[]; commands?: unknown[]; judge?: unknown[]; tryout?: unknown[] }[];
  // Words that a run reports it found in its standard input, arguments or variables (`markersFound` of what it saw).
  markers?: string[];
  // Where the program keeps its login. "keychain": not in a file, as the real
  // program does on a Mac; the stand-in then finds no login when it runs
  // where the keychain cannot be reached (behind a wall), and says so as the
  // real program does. "none": no login of Vigivela's own to start with, on a Mac too. Unset: in the file
  // `.credentials.json` of the program's directory.
  login?: 'keychain' | 'none';
  // Opt in to the login that runs out. The stand-in then keeps the state of its login in the file
  // `<CLAUDE_CONFIG_DIR>/.credentials.json`, a made-up JSON { fake, marker, freshUntil (epoch ms | null), ended }, which a drill
  // writes to start with. The status says logged out where the file is missing or `ended`. A run (any -p call that is not
  // a renewal) fails with 401, as a run whose login ran out does, while `freshUntil` is past. `lifetimeMs` is how long
  // a renewal makes the login last. Without this field none of that is played.
  tokens?: { lifetimeMs: number };
  // The renewal is the -p call whose model is `vigivela-renewal-not-a-model`. It is played, by the n-th renewal (counted in
  // `<CLAUDE_CONFIG_DIR>/fake-renewals.jsonl`, so the count holds behind a wall that lets the renewal write there),
  // from this list; after the list, and with `tokens` alone, the step is {}.
  renewal?: RenewalStep[];
  // How long a renewal holds the lock `<CLAUDE_CONFIG_DIR>.lock` (a directory) that it takes before it renews. Default 0.
  renewalLockHoldMs?: number;
  // What a renewal tries and records while it holds the lock.
  renewalProbe?: RenewalProbe;
  // How the program takes the tool the service offers it: it ends as one that does not know the options, or offers no tool.
  control?: 'refused' | 'no_tools';
  // The program's own sign-in (`auth login`): `fail` ends it with an error; `tryKeychain` has it try a write under the
  // home's Library/Keychains and note what it was told (a Mac drill).
  // `wait`: waits until it is broken off, writing nothing; `nothing`: ends with 0 writing nothing; `half`: writes half a login and
  // ends with 0; `marker` and `auth`: the made-up login's marker (a planted word) and the plan its login file keeps, which `auth
  // status` answers in that login's directory (see the stand-in).
  authLogin?: { fail?: boolean; tryKeychain?: boolean; wait?: boolean; interrupted?: boolean; nothing?: boolean; half?: boolean; marker?: string; auth?: Record<string, unknown> };
}

export interface FakeCall {
  kind: 'auth' | 'print' | 'login';
  purpose?: 'intake' | 'execute' | 'negotiate' | 'resolve' | 'arbitrate' | 'commands' | 'judge' | 'tryout';
  n?: number;
  argv?: string[];
  cwd?: string;
  prompt?: string;
  pid?: number;
  hasApiKey?: boolean;
  // A run that was refused because its login ran out (`tokens`): it is noted with n 0 and does not use up a step.
  stale?: boolean;
  // A digest of the marker of the login file a status or a run saw (`markerId`; null where there was none): which login the call ran on.
  marker?: string | null;
  // A sign-in (`login`): the CLAUDE_CONFIG_DIR it saw, and what its try at the keychain's folder was told.
  configDir?: string;
  keychain?: string;
}

export interface FakeClaude {
  dir: string;
  // The path the service is told the program is at.
  program: string;
  // Replace the script; the next call reads it.
  set(script: FakeScript): Promise<void>;
  // Every call so far; `prints` leaves out the status queries.
  calls(): FakeCall[];
  // The CLAUDE_CONFIG_DIR each start of the program had, one per start ("(unset)" where it had none).
  configDirs(): string[];
  // On a Mac: what lies in the process's home under Library besides Caches/bun (Bun's own transpiler cache), one path per line, over every call.
  prints(): FakeCall[];
  // The sign-ins (`auth login`) that were started, with the directory each saw.
  logins(): FakeCall[];
  // Take the program away, and put it back.
  remove(): Promise<void>;
  install(): Promise<void>;
}

// What a call's `marker` holds for a login file whose marker is `word`.
export const markerId = (word: string): string => createHash('sha256').update(word).digest('hex').slice(0, 8);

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
    configDirs: () => (existsSync(join(dir, 'config-dirs.log')) ? readFileSync(join(dir, 'config-dirs.log'), 'utf8').split('\n').filter(Boolean) : []),
    prints: () => fake.calls().filter((c) => c.kind === 'print'),
    logins: () => fake.calls().filter((c) => c.kind === 'login'),
    remove: async () => {
      await writeFile(program, '');
      await chmod(program, 0o644);
    },
    install: async () => {
      // The program names its own directory: behind a wall no variable of the service reaches it. Bun's runtime
      // transpiler cache is off: Bun 1.4 writes it under the home (~/.bun/install/cache on Linux), which the real Claude
      // Code, a compiled executable, never does, and the walls' drills check that the home holds nothing of the user's.
      await writeFile(program, `#!/bin/sh\nprintf '%s\\n' "\${CLAUDE_CONFIG_DIR-(unset)}" >> "${dir}/config-dirs.log" 2>/dev/null\nFAKE_CLAUDE_DIR="${dir}" BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 exec "${process.execPath}" "${STAND_IN}" "$@"\n`);
      await chmod(program, 0o755);
    },
  };
  await fake.set(script);
  await fake.install();
  sb.env.VIGIVELA_CLAUDE = program;
  // On a Mac the wall shows the agent its login only as a file: a stand-in whose login is a file has one, made up,
  // where the service keeps Vigivela's own login (beside its state directory, in an enclosing directory of mode 0700).
  // Not where the drill keeps the login itself (`tokens`), wants none (`login`), or names a place the service refuses
  // as not absolute: there the Mac starts as Linux does, with no login.
  const own = sb.env.VIGIVELA_CLAUDE_LOGIN_DIR ?? join(dirname(sb.stateDir), 'vigivela-claude', 'login');
  if (MAC && script.login === undefined && script.tokens === undefined && isAbsolute(own)) {
    await mkdir(own, { recursive: true });
    await chmod(dirname(own), 0o700);
    if (!existsSync(join(own, '.credentials.json'))) await writeFile(join(own, '.credentials.json'), '{"made-up":"not a login"}\n');
  }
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
  options: { choose?: boolean; wall?: 'off' | Engine; env?: Record<string, string>; settings?: string[]; billing?: string } = {},
): Promise<ClaudeDrill> {
  const sb = await makeSandbox();
  if (options.wall === 'srt') Object.assign(sb.env, wallEnv('srt', standInPaths(sb)));
  else if (options.wall === 'bwrap') Object.assign(sb.env, wallEnv('bwrap'));
  else sb.env.VIGIVELA_WALL = 'off';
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

// What one run of the program saw, as it wrote it in its answer for `{{seen}}` (see the stand-in): a walled run can write
// nowhere a drill reads, so the service's record of the role call holds it.
export interface Seen {
  purpose: string;
  argv: string[];
  cwd: string;
  entries: string[] | string;
  writeError: string | null;
  env: string[];
  stdinLength: number;
  markersFound: string[];
  stdin: string;
  stdinCut?: boolean;
}

// The runs of the judging roles of an order, in the order they were asked: each role call with what its run saw (the answer
// of a step that holds {{seen}} in `where`), its answer as the service recorded it, and its ID.
export interface RoleRun {
  callId: string;
  purpose: string;
  outcome: string | null;
  response: Record<string, unknown> | null;
  seen: Seen | null;
}

export function roleRuns(d: Pick<ClaudeDrill, 'sb'>, orderId: string): RoleRun[] {
  const rows = queryDb<{ call_id: string; purpose: string; outcome: string | null; response: string | null }>(d.sb, 'SELECT call_id, purpose, outcome, response FROM role_calls WHERE order_id = ? ORDER BY rowid', orderId);
  return rows.map((row) => {
    const response = row.response === null ? null : (JSON.parse(row.response) as Record<string, unknown>);
    // The record is the one text of the answer that parses as a JSON object with the run's arguments.
    let seen: Seen | null = null;
    const look = (value: unknown): void => {
      if (seen !== null) return;
      if (typeof value === 'string') {
        if (!value.startsWith('{"purpose"')) return;
        try {
          const parsed = JSON.parse(value) as Seen;
          if (Array.isArray(parsed.argv)) seen = parsed;
        } catch {
          // Not it.
        }
      } else if (Array.isArray(value)) value.forEach(look);
      else if (typeof value === 'object' && value !== null) Object.values(value).forEach(look);
    };
    look(response);
    return { callId: row.call_id, purpose: row.purpose, outcome: row.outcome, response, seen };
  });
}
