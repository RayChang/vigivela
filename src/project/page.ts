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
// A package that asks for one of these draws a page; one that only answers requests has a `dev` as well.
const DRAWS = ['react-dom', 'preact', 'vue', 'svelte', 'solid-js', 'lit', '@angular/core', 'astro', 'next', 'nuxt'];

// How far the folders are looked through.
const MOST_DEEP = 4;
const MOST_FOLDERS = 2_000;

export interface PageCommands {
  // The project's own, else the only one there is, else the only one of a package that draws a page.
  proposed: string | null;
  // The project's own first, then those of packages that draw a page.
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
const quoted = (path: string): string => (/^[\w./@+-]+$/.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`);

function scriptOf({ scripts }: Record<string, unknown>): string | undefined {
  return isRecord(scripts) ? SCRIPTS.find((name) => typeof scripts[name] === 'string') : undefined;
}

// The folders with a package.json, relative to the project; what is installed and what is hidden is passed over.
function packagesIn(root: string): string[] {
  const packages: string[] = [];
  let seen = 0;
  let level = [''];
  for (let deep = 0; deep < MOST_DEEP; deep += 1) {
    const next: string[] = [];
    for (const at of level) {
      let entries: string[] = [];
      try {
        entries = readdirSync(join(root, at), { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== 'node_modules' && !e.name.startsWith('.')).map((e) => e.name);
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

// The packages the project names as its own; where it names none, those in the folders directly in it.
function memberOf(root: string, own: Record<string, unknown>): (dir: string) => boolean {
  const { workspaces } = own;
  const named = [isRecord(workspaces) ? workspaces.packages : workspaces, parsed(readAt(join(root, 'pnpm-workspace.yaml')), Bun.YAML.parse).packages];
  const patterns = named.flatMap((list) => (Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string') : [])).map((p) => p.replace(/^(!?)(?:\.\/)+/, '$1').replace(/\/+$/, ''));
  if (patterns.length === 0) return (dir) => !dir.includes('/');
  const globs = (out: boolean): Bun.Glob[] => patterns.filter((p) => p.startsWith('!') === out).map((p) => new Bun.Glob(p.replace(/^!/, '')));
  const [into, out] = [globs(false), globs(true)];
  return (dir) => into.some((g) => g.match(dir)) && !out.some((g) => g.match(dir));
}

export function pageCommandsOf(root: string): PageCommands {
  const own = packageAt(root);
  const manager = managerOf(root) ?? 'npm';
  const script = scriptOf(own);
  const first = script === undefined ? [] : [`${manager} run ${script}`];
  const packages = packagesIn(root).filter(memberOf(root, own)).flatMap((dir) => {
    const has = packageAt(join(root, dir));
    const name = scriptOf(has);
    if (name === undefined) return [];
    const draws = [has.dependencies, has.devDependencies].some((asks) => isRecord(asks) && DRAWS.some((library) => Object.hasOwn(asks, library)));
    return [{ command: `cd ${quoted(dir)} && ${managerOf(join(root, dir)) ?? manager} run ${name}`, draws }];
  });
  const drawing = packages.filter((p) => p.draws).map((p) => p.command);
  const others = packages.filter((p) => !p.draws).map((p) => p.command);
  const found = [...first, ...drawing, ...others];
  return { proposed: first[0] ?? (found.length === 1 ? found[0] : drawing.length === 1 ? drawing[0] : null) ?? null, found };
}
