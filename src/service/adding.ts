// Adding a project on the page, and its settings later: the folders of this machine, what `init` would propose for one of
// them, what is in force for a project, and the checks that passed a trying written down.
import { accessSync, constants, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { ChecksTried, HostingService, InitPreview } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { guessedService } from '../core/hosting.ts';
import type { ProjectId } from '../core/ids.ts';
import type { AddingLook, FolderList, FolderView, ProjectSettings } from '../core/page-views.ts';
import { isBranchName } from '../core/protocol.ts';
import { digestOf } from '../core/workspace.ts';
import { parseRemoteUrl, serviceOf, sshHost } from '../engine/remote.ts';
import { branchesHere, git } from '../engine/repository.ts';
import { CHECKS_FILE } from '../project/checks-file.ts';
import { withTried } from '../project/found-checks.ts';
import { basicPoliciesFor, readPolicyFile } from '../project/policy-file.ts';
import { deliveryOf } from '../store/deliveries.ts';
import { latestExecutorChoice } from '../store/executors.ts';
import type { Act } from '../store/journal.ts';
import { listProjects, type ProjectRow } from '../store/projects.ts';
import { stillThere } from '../store/removals.ts';
import { choiceView } from './executors.ts';
import { checksView, handleChecksAccept, handleInit, handleMachineShow, policyView, type ServiceContext } from './handlers.ts';

// --- The folders ------------------------------------------------------------------

const MOST_FOLDERS = 500;
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

const noFolder = (why: string): VigivelaError => new VigivelaError('invalid_request', why);

// A folder by its path with the links resolved.
function folderAt(path: string): string {
  let real: string;
  let folder: boolean;
  try {
    real = realpathSync.native(path);
    folder = statSync(real).isDirectory();
  } catch (error) {
    const denied = (error as NodeJS.ErrnoException).code === 'EACCES';
    throw noFolder(denied ? `Your account may not look into the way to ${path}.` : `There is no folder at ${path}.`);
  }
  if (!folder) throw noFolder(`${path} is a file, not a folder.`);
  return real;
}

// The folder a name in another one stands for: itself, or where a link leads. Null for what is no folder.
function leadsTo(path: string, isLink: boolean): string | null {
  if (!isLink) return path;
  try {
    const real = realpathSync.native(path);
    return statSync(real).isDirectory() ? real : null;
  } catch {
    return null;
  }
}

const mayEnter = (path: string): boolean => {
  try {
    accessSync(path, constants.R_OK | constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

const textOf = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
};

// Where the settings and the HEAD of a repository that lies in this folder are; null where the folder is none. A `.git`
// file, of a worktree or a submodule, names a directory elsewhere, and a worktree's names the one with the settings.
function gitDirs(folder: string): { own: string; common: string } | null {
  const dot = join(folder, '.git');
  let own = dot;
  try {
    if (!statSync(dot).isDirectory()) {
      const named = /^gitdir: (.+)$/m.exec(textOf(dot) ?? '')?.[1]?.trim();
      if (named === undefined) return null;
      own = resolve(folder, named);
    }
  } catch {
    return null;
  }
  if (textOf(join(own, 'HEAD')) === null) return null;
  const shared = textOf(join(own, 'commondir'))?.trim();
  return { own, common: shared === undefined ? own : resolve(own, shared) };
}

// The `remote.*` and `branch.*` settings of a repository's config file, by their names as git says them.
function settingsIn(text: string): Map<string, string> {
  const found = new Map<string, string>();
  let section: string | null = null;
  for (const line of text.split('\n')) {
    const head = /^\s*\[\s*([A-Za-z0-9.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]/.exec(line);
    if (head) {
      const [, kind = '', name] = head;
      section = /^(remote|branch)$/i.test(kind) && name !== undefined ? `${kind.toLowerCase()}.${name.replace(/\\(.)/g, '$1')}` : null;
      continue;
    }
    const entry = section === null ? null : /^\s*([A-Za-z][A-Za-z0-9-]*)\s*=\s*((?:"(?:[^"\\]|\\.)*"|[^#;"])*)/.exec(line);
    if (entry) found.set(`${section}.${(entry[1] ?? '').toLowerCase()}`, (entry[2] ?? '').trim().replace(/"/g, ''));
  }
  return found;
}

// Where the remote lies: the one named origin, else the one the branch at work follows, else the first.
function remoteUrl(settings: Map<string, string>, head: string): string | null {
  const names = [...new Set([...settings.keys()].flatMap((key) => /^remote\.(.+)\.(?:push)?url$/.exec(key)?.[1] ?? []))];
  const branch = /^ref: refs\/heads\/(.+?)\s*$/.exec(head)?.[1];
  const followed = branch === undefined ? undefined : settings.get(`branch.${branch}.remote`);
  const name = names.includes('origin') ? 'origin' : followed !== undefined && names.includes(followed) ? followed : names[0];
  return name === undefined ? null : (settings.get(`remote.${name}.pushurl`) ?? settings.get(`remote.${name}.url`) ?? null);
}

async function repositoryOf(folder: string, resolveSsh: (host: string) => ReturnType<typeof sshHost>): Promise<FolderView['git']> {
  const dirs = gitDirs(folder);
  if (dirs === null) return null;
  const config = textOf(join(dirs.common, 'config')) ?? '';
  let settings = settingsIn(config);
  // Settings that take in another file are read by git itself.
  if (/^\s*\[\s*include/im.test(config)) {
    const listed = await git(folder, ['config', '--local', '--includes', '--null', '--list']);
    if (listed.code === 0) settings = new Map(listed.stdout.split('\0').filter(Boolean).map((entry) => [entry.slice(0, entry.indexOf('\n')), entry.slice(entry.indexOf('\n') + 1)]));
  }
  const url = remoteUrl(settings, textOf(join(dirs.own, 'HEAD')) ?? '');
  const at = url === null ? null : parseRemoteUrl(url);
  let host = at?.host ?? null;
  // A name of the owner's ssh settings stands for the host it names.
  if (at?.ssh && host !== null && serviceOf(host) === null) host = (await resolveSsh(host))?.hostname ?? host;
  if (host === null) return { host: null, service: null };
  const guess = guessedService(host);
  const service: HostingService | null = serviceOf(host) ?? (guess === 'other' ? null : guess);
  return { host, service };
}

export async function foldersIn(ctx: ServiceContext, asked: string | null): Promise<FolderList> {
  const home = process.env.HOME ?? homedir();
  const path = folderAt(asked ?? home);
  const registered = new Map<string, ProjectId>(listProjects(ctx.db).map((project) => [project.root, project.projectId]));
  const hosts = new Map<string, ReturnType<typeof sshHost>>();
  const resolveSsh = (host: string): ReturnType<typeof sshHost> => {
    const known = hosts.get(host) ?? sshHost(host);
    hosts.set(host, known);
    return known;
  };
  const about = async (folder: string): Promise<Omit<FolderView, 'name'>> => {
    const closed = !mayEnter(folder);
    return { path: folder, projectId: registered.get(folder) ?? null, git: closed ? null : await repositoryOf(folder, resolveSsh), closed };
  };
  let entries: { name: string; to: string }[] = [];
  try {
    entries = readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
      if (entry.name.startsWith('.') || !(entry.isDirectory() || entry.isSymbolicLink())) return [];
      const to = leadsTo(join(path, entry.name), entry.isSymbolicLink());
      return to === null ? [] : [{ name: entry.name, to }];
    });
  } catch (error) {
    if (!['EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw noFolder(`${path} could not be read: ${(error as Error).message}`);
  }
  entries.sort((a, b) => byName.compare(a.name, b.name));
  const folders = await Promise.all(entries.slice(0, MOST_FOLDERS).map(async ({ name, to }) => ({ name, ...(await about(to)) })));
  return { path, parent: dirname(path) === path ? null : dirname(path), home, folders, more: entries.length > MOST_FOLDERS, self: await about(path) };
}

// --- What `init` would propose ----------------------------------------------------

export async function lookAtFolder(ctx: ServiceContext, asked: { path: string; mainLine: string | null }): Promise<AddingLook> {
  const root = folderAt(asked.path);
  const preview = (await handleInit(ctx, {
    mode: 'preview', cwd: root, path: '.', add: [], exclude: [], keepSources: false, deliver: null, mainLine: asked.mainLine, remote: null, service: null, makeRepository: false, page: null, with: null,
  })) as InitPreview;
  const { list } = await ctx.executors.connections(preview.projectId);
  // The rules for results that have a branch of their own. A project with a policy file of its own has that instead.
  const [byItself, asking] = basicPoliciesFor('branch');
  const rules =
    asking && readPolicyFile(root).status === 'missing'
      ? { byItself: { digest: byItself.digest, rules: byItself.rules }, asking: { digest: asking.digest, rules: asking.rules } }
      : null;
  return { preview, branches: (await branchesHere(root)).filter(isBranchName), connections: list, machineDefault: handleMachineShow(ctx).defaultExecutor, wallInForce: ctx.engine.wallInForce(), rules };
}

// --- What is in force for a project -----------------------------------------------

export async function settingsOf(ctx: ServiceContext, project: ProjectRow, mainLine: string | null): Promise<ProjectSettings> {
  const look = await lookAtFolder(ctx, { path: project.root, mainLine });
  return {
    look,
    executor: choiceView(latestExecutorChoice(ctx.db, project.projectId)),
    delivery: deliveryOf(ctx.db, project.projectId),
    policy: policyView(ctx, project),
    checks: checksView(ctx.db, project),
  };
}

// --- The checks that passed -------------------------------------------------------

// The same rules as `accept` in src/cli/checks-find.ts keeps: the file is made from the accepted one and what was tried,
// written beside it and moved over it, and accepted by the digest of what was made.
export function saveTried(ctx: Pick<ServiceContext, 'db' | 'now'>, project: ProjectRow, tried: Pick<ChecksTried, 'tryId' | 'results'>, act: Act | null): string[] {
  // The removal of a project may wait for something else while the trying ends, and leaves the owner's folder as it is.
  stillThere(ctx.db, project.projectId);
  const names = tried.results.filter((result) => result.passed).map((result) => result.name);
  const path = join(project.root, CHECKS_FILE);
  const view = checksView(ctx.db, project);
  const text = view.accepted === null ? null : textOf(path);
  if (!view.upToDate || (view.accepted !== null && (text === null || digestOf(text) !== view.accepted.digest))) {
    throw new VigivelaError('checks_changed', `Nothing was saved: ${CHECKS_FILE} was changed while the commands ran. Look at it (vigivela checks), and look for checks again afterwards.`, { path: CHECKS_FILE });
  }
  const made = withTried(text, tried.results, []);
  const beside = `${path}.${process.pid}.new`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(beside, made, { flag: 'wx' });
    renameSync(beside, path);
  } catch (error) {
    rmSync(beside, { force: true });
    throw new VigivelaError('internal', `Nothing was accepted: ${CHECKS_FILE} could not be written: ${(error as Error).message}`);
  }
  if (act) {
    // The one entry of this act, which the acceptance writes, says the names too.
    const record = act.record.bind(act);
    act.record = (db, payload, where) => record(db, { ...(payload as object), tryId: tried.tryId, names }, where);
  }
  handleChecksAccept(ctx, { projectId: project.projectId, digest: digestOf(made), requester: act?.requester ?? null }, act);
  return names;
}
