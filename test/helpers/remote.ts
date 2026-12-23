// A git server for the tests, on this machine: a bare repository that answers a push as a hosting service does, and the
// same one over HTTP where a password is asked for.
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function gitAt(cwd: string, ...args: string[]): string {
  const run = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`);
  return run.stdout.trim();
}

// The machine's own keeper of passwords is not asked in a test, nor given one to keep. On a Mac git hands an accepted password
// to the keychain, and for a home that has none the system shows its owner a window and waits for them.
export const withoutStoredLogins = (dir: string): void => void gitAt(dir, 'config', 'credential.helper', '');

export interface BareOptions {
  // What the server says of a push, as a service names the address of a request. `$branch` is the branch pushed.
  says?: string | null;
  takesOptions?: boolean;
}

// A bare repository. What each push asked for with -o is written to `pushes` in it, one line for each push.
export function bareRepository(at: string, { says = null, takesOptions = true }: BareOptions = {}): string {
  mkdirSync(dirname(at), { recursive: true });
  gitAt(dirname(at), 'init', '--quiet', '--bare', '--initial-branch=main', at);
  gitAt(at, 'config', 'receive.advertisePushOptions', String(takesOptions));
  gitAt(at, 'config', 'http.receivepack', 'true');
  const hook = `#!/bin/sh
while read old new ref; do branch="\${ref#refs/heads/}"; done
{ printf '%s' "$branch"; i=0; while [ "$i" -lt "\${GIT_PUSH_OPTION_COUNT:-0}" ]; do eval "o=\\$GIT_PUSH_OPTION_$i"; printf '\\t%s' "$o"; i=$((i+1)); done; echo; } >> pushes
${says === null ? '' : `echo "${says}"`}
`;
  writeFileSync(join(at, 'hooks/post-receive'), hook);
  chmodSync(join(at, 'hooks/post-receive'), 0o755);
  return at;
}

export interface HttpGit {
  // `http://127.0.0.1:<port>`
  web: string;
  // The user and password of every request that brought one, as `user:password`.
  seen: string[];
  stop: () => void;
}

// Serve the bare repositories under `root` over HTTP to whoever brings `password`, or to everybody where that is null.
export function httpGit(root: string, password: string | null, port = 0): HttpGit {
  const backend = join(gitAt(root, '--exec-path'), 'git-http-backend');
  const seen: string[] = [];
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    async fetch(request) {
      const said = /^Basic (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
      const login = said === undefined ? null : Buffer.from(said, 'base64').toString();
      if (login !== null) seen.push(login);
      if (password !== null && login?.slice(login.indexOf(':') + 1) !== password) return new Response('', { status: 401, headers: { 'www-authenticate': 'Basic realm="git"' } });
      const url = new URL(request.url);
      const child = spawn(backend, [], {
        env: {
          PATH: process.env.PATH,
          GIT_PROJECT_ROOT: root,
          GIT_HTTP_EXPORT_ALL: '1',
          REMOTE_USER: 'owner',
          REQUEST_METHOD: request.method,
          PATH_INFO: url.pathname,
          QUERY_STRING: url.search.slice(1),
          CONTENT_TYPE: request.headers.get('content-type') ?? '',
          HTTP_CONTENT_ENCODING: request.headers.get('content-encoding') ?? '',
          GIT_PROTOCOL: request.headers.get('git-protocol') ?? '',
        },
      });
      child.stdin.end(Buffer.from(await request.arrayBuffer()));
      const chunks: Buffer[] = [];
      for await (const chunk of child.stdout) chunks.push(chunk as Buffer);
      const answer = Buffer.concat(chunks);
      const end = answer.indexOf('\r\n\r\n');
      const headers = new Headers();
      let status = 200;
      for (const line of answer.subarray(0, end).toString().split('\r\n')) {
        const [name = '', value = ''] = line.split(/:\s*/, 2);
        if (name.toLowerCase() === 'status') status = Number.parseInt(value, 10);
        else headers.append(name, value);
      }
      return new Response(answer.subarray(end + 4), { status, headers });
    },
  });
  return { web: `http://127.0.0.1:${server.port}`, seen, stop: () => void server.stop(true) };
}

// A request as the stand-in of `gh` or `glab` keeps it, in the words of the service.
export interface StandInRequest {
  number: number;
  branch: string;
  base: string;
  title: string;
  body: string;
  state: string;
  commit: string | null;
}

export interface ProgramStandIn {
  // The directory to put on the PATH.
  dir: string;
  requests: () => StandInRequest[];
  // Change what the service holds.
  change: (edit: (requests: StandInRequest[]) => void) => void;
  // Every call: its arguments, and the variables that carry a token.
  calls: () => { args: string[]; tokens: Record<string, string> }[];
  // Have each call end in this error; null lets them work again.
  fail: (error: string | null) => void;
}

// A program that answers as `gh` or `glab` does for the few commands Vigivela gives it.
export function programStandIn(dir: string, name: 'gh' | 'glab'): ProgramStandIn {
  mkdirSync(dir, { recursive: true });
  const at = (file: string): string => join(dir, `${name}-${file}`);
  const requests = (): StandInRequest[] => JSON.parse(readFileSync(at('requests.json'), 'utf8')) as StandInRequest[];
  writeFileSync(at('requests.json'), '[]');
  writeFileSync(at('calls.jsonl'), '');
  writeFileSync(
    join(dir, name),
    `#!${process.execPath}
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const at = (file) => ${JSON.stringify(join(dir, name))} + '-' + file;
const tokens = Object.fromEntries(['GH_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITLAB_TOKEN'].filter((v) => process.env[v]).map((v) => [v, process.env[v]]));
appendFileSync(at('calls.jsonl'), JSON.stringify({ args, tokens }) + '\\n');
if (existsSync(at('fails'))) { console.error(readFileSync(at('fails'), 'utf8')); process.exit(1); }
const option = (o) => args.find((a) => a.startsWith('--' + o + '='))?.slice(o.length + 3);
const all = JSON.parse(readFileSync(at('requests.json'), 'utf8'));
const save = () => writeFileSync(at('requests.json'), JSON.stringify(all));
const gh = ${JSON.stringify(name === 'gh')};
const address = (n) => 'https://service.example/owner/app/' + (gh ? 'pull/' : '-/merge_requests/') + n;
const [, act, number] = args;
if (act === 'list') {
  const found = all.filter((r) => r.branch === option(gh ? 'head' : 'source-branch'));
  console.log(JSON.stringify(found.map((r) => gh
    ? { number: r.number, state: r.state, url: address(r.number), mergeCommit: r.commit && { oid: r.commit }, isCrossRepository: false }
    : { iid: r.number, state: r.state, web_url: address(r.number), merge_commit_sha: r.commit, squash_commit_sha: null, sha: 'f'.repeat(40), source_project_id: 1, target_project_id: 1 })));
} else if (act === 'create') {
  const body = readFileSync(0, 'utf8');
  all.push({ number: all.length + 1, branch: option(gh ? 'head' : 'source-branch'), base: option(gh ? 'base' : 'target-branch'), title: option('title'), body, state: gh ? 'OPEN' : 'opened', commit: null });
  save();
  console.log(address(all.length));
} else {
  const one = all.find((r) => String(r.number) === number);
  if (act === 'close') one.state = gh ? 'CLOSED' : 'closed';
  else Object.assign(one, { title: option('title'), body: readFileSync(0, 'utf8') });
  save();
}
`,
  );
  chmodSync(join(dir, name), 0o755);
  return {
    dir,
    requests,
    change: (edit) => {
      const all = requests();
      edit(all);
      writeFileSync(at('requests.json'), JSON.stringify(all));
    },
    calls: () => readFileSync(at('calls.jsonl'), 'utf8').split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as { args: string[]; tokens: Record<string, string> }),
    fail: (error) => (error === null ? rmSync(at('fails'), { force: true }) : writeFileSync(at('fails'), error)),
  };
}
