// `vigivela project remove [<project>]`: the project and every order of it are deleted for good, once its owner typed its name.
import { realpathSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ProjectList, ProjectRemoved, ProjectSummary, RemovalView } from '../core/contracts.ts';
import { EXIT, VigivelaError } from '../core/errors.ts';
import { ask, yesNo } from './interactive.ts';
import { call, currentUser, out } from './login.ts';

const USAGE = 'Usage: vigivela project remove [<project>], with the ID of the project or its directory.';
// What runs is ended first, and a result on its way to its remote is waited for.
const REMOVE_CALL_MS = 10 * 60_000;

const many = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

// The project that is meant, by its ID or its directory, which need not be there any more.
export function projectMeant(projects: readonly ProjectSummary[], asked: string, cwd: string): ProjectSummary | undefined {
  const path = resolve(cwd, asked);
  let real = path;
  try {
    real = realpathSync(path);
  } catch {
    // It is gone: by the path it had.
  }
  return projects.find((p) => p.projectId === asked) ?? projects.find((p) => p.root === real || p.root === path);
}

// What goes and what stays, before anything is asked.
export function removalWords(view: RemovalView): string[] {
  const { orders, unfinished, onlyHere, keys, branches, requests } = view;
  const lines = [`Project:  ${view.root}${view.missing ? ' (this directory is not there any more)' : ''}`, ''];
  if (orders === 0) lines.push('It has no orders. Vigivela forgets the project, with the checks and the rules you accepted for it.');
  else {
    lines.push(`Deleted for good, and nothing can bring it back: ${many(orders, 'order')}${unfinished === 0 ? '' : `, ${unfinished} of them not finished`}, with their reports, usage and records, and the checks and the rules you accepted for the project.`);
    if (unfinished > 0) lines.push('What is not finished is stopped where it is. What it wrote so far goes too, unless it is on a branch.');
    if (onlyHere) lines.push(`${many(onlyHere.orders, 'result')} hold${onlyHere.orders === 1 ? 's' : ''} files that git ignores. They are on no branch, only in ${onlyHere.directory}, and go too: copy what you need first.`);
  }
  lines.push(`Not touched: the project's directory, its code${branches === 0 ? '' : ', the branches of its orders'}${requests === 0 ? '' : `, and ${many(requests, 'request')} that ${requests === 1 ? 'is' : 'are'} open at the remote`}.`);
  if (keys !== null) lines.push(`Its keys stay in ${keys}, and no agent is shown them.`);
  return lines;
}

export async function cmdProject(args: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, strict: true, options: { json: { type: 'boolean' } } });
  } catch (error) {
    throw new VigivelaError('usage', (error as Error).message);
  }
  const [action, asked, ...more] = parsed.positionals;
  if (action !== 'remove' || more.length > 0) throw new VigivelaError('usage', USAGE);
  let where: { cwd: string } | { projectId: string } = { cwd: process.cwd() };
  if (asked !== undefined) {
    const { projects } = await call<ProjectList>('projects.list', {});
    const meant = projectMeant(projects, asked, process.cwd());
    if (!meant) throw new VigivelaError('project_not_registered', `No project is registered as ${asked}. All of them: vigivela projects.`, { project: asked });
    where = { projectId: meant.projectId };
  }
  const view = await call<RemovalView>('project.removal', where);
  if (parsed.values.json) {
    process.stdout.write(`${JSON.stringify(view, null, 2)}\n`);
    return EXIT.ok;
  }
  for (const line of removalWords(view)) out(line);
  out();
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new VigivelaError('usage', 'Nothing was removed: this asks its owner first, so run it in a terminal.');
  const name = basename(view.root);
  const agreed = view.orders === 0 ? await yesNo('Remove it? [y/N] ', false) : (await ask(`Type the project's name (${name}) to remove it, or press Enter to leave it: `))?.trim() === name;
  if (!agreed) {
    out('Nothing was removed.');
    return EXIT.failure;
  }
  const { orders, left } = await call<ProjectRemoved>('project.remove', { projectId: view.projectId, orders: view.orders, requester: currentUser() }, REMOVE_CALL_MS);
  out(`Removed: the project${orders === 0 ? '' : ` and ${many(orders, 'order')}`}.`);
  if (left.length > 0) out(`Still there, and tried again when the service starts: ${left.join(', ')}`);
  return EXIT.ok;
}
