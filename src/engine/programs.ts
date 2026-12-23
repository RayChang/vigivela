// The owner's own `gh` or `glab`, where they named one for the project (`vigivela config delivery gh`). It does what
// plain git cannot: open a request at GitHub, renew its text, see that it was closed without a merge, and close it.
// Vigivela never merges with it. The program brings its own login, or gets the project's token by its environment.
import { execFile } from 'node:child_process';
import type { ProjectRemote, RequestProgram } from '../core/contracts.ts';
import { asMarkdown, opensRequest, type RequestText } from './request-text.ts';

export type ProgramName = Exclude<RequestProgram, 'git'>;

export interface Program {
  name: ProgramName;
  root: string;
  remote: ProjectRemote;
  token: string | null;
  signal?: AbortSignal;
}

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
  env: (remote: ProjectRemote, token: string | null) => Record<string, string>;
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
    env: ({ host }, token) => ({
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

function run(program: Program, args: string[], input = ''): Promise<{ stdout: string } | ProgramProblem> {
  const { name, root, remote, token, signal } = program;
  const dialect = DIALECTS[name];
  return new Promise((resolve) => {
    const child = execFile(
      name,
      [...args, `--repo=${dialect.repo(remote)}`],
      { cwd: root, env: { ...process.env, NO_COLOR: '1', ...dialect.env(remote, token) }, timeout: TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8', ...(signal ? { signal } : {}) },
      (error, stdout, stderr) => {
        if (!error) return resolve({ stdout });
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return resolve({ problem: `the program ${name} is not found where the service looks for programs (its PATH)` });
        const said = `${stderr}\n${stdout}`.split('\n').map((line) => line.trim()).find((line) => line !== '');
        const why = child.killed ? `it did not end within ${TIMEOUT_MS / 1000} s` : (said ?? `it ended with ${error.code ?? 'an error'}`);
        resolve({ problem: `${name}: ${(token === null ? why : why.replaceAll(token, '***')).slice(0, 300)}` });
      },
    );
    // A program that ends without reading its input is judged by how it ended.
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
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
