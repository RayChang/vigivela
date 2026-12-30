// The skill with which a coding agent places orders (src/project/skill.ts): what installing it, bringing it up to date
// and taking it away does to a project, and that its text speaks of commands this program has.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { discoverSources, skillName } from '../../src/project/discovery.ts';
import { DRAFTS_DIR, excludeText, installSkill, marked, removeSkill, savedOrders, SKILL_DIR, SKILL_FILE, SKILL_LINK } from '../../src/project/skill.ts';
import SHIPPED from '../../src/project/skill.md' with { type: 'text' };
import { cleanup, makeTempDir, ROOT } from '../helpers/harness.ts';

afterEach(cleanup);

const OLD = '---\nname: vigivela\n---\nold\n';
const project = (): Promise<string> => makeTempDir('vgv-unit-');
const text = (root: string, path: string = SKILL_FILE): string => readFileSync(join(root, path), 'utf8');

test('the skill is written once for both agents, and brought up to date where nobody changed it', async () => {
  const root = await project();
  assert.deepEqual(installSkill(root, false, OLD, '0.4.0'), { did: 'installed', was: null, newer: false, kept: null, forClaude: true });
  assert.equal(readlinkSync(join(root, SKILL_LINK)), '../../.agents/skills/vigivela');
  assert.equal(text(root, `${SKILL_LINK}/SKILL.md`), marked(OLD, '0.4.0'));
  assert.equal(installSkill(root, false, OLD, '0.4.1').did, 'current');
  assert.deepEqual(installSkill(root, false, SHIPPED, '0.5.0'), { did: 'updated', was: '0.4.0', newer: false, kept: null, forClaude: true });
  assert.equal(text(root), marked(SHIPPED, '0.5.0'));
  assert.deepEqual(readdirSync(join(root, SKILL_DIR)), ['SKILL.md']);
});

test('a text that was changed by hand is left, and said to be behind only where there is a newer one; it is replaced on request and kept', async () => {
  const root = await project();
  installSkill(root, false, OLD, '0.4.0');
  const mine = text(root).replace('old', 'mine');
  writeFileSync(join(root, SKILL_FILE), mine);
  assert.deepEqual(installSkill(root, false, OLD, '0.4.1'), { did: 'left', was: '0.4.0', newer: false, kept: null, forClaude: true });
  assert.deepEqual(installSkill(root, false, SHIPPED, '0.5.0'), { did: 'left', was: '0.4.0', newer: true, kept: null, forClaude: true });
  assert.equal(text(root), mine);
  assert.deepEqual(installSkill(root, true, SHIPPED, '0.5.0'), { did: 'replaced', was: '0.4.0', newer: false, kept: `${SKILL_FILE}.old`, forClaude: true });
  assert.deepEqual([text(root), text(root, `${SKILL_FILE}.old`)], [marked(SHIPPED, '0.5.0'), mine]);
  // Lines added below the mark are a change like any other.
  writeFileSync(join(root, SKILL_FILE), `${marked(OLD, '0.4.0')}mine too\n`);
  assert.deepEqual(installSkill(root, false, OLD, '0.4.1'), { did: 'left', was: '0.4.0', newer: false, kept: null, forClaude: true });
  // A second one does not write over the first.
  writeFileSync(join(root, SKILL_FILE), 'of somebody else\n');
  assert.deepEqual(installSkill(root, false, SHIPPED, '0.5.0'), { did: 'left', was: null, newer: true, kept: null, forClaude: true });
  assert.equal(installSkill(root, true, SHIPPED, '0.5.0').kept, `${SKILL_FILE}.old-2`);
  assert.equal(text(root, `${SKILL_FILE}.old`), mine);
});

test('one directory of skills for both agents needs no link; what else lies there is left, and nothing is written out of the project', async () => {
  const shared = await project();
  mkdirSync(join(shared, '.agents/skills'), { recursive: true });
  mkdirSync(join(shared, '.claude'));
  symlinkSync('../.agents/skills', join(shared, '.claude/skills'));
  assert.equal(installSkill(shared, false).forClaude, true);
  assert.equal(lstatSync(join(shared, SKILL_DIR)).isDirectory(), true);
  assert.equal(removeSkill(shared).did, 'removed');
  assert.equal(existsSync(join(shared, SKILL_DIR)), false);

  const taken = await project();
  mkdirSync(join(taken, SKILL_LINK), { recursive: true });
  assert.equal(installSkill(taken, false).forClaude, false);
  assert.deepEqual(readdirSync(join(taken, SKILL_LINK)), []);

  for (const link of ['.agents', '.claude/skills']) {
    const [out, elsewhere] = [await project(), await project()];
    mkdirSync(join(out, '.claude'));
    symlinkSync(elsewhere, join(out, link));
    assert.throws(() => installSkill(out, false), (e: Error) => e.message === `Nothing was written: ${link} is a link that leads out of the project.`);
    assert.deepEqual([readdirSync(elsewhere), existsSync(join(out, SKILL_FILE))], [[], false]);
  }

  const odd = await project();
  mkdirSync(join(odd, SKILL_FILE), { recursive: true });
  assert.throws(() => installSkill(odd, true), /^VigivelaError: Nothing was written: \.agents\/skills\/vigivela\/SKILL\.md is no file\.$/);
  assert.deepEqual(removeSkill(odd), { did: 'left', kept: null });
});

test('taking the skill away leaves no trace of it, and keeps a changed text, a skill of somebody else and the saved orders', async () => {
  const root = await project();
  installSkill(root, false);
  assert.deepEqual(removeSkill(root), { did: 'removed', kept: null });
  assert.deepEqual(readdirSync(root), []);
  assert.deepEqual(removeSkill(root), { did: 'absent', kept: null });

  installSkill(root, false);
  mkdirSync(join(root, DRAFTS_DIR), { recursive: true });
  writeFileSync(join(root, DRAFTS_DIR, 'a.md'), '# Goal\nx\n');
  writeFileSync(join(root, SKILL_FILE), `mine\n${text(root)}`);
  assert.deepEqual(removeSkill(root), { did: 'removed', kept: `${SKILL_FILE}.old` });
  assert.deepEqual([existsSync(join(root, '.claude')), savedOrders(root).length], [false, 1]);

  writeFileSync(join(root, SKILL_FILE), 'of somebody else\n');
  assert.deepEqual(removeSkill(root), { did: 'left', kept: null });
  assert.equal(text(root), 'of somebody else\n');
});

test('git is told once what stays on this machine, in a project at the top of a repository or below it, and nothing of the owner is touched', () => {
  const theirs = '# git ls-files --others\n*.log';
  const one = excludeText(theirs, '');
  assert.match(one, /^# git ls-files --others\n\*\.log\n# Vigivela: [^\n]+\n\/\.agents\/skills\/vigivela\n\/\.claude\/skills\/vigivela\n\/\.vigivela\/drafts\n$/);
  assert.equal(excludeText(one, ''), one);
  const two = excludeText(one, 'apps/[web]/');
  assert.ok(two.startsWith(one) && two.endsWith('\n/apps/\\[web\\]/.vigivela/drafts\n'), two);
  const crlf = one.replaceAll('\n', '\r\n');
  assert.equal(excludeText(crlf, ''), crlf);
  // A line the owner wrote before is not written again.
  assert.equal(excludeText('/.agents/skills/vigivela\n', '').match(/agents/g)?.length, 2, 'the line itself, and the word in the comment');
});

test('orders that are saved and not placed yet are named, with the one each waits for', async () => {
  const root = await project();
  assert.deepEqual(savedOrders(root), []);
  mkdirSync(join(root, DRAFTS_DIR), { recursive: true });
  writeFileSync(join(root, DRAFTS_DIR, 'page.md'), '<!-- after: list (ord_1) -->\n# Goal\nA page.\n');
  writeFileSync(join(root, DRAFTS_DIR, 'other.md'), '# Goal\nx <!-- after: nothing -->\n');
  writeFileSync(join(root, DRAFTS_DIR, 'notes.txt'), 'x');
  assert.deepEqual(savedOrders(root), [{ name: 'other', after: null }, { name: 'page', after: 'list (ord_1)' }]);
});

test('the skill is no source of an order: its worker must not place any', async () => {
  const root = await project();
  installSkill(root, false);
  assert.deepEqual(discoverSources(root), { contextSources: [], skills: [], skipped: [] });
});

test('the text has a head both agents read, and names only commands and options this program has', () => {
  assert.equal(skillName(SHIPPED, ''), 'vigivela');
  const head = /^---\n([\s\S]*?)\n---\n/.exec(SHIPPED)?.[1] ?? '';
  // A value with ": " in it would have to be quoted, and the head would not be read.
  for (const line of head.split('\n')) assert.match(line, /^[a-z-]+: (?!.*: )/, line);
  const usage = /const USAGE = `([\s\S]*?)`;\n/.exec(readFileSync(join(ROOT, 'src/cli/main.ts'), 'utf8'))?.[1] ?? '';
  const named = [...SHIPPED.matchAll(/`vigivela ([a-z]+)([^`]*)`/g)];
  assert.ok(named.length > 10);
  // Large work is told of before it is placed.
  assert.match(SHIPPED, /^A major refactor, a migration or a new architecture is large work\. Tell the user so before you place it, and offer to write it as several orders that depend on each other\./m);
  for (const [whole, command, rest = ''] of named) {
    const entry = usage.split(/\n(?= {2}vigivela )/).filter((part) => part.startsWith(`  vigivela ${command} `) || part.startsWith(`  vigivela ${command}\n`)).join('\n');
    assert.notEqual(entry, '', `${whole} is in no line of "vigivela help"`);
    for (const [option] of rest.matchAll(/--[a-z-]+/g)) assert.ok(entry.includes(option), `${whole}: ${option} is not in its help`);
  }
});
