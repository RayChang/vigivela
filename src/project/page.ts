// The command that starts the page of a project, as its package.json has it: proposed at `vigivela init`, never run here.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const SCRIPTS = ['dev', 'start', 'preview', 'serve'];
const MANAGERS: [string, string][] = [
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
];

export function pageCommandOf(root: string): string | null {
  let scripts: unknown;
  try {
    scripts = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts?: unknown } | null)?.scripts;
  } catch {
    return null;
  }
  if (typeof scripts !== 'object' || scripts === null) return null;
  const script = SCRIPTS.find((name) => typeof (scripts as Record<string, unknown>)[name] === 'string');
  if (script === undefined) return null;
  const manager = MANAGERS.find(([lock]) => existsSync(join(root, lock)))?.[1] ?? 'npm';
  return `${manager} run ${script}`;
}
