// Helpers for the phase 2 drills: a project driven by the scripted test
// executor through the real CLI and service.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { SCHEMA_VERSION, type ChecksView, type DecisionResult, type ErrorRecord, type OrderStatus, type PolicyView, type ReportView, type SubmissionResult } from '../../src/core/contracts.ts';
import { httpStatusFor, isErrorCode } from '../../src/core/errors.ts';
import { PROTOCOL_VERSION } from '../../src/core/protocol.ts';
import { makeProject, makeSandbox, runCli, startService, useScript, waitFor, type CliResult, type Sandbox, type ServiceHandle } from './harness.ts';

export interface Drill {
  sb: Sandbox;
  project: string;
  service: ServiceHandle;
}

// A work order proposal for the scripted executor. Criteria default to one
// file_exists check on the first deliverable.
export function proposal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    goal: 'Write the requested file.',
    scope: null,
    constraints: [],
    deliverables: [{ path: 'result.txt', description: 'The result.' }],
    criteria: [{ id: 'A', expected: 'result.txt exists', check: { kind: 'tool', tool: 'file_exists', path: 'result.txt' } }],
    requiredCapabilities: ['workspace.write'],
    budget: { maxTokens: null, maxAttempts: 3 },
    stopConditions: [],
    impactStudy: null,
    ...overrides,
  };
}

export function script(scenarios: unknown[]): Record<string, unknown> {
  return { name: 'scripted', version: '1', capabilities: ['workspace.write'], scenarios };
}

// Write files into the project, creating their directories.
export async function writeFiles(project: string, files: Record<string, string>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(project, path)), { recursive: true });
    await writeFile(join(project, path), content);
  }
}

// A registered project with the given files, and a running service using the
// script. `env` is added to the environment the service starts with.
export async function setup(executorScript: unknown, files: Record<string, string> = {}, name = 'project', env: Record<string, string> = {}): Promise<Drill> {
  const sb = await makeSandbox();
  Object.assign(sb.env, env);
  await useScript(sb, executorScript);
  const project = await makeProject(sb, name);
  await writeFiles(project, files);
  const service = await startService(sb);
  const init = await runCli(sb, project, ['init', '--accept-discovered', '--json']);
  assert.equal(init.code, 0, init.stdout + init.stderr);
  return { sb, project, service };
}

// Wait until the service has removed every work copy: their places are free at once, and what was in them goes meanwhile.
export async function noWorkCopies(d: Pick<Drill, 'sb'>, what = 'every work copy to be removed'): Promise<void> {
  const work = join(d.sb.stateDir, 'work');
  await waitFor(what, async () => (!existsSync(work) || readdirSync(work).length === 0 ? true : undefined));
}

// The text of a policy file. It gives ceilings unless the caller gives its
// own, since a policy with a gate in `auto` is refused without them.
export function policyFile(policy: Record<string, unknown> = {}): string {
  return `${JSON.stringify({ schemaVersion: 1, ceilings: { orderTokens: 1_000_000, dailyTokens: 10_000_000, ordersPerDay: 100 }, ...policy }, null, 2)}\n`;
}

export async function policy(d: Pick<Drill, 'sb' | 'project'>): Promise<PolicyView> {
  const result = await runCli(d.sb, d.project, ['policy', '--json']);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  return result.json<PolicyView>();
}

// Accept a policy as the project's owner would after reading it: the given
// rules, written as the project's policy file, or the file as it is now.
export async function acceptPolicy(d: Pick<Drill, 'sb' | 'project'>, rules?: Record<string, unknown>): Promise<PolicyView> {
  if (rules) await writeFiles(d.project, { '.vigivela/policy.json': policyFile(rules) });
  const view = await policy(d);
  assert.equal(view.file.status, 'ok', JSON.stringify(view.file));
  const digest = view.file.status === 'ok' ? view.file.digest : '';
  const result = await runCli(d.sb, d.project, ['policy', 'accept', '--digest', digest, '--json']);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const accepted = result.json<PolicyView>();
  assert.equal(accepted.accepted?.digest, digest);
  assert.equal(accepted.upToDate, true);
  return accepted;
}

// The text of a checks file with the given checks.
export function checksFile(checks: unknown[]): string {
  return `${JSON.stringify({ schemaVersion: 1, checks }, null, 2)}\n`;
}

export async function checks(d: Pick<Drill, 'sb' | 'project'>): Promise<ChecksView> {
  const result = await runCli(d.sb, d.project, ['checks', '--json']);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  return result.json<ChecksView>();
}

// Accept the project's checks file as it is now, as its owner would after reading it.
export async function acceptChecks(d: Pick<Drill, 'sb' | 'project'>): Promise<ChecksView> {
  const view = await checks(d);
  assert.equal(view.file.status, 'ok', JSON.stringify(view.file));
  const digest = view.file.status === 'ok' ? view.file.digest : '';
  const result = await runCli(d.sb, d.project, ['checks', 'accept', '--digest', digest, '--json']);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const accepted = result.json<ChecksView>();
  assert.equal(accepted.accepted?.digest, digest);
  assert.equal(accepted.upToDate, true);
  return accepted;
}

export async function submit(d: Pick<Drill, 'sb' | 'project'>, request: string): Promise<string> {
  const result = await runCli(d.sb, d.project, ['submit', request, '--json']);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  return result.json<SubmissionResult>().orderId;
}

export async function status(d: Pick<Drill, 'sb' | 'project'>, orderId: string): Promise<OrderStatus> {
  const result = await runCli(d.sb, d.project, ['status', orderId, '--json']);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  return result.json<OrderStatus>();
}

export async function report(d: Pick<Drill, 'sb' | 'project'>, orderId: string): Promise<ReportView> {
  const result = await runCli(d.sb, d.project, ['report', orderId, '--json']);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  return result.json<ReportView>();
}

// Poll status until check accepts it.
export function until(d: Pick<Drill, 'sb' | 'project'>, orderId: string, what: string, check: (s: OrderStatus) => boolean): Promise<OrderStatus> {
  return waitFor(what, async () => {
    const s = await status(d, orderId);
    return check(s) ? s : undefined;
  });
}

export const pendingKind = (kind: string) => (s: OrderStatus): boolean => s.pendingDecision?.kind === kind;
export const inState = (state: string) => (s: OrderStatus): boolean => s.state === state;

// A decision through the CLI at the given state version.
export function decide(
  d: Pick<Drill, 'sb' | 'project'>,
  command: 'reply' | 'approve' | 'return' | 'cancel' | 'retry' | 'fail' | 'take',
  orderId: string,
  at: number,
  text?: string,
  extra: string[] = [],
): Promise<CliResult> {
  return runCli(d.sb, d.project, [command, orderId, ...(text === undefined ? [] : [text]), '--at', String(at), '--json', ...extra]);
}

export async function decideOk(
  d: Pick<Drill, 'sb' | 'project'>,
  command: 'reply' | 'approve' | 'return' | 'cancel' | 'retry' | 'fail' | 'take',
  orderId: string,
  at: number,
  text?: string,
): Promise<DecisionResult> {
  const result = await decide(d, command, orderId, at, text);
  assert.equal(result.code, 0, `${command} failed: ${result.stdout}${result.stderr}`);
  return result.json<DecisionResult>();
}

// The control token of the sandbox's running service, as an interface reads it.
export function controlToken(sb: Sandbox): string | null {
  try {
    return readFileSync(join(sb.stateDir, 'control-token'), 'utf8').trim();
  } catch {
    return null;
  }
}

// Call a service method directly, as an interface does: with the control token
// of the running service and the interface name. Used for methods that have no
// CLI command (order.revoke, order.observe). `sender` replaces either value;
// null leaves it out, which is what a process without the token sends. The answer
// comes with the HTTP status that protocol 1 gave the same answer (200, or the
// status of the error's code), so that a drill can tell a refusal at a glance.
export async function serviceRpc<T>(
  sb: Sandbox,
  method: string,
  params: unknown,
  sender: { token?: string | null; via?: string | null; caller?: Record<string, unknown> | string } = {},
): Promise<{ status: number; body: T }> {
  const token = sender.token === undefined ? controlToken(sb) : sender.token;
  const via = sender.via === undefined ? 'cli' : sender.via;
  // What the client says of itself: left out unless given, as a test that calls the socket directly sends none. A
  // string is sent as a string, which the service refuses as a record.
  const caller = sender.caller ?? null;
  const answer = await serviceLine<T>(sb, `${JSON.stringify({ protocol: PROTOCOL_VERSION, method, interface: via, token, caller, params })}\n`);
  if (answer.ok) return { status: 200, body: answer.result };
  return { status: isErrorCode(answer.error.code) ? httpStatusFor(answer.error.code) : 500, body: { schemaVersion: SCHEMA_VERSION, error: answer.error } as T };
}

// What the service answers on a connection (protocol 2): a result, or an error as the error record holds it.
export type LineAnswer<T> = { ok: true; result: T } | { ok: false; error: ErrorRecord['error'] };

// Send one line to the service's socket as it is, and read the one answer it gives before it closes the connection.
// The line is written as the socket takes it, however long it is.
export function serviceLine<T>(sb: Sandbox, line: string): Promise<LineAnswer<T>> {
  return new Promise((resolve, reject) => {
    const out = Buffer.from(line, 'utf8');
    let sent = 0;
    const chunks: Buffer[] = [];
    const send = (socket: { write(data: Uint8Array): number }): void => {
      while (sent < out.length) {
        const n = socket.write(out.subarray(sent));
        if (n <= 0) return;
        sent += n;
      }
    };
    Bun.connect({
      unix: join(sb.env.VIGIVELA_RUNTIME_DIR ?? '', 'vigivela.sock'),
      socket: {
        open: send,
        drain: send,
        data: (_socket, chunk) => void chunks.push(Buffer.from(chunk)),
        close: () => {
          const text = Buffer.concat(chunks).toString('utf8');
          try {
            resolve(JSON.parse(text.slice(0, text.indexOf('\n') < 0 ? undefined : text.indexOf('\n'))) as LineAnswer<T>);
          } catch {
            reject(new Error(`The service did not answer with a line of JSON: ${JSON.stringify(text.slice(0, 200))}`));
          }
        },
        error: (_socket, error) => reject(error),
      },
    }).catch(reject);
  });
}
