// `vigivela skill`: put the skill with which a coding agent places orders into a project, bring it up to date, or take it
// away. The skill runs it first each time, so what it prints is read by an agent as often as by a person.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { connect, readControlToken, rpc } from '../client/client.ts';
import type { ProjectRecord } from '../core/contracts.ts';
import { EXIT, VigivelaError } from '../core/errors.ts';
import { resolvePaths } from '../core/paths.ts';
import { VERSION } from '../core/version.ts';
import { git } from '../engine/repository.ts';
import { DRAFTS_DIR, excludeText, installSkill, OWNER_PLACES, removeSkill, savedOrders, SKILL_DIR, SKILL_FILE, SKILL_LINK, type Installed, type SavedOrder } from '../project/skill.ts';
import { plain } from './format.ts';

// The registered project this directory lies in. A service of an earlier version does not know the question, and would
// show the worker of an order what is written here.
async function projectHere(): Promise<ProjectRecord> {
  const paths = resolvePaths();
  const health = await connect({ paths, autostart: process.env.VIGIVELA_NO_AUTOSTART !== '1' });
  try {
    return await rpc<ProjectRecord>(paths.socketPath, 'project.show', { cwd: process.cwd() }, undefined, { via: 'cli', token: readControlToken(paths) });
  } catch (error) {
    if (!(error instanceof VigivelaError) || error.code !== 'invalid_request' || !/Unknown method/.test(error.message)) throw error;
    throw new VigivelaError(
      'service_mismatch',
      `The running service is of version ${health.version}, and this program of ${VERSION}. Stop it with "vigivela service stop"; the next command starts the new one, and open orders go on.`,
    );
  }
}

// Keep `places` of the project out of git on this machine, and nothing else this program kept out before. Null where the
// project is not in a repository; else whether git leaves them out now, or why not.
async function keepOutOfGit(root: string, places: readonly string[]): Promise<{ file: string; problem: string | null } | null> {
  const asked = await git(root, ['rev-parse', '--show-prefix', '--git-path', 'info/exclude']).catch(() => null);
  if (asked === null || asked.code !== 0) return null;
  const [prefix = '', path = ''] = asked.stdout.split('\n');
  const file = resolve(root, path);
  try {
    let text = '';
    try {
      text = readFileSync(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const wanted = excludeText(text, prefix, places);
    if (wanted !== text) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, wanted);
    }
    return { file, problem: null };
  } catch (error) {
    return { file, problem: (error as Error).message };
  }
}

export function installedWords(r: Installed): string[] {
  const own = 'was changed by hand since Vigivela wrote it';
  switch (r.did) {
    case 'installed':
      return [`The skill is in this project now: ${SKILL_FILE}.`, '  In Claude Code: /vigivela   In Codex CLI: $vigivela   Or say "place an order with Vigivela".', '  An agent that is open already may have to be started again to see it.'];
    case 'updated':
      return [`The skill was updated to version ${VERSION}${r.was === null || r.was === VERSION ? '' : ` (it was ${r.was})`}. An agent that works by it reads ${SKILL_FILE} again before it goes on.`];
    case 'replaced':
      return [`The skill was replaced by the one of version ${VERSION}. The changed one is kept: ${r.kept}. An agent that works by it reads ${SKILL_FILE} again before it goes on.`];
    case 'current':
      return ['The skill is up to date.'];
    case 'left':
      if (r.was === null) return [`For the user to decide: ${SKILL_FILE} is there already, and Vigivela did not write it. It was left as it is. "vigivela skill --replace" puts Vigivela's in its place, and keeps this one beside it.`];
      if (r.newer) return [`For the user to decide: the skill ${own}, and version ${VERSION} has another text. It was left as it is. "vigivela skill --replace" puts the new one in its place, and keeps the changed one beside it.`];
      return [`The skill ${own}. There is no newer one.`];
  }
}

export function savedWords(saved: readonly SavedOrder[]): string[] {
  if (saved.length === 0) return ['Orders saved and not placed yet: none.'];
  return [`Orders saved and not placed yet, in ${DRAFTS_DIR}:`, ...saved.map((s) => `  ${s.name}${s.after === null ? '' : `, after ${s.after}`}`)];
}

export async function cmdSkill(args: string[]): Promise<number> {
  let values;
  try {
    ({ values } = parseArgs({ args, strict: true, options: { replace: { type: 'boolean' }, remove: { type: 'boolean' } } }));
  } catch (error) {
    throw new VigivelaError('usage', `${(error as Error).message} Run "vigivela help".`);
  }
  if (values.replace && values.remove) throw new VigivelaError('usage', '--replace and --remove do not go together.');
  const { root } = await projectHere();
  const say = (lines: readonly string[]): void => void process.stdout.write(`${plain(lines.join('\n'))}\n`);

  if (values.remove) {
    const removed = removeSkill(root);
    if (removed.did === 'left') throw new VigivelaError('invalid_request', `Nothing was removed: Vigivela did not write ${SKILL_FILE}.`);
    const saved = savedOrders(root);
    // What stays, changed texts and saved orders, is still nobody else's.
    await keepOutOfGit(root, [SKILL_DIR, DRAFTS_DIR].filter((place) => existsSync(join(root, place))));
    say([
      removed.did === 'removed' ? 'The skill was removed from this project.' : 'The skill is not in this project.',
      ...(removed.kept === null ? [] : [`It was changed by hand, and that text is kept: ${removed.kept}`]),
      ...(saved.length > 0 ? savedWords(saved) : []),
    ]);
    return EXIT.ok;
  }

  // Kept out of git before anything is there to be seen by it.
  const git = await keepOutOfGit(root, OWNER_PLACES);
  const installed = installSkill(root, values.replace ?? false);
  say([
    ...installedWords(installed),
    ...(installed.did === 'installed' && git !== null && git.problem === null ? ['  It stays on this machine: git leaves it out (.git/info/exclude), and .gitignore is as it was.'] : []),
    ...(git !== null && git.problem !== null ? [`  git does not leave it out: ${git.file} could not be changed (${git.problem}).`] : []),
    ...(installed.forClaude ? [] : [`  Claude Code does not see it: something else is at ${SKILL_LINK}.`]),
    ...(Bun.which('vigivela') === null ? ['  The agent calls the program by the name vigivela, which is not on your PATH yet: put a link to it in a directory that is.'] : []),
    ...savedWords(savedOrders(root)),
  ]);
  return EXIT.ok;
}
