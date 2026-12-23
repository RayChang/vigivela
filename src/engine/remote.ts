// The remote repository a project is pushed to, reached with plain git and the
// login the owner's own git uses: which one it is, fetching its main line,
// pushing the branch of an order, and seeing whether that branch was merged
// there. It works the same at every service that speaks git.
//
// The service has no terminal, so git and ssh are told never to ask. Where
// they would have to, the answer is `login`, and the owner pushes from their
// own terminal. A branch is never forced, and the main line there is never written.
import { execFile } from 'node:child_process';
import type { HostingService, ProjectRemote } from '../core/contracts.ts';
import { branchRef, commitOf, git, gitOrThrow, isAncestor, sentence, type GitResult } from './repository.ts';

// --- Which remote, and whose ------------------------------------------------------

export interface Remote extends Omit<ProjectRemote, 'service'> {
  url: string;
  // Null where the host's name does not say: the owner is asked.
  service: HostingService | null;
}

export type RemoteLook = { ok: true; remote: Remote } | { ok: false; reason: string; remotes: string[] };

// The host and the repository in any form of address git takes.
export interface Address {
  host: string | null;
  path: string | null;
  // `https://host`, with the port where the address is one of the web itself.
  web: string | null;
  ssh: boolean;
}

const NOWHERE: Address = { host: null, path: null, web: null, ssh: false };

export function parseRemoteUrl(url: string): Address {
  const trim = (path: string): string => path.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/, '');
  const full = /^([a-z][a-z0-9+.-]*):\/\/(?:[^/@]*@)?(\[[^\]]+\]|[^/:]*)(:\d+)?(\/.*)?$/i.exec(url);
  if (full) {
    const scheme = (full[1] ?? '').toLowerCase();
    if (scheme === 'file' || !full[2]) return NOWHERE;
    const host = full[2].toLowerCase();
    const web = scheme === 'http' || scheme === 'https' ? `${scheme}://${host}${full[3] ?? ''}` : `https://${host}`;
    return { host, path: trim(full[4] ?? ''), web, ssh: /ssh/.test(scheme) };
  }
  // user@host:path. A path with a slash before the first colon is a directory.
  const short = /^(?:[^/@:]+@)?([^/:]+):(?!\/\/)(.+)$/.exec(url);
  if (short?.[1] && short[2]) {
    const host = short[1].toLowerCase();
    return { host, path: trim(short[2]), web: `https://${host}`, ssh: true };
  }
  return NOWHERE;
}

// Ssh hosts that a service answers at beside its own name.
const SAME_AS: Record<string, string> = { 'ssh.github.com': 'github.com', 'altssh.gitlab.com': 'gitlab.com' };

export function serviceOf(host: string | null): HostingService | null {
  const at = host === null ? null : (SAME_AS[host] ?? host);
  return at === 'github.com' ? 'github' : at === 'gitlab.com' ? 'gitlab' : null;
}

export interface SshHost {
  // The name the owner's settings give the host really.
  hostname: string;
  // The program that holds the keys, where the settings name one.
  agent: string | null;
}

// What the owner's ssh settings say of a host. `ssh -G` prints them and connects to nothing.
export function sshHost(host: string): Promise<SshHost | null> {
  if (host.startsWith('-')) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile('ssh', ['-G', host], { timeout: 10_000, encoding: 'utf8' }, (error, stdout) => {
      const said = (name: string): string | undefined => new RegExp(`^${name} (.+)$`, 'm').exec(stdout)?.[1]?.trim();
      const hostname = said('hostname');
      resolve(error || hostname === undefined ? null : { hostname: hostname.toLowerCase(), agent: said('identityagent') ?? null });
    });
  });
}

// The remote the main line follows; else `origin`; else the only one there is.
export async function lookAtRemote(root: string, mainLine: string, asked: string | null = null, resolveSsh: typeof sshHost = sshHost): Promise<RemoteLook> {
  const remotes = (await gitOrThrow(root, ['remote'])).split('\n').filter((name) => name !== '');
  const no = (reason: string): RemoteLook => ({ ok: false, reason, remotes });
  if (remotes.length === 0) return no('The repository has no remote to push to.');
  let name = asked;
  if (name === null) {
    const followed = (await git(root, ['config', `branch.${mainLine}.remote`])).stdout.trim();
    name = remotes.includes(followed) ? followed : remotes.includes('origin') ? 'origin' : remotes.length === 1 ? (remotes[0] ?? null) : null;
  }
  if (name === null) return no(`The repository has several remotes (${remotes.join(', ')}), and ${mainLine} follows none of them.`);
  if (!remotes.includes(name)) return no(`The repository has no remote named ${name}. It has: ${remotes.join(', ')}.`);
  const url = (await gitOrThrow(root, ['remote', 'get-url', '--push', '--', name])).trim();
  const at = parseRemoteUrl(url);
  // An alias of the owner's ssh settings stands for the host it names.
  const host = at.ssh && at.host !== null && serviceOf(at.host) === null ? ((await resolveSsh(at.host))?.hostname ?? at.host) : at.host;
  const known = host === null ? null : (SAME_AS[host] ?? host);
  const web = known === at.host || known === null ? at.web : `https://${known}`;
  return { ok: true, remote: { name, url, host: known, path: at.path, web, service: serviceOf(host) } };
}

// Whether each use of the login may put a question in front of a person: a key held by a program that shows a window
// for it. Vigivela then does not go to the remote by itself again and again.
export async function asksAPerson(url: string, env: NodeJS.ProcessEnv = process.env, resolveSsh: typeof sshHost = sshHost): Promise<boolean> {
  const at = parseRemoteUrl(url);
  if (!at.ssh || at.host === null) return false;
  const agent = (await resolveSsh(at.host))?.agent ?? 'SSH_AUTH_SOCK';
  return /1password/i.test(agent === 'SSH_AUTH_SOCK' ? (env.SSH_AUTH_SOCK ?? '') : agent);
}

// --- Talking to it ----------------------------------------------------------------

// login: git would have to ask the owner for a password, or was refused. unreachable: worth trying again later.
// moved: the branch there holds commits this one lacks. refused: the server said no.
export type RemoteProblem = { kind: 'login' | 'unreachable' | 'moved' | 'refused'; detail: string };

// A token of the project's own. It goes to git through its environment, for one call and to one host.
export interface Token {
  value: string;
  service: HostingService;
}

// Whether a token may be sent to `web`: only where nobody on the way can read it. A server on this machine counts as such.
export const takesToken = (web: string | null): web is string => web !== null && (web.startsWith('https://') || /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(web));

const REMOTE_TIMEOUT_MS = 120_000;
const TOKEN_VARIABLE = 'VIGIVELA_GIT_TOKEN';
// Any name does for a token at both; an empty one does not.
const TOKEN_USER: Record<HostingService, string> = { github: 'x-access-token', gitlab: 'oauth2', other: 'git' };

const LOGIN = /could not read (Username|Password)|terminal prompts disabled|Authentication failed|Permission denied|Host key verification failed|invalid username or (password|token)|Access denied|returned error: 40[13]|Repository not found|agent refused operation|No user exists/i;
const UNREACHABLE = /Could not resolve|Temporary failure in name resolution|Could ?n.t connect|Failed to connect|Connection (timed out|refused|reset|closed)|Operation timed out|Network is unreachable|No route to host|returned error: 5\d\d|early EOF|unexpected disconnect|did not end|gnutls_handshake|SSL_/i;
const MOVED = /\((non-fast-forward|fetch first)\)|\[rejected\]/;

// What a failed call to a remote means for the owner.
export function problemOf(result: GitResult): RemoteProblem {
  const said = `${result.stderr}\n${result.stdout}`;
  const line = said.split('\n').find((l) => LOGIN.test(l) || UNREACHABLE.test(l) || /\[(remote )?rejected\]/.test(l));
  const detail = (line ?? sentence(result)).replace(/^(fatal|error|remote): /, '').replace(/^!\s*/, '').replace(/\s+/g, ' ').trim();
  // The address may carry a password, and that one an @ or a slash.
  const safe = detail.replace(/\/\/[^\s'"]*@/g, '//');
  if (/\[remote rejected\]|pre-receive hook declined/.test(said)) return { kind: 'refused', detail: safe };
  if (MOVED.test(said)) return { kind: 'moved', detail: safe };
  if (LOGIN.test(said)) return { kind: 'login', detail: safe };
  if (UNREACHABLE.test(said)) return { kind: 'unreachable', detail: safe };
  return { kind: 'refused', detail: safe };
}

export interface Reach {
  remote: Pick<Remote, 'name' | 'path' | 'web'>;
  token: Token | null;
  timeoutMs?: number;
  signal?: AbortSignal;
}

async function talk(root: string, reach: Reach, args: (address: string) => string[]): Promise<GitResult> {
  const { remote, token } = reach;
  const ssh = process.env.GIT_SSH_COMMAND ?? ((await git(root, ['config', 'core.sshCommand'])).stdout.trim() || 'ssh');
  const env: Record<string, string> = {
    // An empty program: nothing is asked in a window either.
    GIT_ASKPASS: '',
    SSH_ASKPASS_REQUIRE: 'never',
    GCM_INTERACTIVE: 'never',
    GIT_SSH_COMMAND: `${ssh} -o BatchMode=yes -o ConnectTimeout=15`,
  };
  const settings: string[] = [];
  let address = remote.name;
  if (token !== null) {
    if (!takesToken(remote.web)) return { code: 1, stdout: '', stderr: `fatal: a token is sent over https only, and ${remote.name} is not reached by it` };
    env[TOKEN_VARIABLE] = token.value;
    const helper = `!f() { test "$1" = get && printf 'username=%s\\npassword=%s\\n' ${TOKEN_USER[token.service]} "$${TOKEN_VARIABLE}"; }; f`;
    settings.push('-c', 'credential.helper=', '-c', `credential.${remote.web}.helper=${helper}`);
    address = `${remote.web}/${remote.path}.git`;
  }
  try {
    return await git(root, [...settings, ...args(address)], { env, timeoutMs: reach.timeoutMs ?? REMOTE_TIMEOUT_MS, ...(reach.signal ? { signal: reach.signal } : {}) });
  } catch (error) {
    return { code: 1, stdout: '', stderr: `fatal: ${(error as Error).message}` };
  }
}

// Whether anybody can read the repository: the host is asked for its branches as somebody without a login would, over the
// web. Null where it gives no answer that says so.
export async function readByAnybody(remote: Pick<ProjectRemote, 'web' | 'path' | 'service'>, timeoutMs: number, signal?: AbortSignal): Promise<boolean | null> {
  const { web, path, service } = remote;
  if (web === null || path === null || !/^https?:/.test(web)) return null;
  const env = { GIT_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'never', HOME: '/nonexistent', XDG_CONFIG_HOME: '/nonexistent', GIT_CONFIG_NOSYSTEM: '1' };
  let asked = false;
  // A server of another kind may know the repository by one of the two names only.
  for (const address of service === 'other' ? [`${web}/${path}.git`, `${web}/${path}`] : [`${web}/${path}.git`]) {
    try {
      // None of the owner's settings: no helper, no header with a token, no address that stands for another.
      const result = await git('/', ['-c', 'credential.helper=', 'ls-remote', '--quiet', '--heads', '--', address], { env, timeoutMs, ...(signal ? { signal } : {}) });
      if (result.code === 0) return true;
      const problem = problemOf(result);
      asked ||= problem.kind === 'login' && !/not found/i.test(problem.detail);
    } catch {
      return null;
    }
  }
  return asked ? false : null;
}

export const mainThere = (remote: Pick<Remote, 'name'>, mainLine: string): string => `refs/remotes/${remote.name}/${mainLine}`;

// Bring what the remote calls the main line to this machine. Null when it is here; the owner's own branches and files are not touched.
export async function fetchMain(root: string, reach: Reach, mainLine: string): Promise<RemoteProblem | null> {
  const result = await talk(root, reach, (address) => ['fetch', '--quiet', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', '--', address, `+${branchRef(mainLine)}:${mainThere(reach.remote, mainLine)}`]);
  if (result.code === 0) return null;
  if (/couldn't find remote ref/.test(result.stderr)) return { kind: 'refused', detail: `there is no branch ${mainLine} at ${reach.remote.name}` };
  return problemOf(result);
}

// The commit a branch is at there; null where there is none.
export async function branchThere(root: string, reach: Reach, branch: string): Promise<{ commit: string | null } | RemoteProblem> {
  const result = await talk(root, reach, (address) => ['ls-remote', '--', address, branchRef(branch)]);
  if (result.code !== 0) return problemOf(result);
  return { commit: /^([0-9a-f]{40,64})\t/.exec(result.stdout)?.[1] ?? null };
}

// Where a branch of an order is kept as it was last seen there.
export const seenThere = (branch: string): string => `refs/vigivela/there/${branch}`;

// Bring a branch of an order from there, as somebody else may have added to it, under a name of Vigivela's own.
export async function fetchBranch(root: string, reach: Reach, branch: string): Promise<{ commit: string } | RemoteProblem> {
  const ref = seenThere(branch);
  const result = await talk(root, reach, (address) => ['fetch', '--quiet', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', '--', address, `+${branchRef(branch)}:${ref}`]);
  if (result.code !== 0) return problemOf(result);
  const commit = await commitOf(root, ref);
  return commit === null ? { kind: 'refused', detail: `${branch} could not be read` } : { commit };
}

// What is pushed: the commit that was looked at, whatever the branch here is at by now, to the branch of that name there.
export interface Push {
  commit: string;
  branch: string;
}

// The arguments of a push: never by force, with what the server is asked to do with it.
export const pushArguments = (address: string, { commit, branch }: Push, options: readonly string[]): string[] => [
  'push',
  '--porcelain',
  '--no-verify',
  '--no-follow-tags',
  '--recurse-submodules=no',
  ...options.flatMap((option) => ['-o', option]),
  '--',
  address,
  `${commit}:${branchRef(branch)}`,
];

export interface Pushed {
  // An address the server named in its answer: the page of the request, or the one that makes it.
  address: string | null;
  // Whether the server was asked for what `options` say: one that takes none is pushed to without them.
  optionsTaken: boolean;
}

// The first web address in what the server said of the push.
export function addressIn(said: string): string | null {
  for (const line of said.split('\n')) {
    const found = /^remote:.*?(https?:\/\/[^\s\u001b]+)/.exec(line);
    if (found?.[1]) return found[1];
  }
  return null;
}

export const takesNoOptions = (said: string): boolean => /does not support push options/.test(said);

export async function pushBranch(root: string, reach: Reach, push: Push, options: readonly string[] = []): Promise<Pushed | RemoteProblem> {
  let result = await talk(root, reach, (address) => pushArguments(address, push, options));
  let optionsTaken = options.length > 0;
  if (result.code !== 0 && optionsTaken && takesNoOptions(result.stderr)) {
    optionsTaken = false;
    result = await talk(root, reach, (address) => pushArguments(address, push, []));
  }
  return result.code === 0 ? { address: addressIn(result.stderr), optionsTaken } : problemOf(result);
}

// Whether a push would be let in, with nothing sent: asked when a project is set up.
export async function tryPush(root: string, reach: Reach, commit: string, branch: string): Promise<RemoteProblem | null> {
  const result = await talk(root, reach, (address) => ['push', '--dry-run', '--porcelain', '--no-verify', '--no-follow-tags', '--recurse-submodules=no', '--', address, `${commit}:${branchRef(branch)}`]);
  return result.code === 0 ? null : problemOf(result);
}

// --- Was it merged there? ---------------------------------------------------------

export interface MergeSeen {
  // The commit of the main line that brought it in.
  commit: string;
  how: 'merged' | 'rebased' | 'squashed' | 'named';
}

const patchId = async (root: string, diff: string): Promise<string | null> => (await gitOrThrow(root, ['patch-id', '--stable'], diff)).split(' ')[0]?.trim() || null;

// Whether `line` (a ref of the main line) holds what an order's branch brings, seen from git alone. In this order: it
// holds the commit itself; it holds each commit under another ID; one of its commits makes the whole change; one of
// them names the order and changes every file of it, as a squash that kept the text does. The name counts only for an
// order that was offered `once`: else it may be an earlier offer that went in. Only the commit itself is looked for in
// what the line held `before` the branch was sent: the same change by somebody else is no merge of it. Null where none
// of that is so: it may have been merged with other changes made in the same go.
export async function mergedInto(root: string, line: string, order: { tip: string; base: string; before: string | null; orderId: string; once: boolean }): Promise<MergeSeen | null> {
  const { tip, base, before, orderId, once } = order;
  const commits = async (...args: string[]): Promise<string[]> => (await gitOrThrow(root, ['rev-list', ...args, ...(before === null ? [] : [`^${before}`])])).split('\n').filter((c) => c !== '');
  const at = await commitOf(root, line);
  if (at === null || tip === base) return null;
  if (await isAncestor(root, tip, at)) {
    // The first commit of the main line itself that holds it.
    const path = (await gitOrThrow(root, ['rev-list', '--first-parent', '--ancestry-path', '--reverse', `${tip}..${at}`])).split('\n').filter((c) => c !== '');
    return { commit: path[0] ?? tip, how: 'merged' };
  }
  const start = (await gitOrThrow(root, ['merge-base', at, tip])).trim();
  const added = await commits('--reverse', `${start}..${at}`);
  if (added.length === 0) return null;
  // Each commit of the one side, with `=` before those the other side has under another ID. The newest comes first.
  const marked = (side: '--left-only' | '--right-only'): Promise<string[]> => commits('--no-merges', '--cherry-mark', side, `${at}...${tip}`);
  const own = await marked('--right-only');
  if (own.every((c) => c.startsWith('='))) return { commit: (await marked('--left-only')).find((c) => c.startsWith('='))?.slice(1) ?? at, how: 'rebased' };
  const whole = await patchId(root, await gitOrThrow(root, ['diff', '--no-ext-diff', '--no-textconv', '--full-index', '--binary', start, tip]));
  for (const commit of added) {
    const change = await gitOrThrow(root, ['diff-tree', '--no-ext-diff', '--no-textconv', '--full-index', '--binary', '-p', commit]);
    if (change !== '' && whole !== null && (await patchId(root, change)) === whole) return { commit, how: 'squashed' };
  }
  // A part of it that went in by itself carries the name too.
  if (!once || own.some((c) => c.startsWith('='))) return null;
  const files = async (from: string, to: string): Promise<string[]> => (await gitOrThrow(root, ['diff', '--name-only', '--no-renames', '-z', from, to])).split('\0').filter((f) => f !== '');
  const wanted = await files(start, tip);
  for (const commit of await commits('--extended-regexp', `--grep=^[[:space:]]*Vigivela-Order: ${orderId}[[:space:]]*$`, `${start}..${at}`)) {
    const changed = new Set(await files(`${commit}^`, commit));
    if (wanted.every((f) => changed.has(f))) return { commit, how: 'named' };
  }
  return null;
}
