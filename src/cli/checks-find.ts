// `vigivela checks find`, and the same at the end of `vigivela init`: show the commands of the project that look like its
// checks, ask once, have the service try them, and make checks of those that pass. The checks file is made here from the
// accepted one and what was tried, and accepted by the digest of what was made: whatever else somebody puts there is not.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { userInfo } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { connect, readControlToken, rpc } from '../client/client.ts';
import type { ChecksFound, ChecksTried, ChecksView, FoundCheck, MachineSettingsView, SubmissionResult, TriedCheck } from '../core/contracts.ts';
import { EXIT, VigivelaError } from '../core/errors.ts';
import { resolvePaths } from '../core/paths.ts';
import type { RpcMethod } from '../core/protocol.ts';
import { digestOf } from '../core/workspace.ts';
import { TRY_LIMIT_SECONDS } from '../engine/trying.ts';
import { CHECKS_FILE } from '../project/checks-file.ts';
import { withTried } from '../project/found-checks.ts';
import * as format from './format.ts';
import { yesNo } from './interactive.ts';
import { offerTools } from './tools.ts';

const ASK_EVERY_MS = 200;
// The service asks the remote first, as it does before an order.
const START_MS = 120_000;

async function call<T>(method: RpcMethod, params: unknown, timeoutMs?: number): Promise<T> {
  const paths = resolvePaths();
  await connect({ paths, autostart: process.env.VIGIVELA_NO_AUTOSTART !== '1' });
  return rpc<T>(paths.socketPath, method, params, timeoutMs, { via: 'cli', token: readControlToken(paths) });
}

const out = (text = ''): void => void process.stdout.write(`${format.plain(text)}\n`);

function requester(): string | null {
  try {
    return userInfo().username;
  } catch {
    return null;
  }
}

export async function cmdChecksFind(json: boolean): Promise<number> {
  const cwd = process.cwd();
  const asks = !json && process.stdin.isTTY === true && process.stdout.isTTY === true;
  if (asks) {
    // What stops the search is shown, so that its owner can accept or remove it.
    const view = await call<ChecksView>('checks.show', { cwd });
    if (!view.upToDate) out(`${format.checksView(view)}\n`);
  }
  const found = await call<ChecksFound>('checks.find', { cwd });
  if (json) {
    process.stdout.write(`${JSON.stringify(found, null, 2)}\n`);
    return EXIT.ok;
  }
  out(format.checksFound(found));
  if (found.found.length === 0) return EXIT.ok;
  if (!asks) {
    out('\nNothing was run. To have them tried, and to use those that pass: vigivela checks find, in a terminal.');
    return EXIT.ok;
  }
  return (await tryAndAccept(cwd, found)) ? EXIT.ok : EXIT.failure;
}

// At the end of `vigivela init` in a terminal, in a project without checks. Whether it has some afterwards.
export async function findAtInit(cwd: string): Promise<boolean> {
  let found: ChecksFound;
  try {
    found = await call<ChecksFound>('checks.find', { cwd });
  } catch (error) {
    if (!(error instanceof VigivelaError)) throw error;
    out(`\n${error.message}`);
    return false;
  }
  out(`\n${format.checksFound(found)}`);
  return found.found.length > 0 && (await tryAndAccept(cwd, found));
}

// Whether something passed and is accepted now.
async function tryAndAccept(cwd: string, found: ChecksFound): Promise<boolean> {
  out(`\nVigivela can run them now, one after another: behind the wall, without network, in files made ready as for an order,`);
  out(`each for ${TRY_LIMIT_SECONDS / 60} minutes at most. Those that pass are run on the result of every order from then on.`);
  if ((await yesNo('Run them now, and use those that pass? [Y/n] ', true)) !== true) {
    out('Nothing was run. Later: vigivela checks find');
    return false;
  }
  await offerTools({ call, out, yes: async (question) => (await yesNo(question, true)) === true, requester: requester() }, await call<MachineSettingsView>('machine.show', {}));
  const tried = await tryAll(cwd, found, null);
  if (tried === null) return false;
  const results = await askOutside(cwd, found, tried.results);
  const toRepair = await askRepairs(results);
  const passed = results.filter((r) => r.passed);
  if (passed.length === 0 && toRepair.length === 0) {
    out('\nNone of them passed, so nothing was accepted, and results are judged by reading alone. Once that is put right: vigivela checks find');
    return false;
  }
  const accepted = await accept(cwd, results, toRepair.map((r) => r.name));
  if (passed.length > 0) {
    out(`\nAccepted: ${passed.map((r) => r.name).join(', ')}. ${passed.length === 1 ? 'It is' : 'They are'} run on the result of every order from now on (${CHECKS_FILE}).`);
  } else out('\nNone of them passed, so results are judged by reading alone until one does.');
  for (const line of format.agreedBeforeLines(accepted.ordersAgreedBefore ?? [])) out(line);
  for (const failed of toRepair) {
    const placed = await call<SubmissionResult>('order.submit', { cwd, requestId: `cli-${randomUUID()}`, requester: requester(), request: repairRequest(failed), from: null });
    out(`Order ${placed.orderId} is to put ${failed.name} right. Once you have taken its result in: vigivela checks find, which tries ${failed.name} again.`);
  }
  return passed.length > 0;
}

// The end-to-end tests that did not pass behind the wall, once more outside it where their owner says so. No is proposed:
// it opens the machine to what an agent wrote. Gives the results of all, these among them.
async function askOutside(cwd: string, found: ChecksFound, results: TriedCheck[]): Promise<TriedCheck[]> {
  const e2e = found.found.filter((c) => c.kind === 'e2e');
  if (e2e.length === 0 || results.some((r) => r.kind === 'e2e' && (r.passed || r.outside))) return results;
  out(`\n${format.outsideQuestion(e2e)}`);
  const names = e2e.map((c) => c.name);
  const left = `Left out: ${names.join(', ')}. No result is held to ${names.length === 1 ? 'it' : 'any of them'}. To decide otherwise: vigivela checks find`;
  const it = names.length === 1 ? 'it' : 'them';
  if ((await yesNo(`Let ${it} run outside the wall, and try ${it} now? [y/N] `, false)) !== true) {
    out(left);
    return results;
  }
  const outside = await tryAll(cwd, found, names);
  if (outside === null) {
    out(left);
    return results;
  }
  return [...results.filter((r) => r.kind !== 'e2e'), ...outside.results];
}

// Each line comes as its command ends. Null when it was stopped: then nothing of it is saved. `outside`: the names of those
// that are tried outside the wall; null for all of what was found, behind it.
async function tryAll(cwd: string, found: ChecksFound, outside: readonly string[] | null): Promise<ChecksTried | null> {
  let stopped = false;
  const onInterrupt = (): void => {
    stopped = true;
  };
  process.on('SIGINT', onInterrupt);
  try {
    let state = await call<ChecksTried>('checks.try', { cwd, digest: found.digest, ...(outside === null ? {} : { outside }) }, START_MS);
    const { tryId } = state;
    const width = Math.max(...found.found.map((c) => c.name.length));
    out('\nMaking the files ready ...');
    let shown = 0;
    let running: string | null = null;
    for (;;) {
      for (const result of state.results.slice(shown)) {
        if (running !== result.name) process.stdout.write(`  ${format.plain(result.name.padEnd(width))}  `);
        out(format.triedLine(result));
        for (const line of format.failedLines(result)) out(line);
        running = null;
        shown += 1;
      }
      if (state.endedAt !== null) break;
      if (state.now !== null && running === null) {
        running = state.now;
        process.stdout.write(`  ${format.plain(running.padEnd(width))}  `);
      }
      if (stopped) {
        await call('checks.stop-trying', { cwd, tryId }, START_MS);
        break;
      }
      await delay(ASK_EVERY_MS);
      state = await call<ChecksTried>('checks.tried', { cwd, tryId });
    }
    if (!stopped && state.problem === null) return state;
    out(`${running === null ? '' : '\n'}${stopped ? 'Stopped.' : state.problem}${outside === null ? ' Nothing was saved.' : ''}`);
    return null;
  } finally {
    process.off('SIGINT', onInterrupt);
  }
}

async function accept(cwd: string, results: readonly TriedCheck[], toRepair: readonly string[]): Promise<ChecksView> {
  const [view, { root }] = await Promise.all([call<ChecksView>('checks.show', { cwd }), call<{ root: string }>('project.show', { cwd })]);
  const path = join(root, CHECKS_FILE);
  const text = view.accepted === null ? null : readFileSync(path, 'utf8');
  if (!view.upToDate || (text !== null && digestOf(text) !== view.accepted?.digest)) {
    throw new VigivelaError('checks_changed', `Nothing was saved: ${CHECKS_FILE} was changed while the commands ran. Look at it (vigivela checks), and look for checks again afterwards.`, { path: CHECKS_FILE });
  }
  const made = withTried(text, results, toRepair);
  mkdirSync(dirname(path), { recursive: true });
  const beside = `${path}.${process.pid}.new`;
  try {
    writeFileSync(beside, made, { flag: 'wx' });
    renameSync(beside, path);
  } catch (error) {
    rmSync(beside, { force: true });
    throw new VigivelaError('internal', `Nothing was accepted: ${CHECKS_FILE} could not be written: ${(error as Error).message}`);
  }
  return call<ChecksView>('checks.accept', { cwd, digest: digestOf(made), requester: requester() });
}

// Only what ran and did not pass may be a fault of the project. It costs the use of the owner's plan, so no is proposed.
async function askRepairs(results: readonly TriedCheck[]): Promise<TriedCheck[]> {
  // An end-to-end test that failed behind the wall most likely lacked what the wall keeps away.
  const some = results.filter((r) => r.failed?.why === 'project' && (r.kind !== 'e2e' || r.outside));
  if (some.length === 0) return [];
  out('\nWhat ran and did not pass may be a fault of the project, which an order can put right. Such an order uses the plan or');
  out('key that pays for the AI. It may also be something missing on this machine, such as a database, which an order cannot.');
  const chosen: TriedCheck[] = [];
  for (const failed of some) {
    const yes = await yesNo(`Place an order to put ${failed.name} right? [y/N] `, false);
    if (yes === null) break;
    if (yes) chosen.push(failed);
  }
  return chosen;
}

function repairRequest(check: FoundCheck & Pick<TriedCheck, 'failed'>): string {
  return [
    `The project's own check "${check.name}" does not pass on the project as it is. Correct the cause in the project's files.`,
    '',
    `The check is registered under the name ${check.name} and runs: ${check.run.join(' ')}`,
    `The criterion of this order is that the registered check ${check.name} passes.`,
    '',
    'Do not loosen a rule or a configuration, do not skip, delete or weaken a test, and do not change the command or the script that it runs. Where the cause lies outside the project (a program, a service, a database or the network that is missing), change nothing and say so.',
    ...(check.failed !== null && check.failed.tail.length > 0 ? ['', 'The last lines it printed:', '', ...check.failed.tail.map((line) => `    ${line}`)] : []),
  ].join('\n');
}
