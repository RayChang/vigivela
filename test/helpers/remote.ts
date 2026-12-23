// A git server for the tests, on this machine: a bare repository that answers a push as a hosting service does, and the
// same one over HTTP where a password is asked for.
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function gitAt(cwd: string, ...args: string[]): string {
  const run = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`);
  return run.stdout.trim();
}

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

// Serve the bare repositories under `root` over HTTP to whoever brings `password`.
export function httpGit(root: string, password: string, port = 0): HttpGit {
  const backend = join(gitAt(root, '--exec-path'), 'git-http-backend');
  const seen: string[] = [];
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    async fetch(request) {
      const said = /^Basic (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
      const login = said === undefined ? null : Buffer.from(said, 'base64').toString();
      if (login !== null) seen.push(login);
      if (login === null || login.slice(login.indexOf(':') + 1) !== password) return new Response('', { status: 401, headers: { 'www-authenticate': 'Basic realm="git"' } });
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
