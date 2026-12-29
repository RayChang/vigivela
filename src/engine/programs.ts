// The owner's own `gh` or `glab`, where they named one for the project (`vigivela config delivery gh`, or `init`). It does
// what plain git cannot: open a request at GitHub, renew its text, see that it was closed without a merge, and close it.
// Vigivela never merges with it. The program brings its own login, or gets the project's token by its environment.
import { execFile, type ExecFileException } from 'node:child_process';
import type { HostingService, ProgramFound, ProjectRemote, RequestProgram } from '../core/contracts.ts';
import { masked } from '../executor/masking.ts';
import { asMarkdown, opensRequest, type RequestText } from './request-text.ts';

export type ProgramName = Exclude<RequestProgram, 'git'>;

export interface Program {
  name: ProgramName;
  root: string;
  remote: ProjectRemote;
  token: string | null;
  signal?: AbortSignal;
  // How long one call of it may take.
  limitMs?: number;
}

// The service each program makes requests at.
export const MAKES_AT: Record<ProgramName, HostingService> = { gh: 'github', glab: 'gitlab' };

// A request as the service has it. `commit` is what the main line got of it, where the service says so.
export interface RequestThere {
  number: string;
  state: 'open' | 'merged' | 'closed';
  address: string;
  commit: string | null;
}

export interface ProgramProblem {
  problem: string;
}

const TIMEOUT_MS = 60_000;
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
type Fields = Record<string, unknown>;

interface Dialect {
  // The repository as the program takes it.
  repo: (remote: ProjectRemote) => string;
  env: (host: string | null, token: string | null) => Record<string, string>;
  // Where its login is for, when nothing is said of a host, and the page that says how to install it.
  home: string;
  install: string;
  list: (branch: string) => string[];
  read: (item: Fields) => RequestThere | null;
  // The text of the request comes by the input.
  create: (branch: string, mainLine: string, title: string) => string[];
  edit: (number: string, title: string) => string[];
  close: (number: string) => string[];
}

const DIALECTS: Record<ProgramName, Dialect> = {
  gh: {
    repo: (remote) => `${remote.host ?? ''}/${remote.path ?? ''}`,
    home: 'github.com',
    install: 'https://github.com/cli/cli#installation',
    env: (host, token) => ({
      GH_PROMPT_DISABLED: '1',
      GH_NO_UPDATE_NOTIFIER: '1',
      ...(token === null ? {} : host === 'github.com' || host?.endsWith('.ghe.com') ? { GH_TOKEN: token } : { GH_ENTERPRISE_TOKEN: token }),
    }),
    list: (branch) => ['pr', 'list', `--head=${branch}`, '--state=all', '--json=number,state,url,mergeCommit,isCrossRepository'],
    read: (item) => {
      // A branch of the same name in somebody's fork is not the order's.
      if (item.isCrossRepository === true) return null;
      const state = ({ OPEN: 'open', MERGED: 'merged', CLOSED: 'closed' } as const)[String(item.state)];
      const address = text(item.url);
      return state && address ? { number: String(item.number), state, address, commit: text((item.mergeCommit as Fields | null)?.oid) } : null;
    },
    create: (branch, mainLine, title) => ['pr', 'create', `--head=${branch}`, `--base=${mainLine}`, `--title=${title}`, '--body-file=-'],
    edit: (number, title) => ['pr', 'edit', number, `--title=${title}`, '--body-file=-'],
    close: (number) => ['pr', 'close', number],
  },
  glab: {
    repo: (remote) => `${remote.web ?? ''}/${remote.path ?? ''}`,
    home: 'gitlab.com',
    install: 'https://docs.gitlab.com/cli/',
    env: (_, token) => ({ NO_PROMPT: '1', GLAB_CHECK_UPDATE: 'false', ...(token === null ? {} : { GITLAB_TOKEN: token }) }),
    list: (branch) => ['mr', 'list', `--source-branch=${branch}`, '--all', '--output=json'],
    read: (item) => {
      if (item.source_project_id !== item.target_project_id) return null;
      // `locked` is a request that is being merged at this moment.
      const state = ({ opened: 'open', locked: 'open', merged: 'merged', closed: 'closed' } as const)[String(item.state)];
      const address = text(item.web_url);
      return state && address ? { number: String(item.iid), state, address, commit: text(item.merge_commit_sha) ?? text(item.squash_commit_sha) ?? text(item.sha) } : null;
    },
    create: (branch, mainLine, title) => ['mr', 'create', `--source-branch=${branch}`, `--target-branch=${mainLine}`, `--title=${title}`, '--description-file=-', '--yes'],
    edit: (number, title) => ['mr', 'update', number, `--title=${title}`, '--description-file=-', '--yes'],
    close: (number) => ['mr', 'close', number],
  },
};

// One call of the program. It is never asked a question: its input ends, and one that hangs is killed.
function call(name: ProgramName, args: string[], options: { cwd: string; env: Record<string, string>; limitMs: number; signal: AbortSignal | undefined }, input = ''): Promise<{ error: ExecFileException | null; stdout: string; stderr: string }> {
  const { cwd, env, limitMs, signal } = options;
  return new Promise((resolve) => {
    const child = execFile(
      name,
      args,
      { cwd, env: { ...process.env, NO_COLOR: '1', ...env }, timeout: limitMs, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024, encoding: 'utf8', ...(signal ? { signal } : {}) },
      (error, stdout, stderr) => resolve({ error, stdout, stderr }),
    );
    // A program that ends without reading its input is judged by how it ended.
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}

const NOT_FOUND = (name: ProgramName): string => `the program ${name} is not found where the service looks for programs (its PATH)`;

// Why a call failed, in one line the program or we say, without a token in it.
function failure(name: ProgramName, { error, stdout, stderr }: { error: ExecFileException; stdout: string; stderr: string }, limitMs: number, token: string | null): string {
  if (error.code === 'ENOENT') return NOT_FOUND(name);
  const said = `${stderr}\n${stdout}`.split('\n').map((line) => line.trim()).find((line) => line !== '');
  const why = error.killed ? `it did not end within ${limitMs / 1000} s` : (said ?? `it ended with ${error.code ?? 'an error'}`);
  return `${name}: ${masked(token === null ? why : why.replaceAll(token, '***')).slice(0, 300)}`;
}

async function run(program: Program, args: string[], input = ''): Promise<{ stdout: string } | ProgramProblem> {
  const { name, root, remote, token, signal, limitMs = TIMEOUT_MS } = program;
  const dialect = DIALECTS[name];
  const ended = await call(name, [...args, `--repo=${dialect.repo(remote)}`], { cwd: root, env: dialect.env(remote.host, token), limitMs, signal }, input);
  return ended.error ? { problem: failure(name, { ...ended, error: ended.error }, limitMs, token) } : { stdout: ended.stdout };
}

// --- Is one there to be used? ------------------------------------------------------

// Looked for while the owner waits for a preview, so for a few seconds only.
const LOOK_LIMIT_MS = 5_000;
const NO_LOGIN = /not logged ?in|auth login|\b401\b|unauthorized|not (been )?authenticated|no token/i;

// `gh` names the place of a token that was refused; "default" is no place. It knows the account and got no token of it, as
// where a Mac keeps the keychain shut.
const NO_TOKEN_READ = /\btoken in default is invalid\b/i;

export type Looked = Pick<ProgramFound, 'state' | 'detail' | 'unreadable'>;

// Whether the program has a login, for `host` or for any. `gh` is asked for its state. `glab` asks the service for that even
// where nothing is logged in, and may wait half a minute for it, so its settings are read for a token instead.
async function loginOf(name: ProgramName, root: string, host: string | null, limitMs: number): Promise<Looked> {
  const dialect = DIALECTS[name];
  const ask = (args: string[]) => call(name, args, { cwd: root, env: dialect.env(host, null), limitMs, signal: undefined });
  const failed = (ended: Awaited<ReturnType<typeof ask>>): Looked => {
    const { error, stdout, stderr } = ended;
    if (error?.code === 'ENOENT') return { state: 'missing', detail: null };
    const said = `${stderr}\n${stdout}`;
    if (error && !error.killed && NO_TOKEN_READ.test(said)) {
      return { state: 'trouble', detail: `${name} knows an account there, and the service cannot read its login. A Mac shuts the keychain to what was started over SSH, and so to a service that was. In a terminal on this machine, while no order is at work: vigivela service stop, and then this again. If it stays so, log in again.`, unreadable: true };
    }
    if (error && !error.killed && NO_LOGIN.test(said)) return { state: 'login', detail: null };
    return { state: 'trouble', detail: failure(name, { ...ended, error: error as ExecFileException }, limitMs, null) };
  };
  if (name === 'gh') {
    const status = await ask(['auth', 'status', ...(host === null ? [] : [`--hostname=${host}`])]);
    return status.error ? failed(status) : { state: 'ready', detail: null };
  }
  let hosts = [host ?? dialect.home];
  if (host === null) {
    const own = await ask(['config', 'get', 'host']);
    if (own.error) return failed(own);
    hosts = [...new Set([dialect.home, own.stdout.trim().replace(/^https?:\/\//, '') || dialect.home])];
  }
  for (const at of hosts) {
    const token = await ask(['config', 'get', 'token', `--host=${at}`]);
    if (token.error) return failed(token);
    // The token itself is looked at no further, and kept nowhere.
    if (token.stdout.trim() !== '') return { state: 'ready', detail: null };
  }
  return { state: 'login', detail: null };
}

// Whether the program is installed and logged in, and, with a remote, answers the one question the service asks later.
export async function lookForProgram(name: ProgramName, root: string, remote: ProjectRemote | null, limitMs = LOOK_LIMIT_MS): Promise<Looked> {
  const login = await loginOf(name, root, remote?.host ?? null, limitMs);
  if (login.state !== 'ready' || remote === null) return login;
  const asked = await findRequest({ name, root, remote, token: null, limitMs }, 'vigivela/trial');
  if (asked === null || !('problem' in asked)) return login;
  return NO_LOGIN.test(asked.problem) ? { state: 'login', detail: null } : { state: 'trouble', detail: asked.problem };
}

export const programFacts = (name: ProgramName, host: string | null): Pick<ProgramFound, 'login' | 'install'> => ({
  login: `${name} auth login${host === null || host === DIALECTS[name].home ? '' : ` --hostname ${host}`}`,
  install: DIALECTS[name].install,
});

// A remote as `init` offers it. `service` is null where the host's name does not say it: the owner may say either.
export type OfferedRemote = Omit<ProjectRemote, 'service'> & { service: HostingService | null };

// For each remote at GitHub or GitLab the program that fits; where there is none, both, asked about nothing.
export function programsFor(root: string, remotes: readonly OfferedRemote[], limitMs?: number): Promise<ProgramFound[]> {
  const both: ProgramName[] = ['gh', 'glab'];
  const wanted = remotes.flatMap((remote) => {
    const { service, web, path, host } = remote;
    if (web === null || path === null || service === 'other' || host === 'bitbucket.org') return [];
    return both.filter((name) => service === null || MAKES_AT[name] === service).map((name) => ({ name, remote: { ...remote, service: MAKES_AT[name] } as ProjectRemote | null }));
  });
  const all = wanted.length > 0 ? wanted : both.map((name) => ({ name, remote: null }));
  return Promise.all(all.map(async ({ name, remote }) => ({ name, remote: remote?.name ?? null, ...(await lookForProgram(name, root, remote, limitMs)), ...programFacts(name, remote?.host ?? null) })));
}

// The request made of a branch: an open one, else a merged one, else one that was closed. Null where there is none.
export async function findRequest(program: Program, branch: string): Promise<RequestThere | null | ProgramProblem> {
  const dialect = DIALECTS[program.name];
  const answer = await run(program, dialect.list(branch));
  if ('problem' in answer) return answer;
  let items: unknown;
  try {
    items = JSON.parse(answer.stdout.trim() || '[]');
  } catch {
    items = null;
  }
  if (!Array.isArray(items)) return { problem: `${program.name}: its answer is not understood` };
  const found = items.map((item) => dialect.read(item as Fields)).filter((r) => r !== null);
  return found.find((r) => r.state === 'open') ?? found.find((r) => r.state === 'merged') ?? found[0] ?? null;
}

// Have a request made of the branch, or renew the text of the one that is open.
// `oldText` says why the text there is still the one from before: no reason to say that there is no request.
export async function openRequest(program: Program, branch: string, mainLine: string, content: RequestText): Promise<{ address: string; oldText: string | null } | ProgramProblem> {
  const dialect = DIALECTS[program.name];
  const body = `${asMarkdown(content)}\n`;
  const there = await findRequest(program, branch);
  if (there !== null && 'problem' in there) return there;
  if (there?.state === 'open') {
    const renewed = await run(program, dialect.edit(there.number, content.title), body);
    return { address: there.address, oldText: 'problem' in renewed ? renewed.problem : null };
  }
  const made = await run(program, dialect.create(branch, mainLine, content.title), body);
  if ('problem' in made) return made;
  const address = /https?:\/\/\S+/.exec(made.stdout)?.[0];
  if (address !== undefined && opensRequest(address)) return { address, oldText: null };
  const now = await findRequest(program, branch);
  return now === null ? { problem: `${program.name}: it says that the request was made, and there is none` } : 'problem' in now ? now : { address: now.address, oldText: null };
}

// Close the open request of a branch without a merge: its address, or null where none is open.
export async function closeRequest(program: Program, branch: string): Promise<{ closed: string | null } | ProgramProblem> {
  const there = await findRequest(program, branch);
  if (there !== null && 'problem' in there) return there;
  if (there?.state !== 'open') return { closed: null };
  const done = await run(program, DIALECTS[program.name].close(there.number));
  return 'problem' in done ? done : { closed: there.address };
}
