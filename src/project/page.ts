// The commands that start a page of a project, as its package.json files have them: proposed at `vigivela init`, never run
// here. A project of several packages often has none at its root, so its packages are looked at too.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord } from '../executor/adapter.ts';

const SCRIPTS = ['dev', 'start', 'preview', 'serve'];
const MANAGERS: [string, string][] = [
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['package-lock.json', 'npm'],
];
// Programs that serve a page. A package that only answers requests or is only compiled has a `dev` as well, so what it
// starts tells them apart, as far as a proposal needs.
const SERVES = /(?:^|[\s/"'])(?:vite|next|nuxi?t?|astro|react-router|remix|svelte-kit|vinxi|gatsby|parcel|rsbuild|react-scripts|vue-cli-service|webpack-dev-server|webpack\s+serve|rspack\s+serve|ng\s+serve|eleventy)(?=$|[\s"':])(?!\s+(?:build|optimize|prepare|generate|lint|typegen)\b)/;

// How far the folders are looked through; what is built or fetched is passed over.
const DEEP = { named: 4, unnamed: 2 };
const MOST_FOLDERS = 2_000;
const PASSED_OVER = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'vendor', 'target']);

export interface PageCommands {
  // The project's own, else the only one that serves a page as far as its script tells.
  proposed: string | null;
  // All of them: the project's own first, then those that serve a page, then the others.
  found: string[];
}

const readAt = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
};

function parsed(text: string | null, parse: (text: string) => unknown): Record<string, unknown> {
  try {
    const value = text === null ? null : parse(text);
    return isRecord(value) ? value : {};
  } catch {
    return {};
  }
}

const packageAt = (dir: string): Record<string, unknown> => parsed(readAt(join(dir, 'package.json')), JSON.parse);
const managerOf = (dir: string): string | undefined => MANAGERS.find(([lock]) => existsSync(join(dir, lock)))?.[1];
// As a shell takes it; `cd` would read a leading dash as an option.
const placed = (dir: string): string => {
  const path = dir.startsWith('-') ? `./${dir}` : dir;
  return /^[\w./@+-]+$/.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`;
};

function scriptOf({ scripts }: Record<string, unknown>): { name: string; runs: string } | undefined {
  if (!isRecord(scripts)) return undefined;
  for (const name of SCRIPTS) {
    const runs = scripts[name];
    if (typeof runs === 'string') return { name, runs };
  }
  return undefined;
}

// The folders with a package.json, relative to the project. One whose name holds what no terminal shows is passed over.
function packagesIn(root: string, most: number): string[] {
  const packages: string[] = [];
  let seen = 0;
  let level = [''];
  for (let deep = 0; deep < most; deep += 1) {
    const next: string[] = [];
    for (const at of level) {
      let entries: string[] = [];
      try {
        entries = readdirSync(join(root, at), { withFileTypes: true }).filter((e) => e.isDirectory() && !PASSED_OVER.has(e.name) && !e.name.startsWith('.') && !/\p{C}/u.test(e.name)).map((e) => e.name);
      } catch {
        // One that may not be read has nothing to propose.
      }
      for (const name of entries.sort()) {
        if ((seen += 1) > MOST_FOLDERS) return packages;
        const dir = at === '' ? name : `${at}/${name}`;
        next.push(dir);
        if (existsSync(join(root, dir, 'package.json'))) packages.push(dir);
      }
    }
    level = next;
  }
  return packages;
}

// What the project names as its packages. Its tools hold a pattern against the path of a package.json, and strip a leading
// slash.
function patternsOf(root: string, own: Record<string, unknown>): string[] {
  const { workspaces } = own;
  const named = [isRecord(workspaces) ? workspaces.packages : workspaces, parsed(readAt(join(root, 'pnpm-workspace.yaml')), Bun.YAML.parse).packages];
  return named.flatMap((list) => (Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string') : [])).map((p) => `${p.replace(/^(!?)\.?\/+/, '$1').replace(/\/+$/, '')}/package.json`);
}

// The packages of the project: those it names, else every one in the folders near its root.
function membersOf(root: string, own: Record<string, unknown>): string[] {
  const patterns = patternsOf(root, own);
  if (patterns.length === 0) return packagesIn(root, DEEP.unnamed);
  const globs = (out: boolean): Bun.Glob[] => patterns.filter((p) => p.startsWith('!') === out).map((p) => new Bun.Glob(p.replace(/^!/, '')));
  const [into, out] = [globs(false), globs(true)];
  return packagesIn(root, DEEP.named).filter((dir) => into.some((g) => g.match(`${dir}/package.json`)) && !out.some((g) => g.match(`${dir}/package.json`)));
}

export function pageCommandsOf(root: string): PageCommands {
  const own = packageAt(root);
  const manager = managerOf(root) ?? 'npm';
  const script = scriptOf(own);
  const first = script === undefined ? [] : [`${manager} run ${script.name}`];
  const members = membersOf(root, own).flatMap((dir) => {
    const has = scriptOf(packageAt(join(root, dir)));
    return has === undefined ? [] : [{ command: `cd ${placed(dir)} && ${managerOf(join(root, dir)) ?? manager} run ${has.name}`, serves: SERVES.test(has.runs) }];
  });
  const serving = members.filter((m) => m.serves).map((m) => m.command);
  const others = members.filter((m) => !m.serves).map((m) => m.command);
  return { proposed: first[0] ?? (serving.length === 1 ? serving[0] : null) ?? null, found: [...first, ...serving, ...others] };
}

const COLORS = /\u001b\[[0-9;?]*[A-Za-z]/g;
// Said by the server of the page itself. Something must follow it: what comes in pieces may be cut in the middle of its port.
const ADDRESS = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d+)?(?:\/[^\s"'<>)\]]*)?(?=[\s"'<>),.;])/;

// The address of a page in what its server wrote, as a browser on this machine takes it; null where none is in it.
export function addressIn(text: string): string | null {
  const found = ADDRESS.exec(text.replace(COLORS, ''))?.[0];
  return found ? found.replace(/[.,;]+$/, '').replace(/^(https?:\/\/)(?:0\.0\.0\.0|\[::\])/, '$1localhost') : null;
}
