// Which project `vigivela project remove` means, and what it says before it asks (src/cli/project.ts).
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, realpathSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { projectMeant, removalWords } from '../../src/cli/project.ts';
import type { ProjectSummary, RemovalView } from '../../src/core/contracts.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

test('a project is meant by its ID or its directory, through a link and after the directory is gone', async () => {
  const base = realpathSync(await makeTempDir('vgv-meant-'));
  mkdirSync(join(base, 'fox'));
  symlinkSync(join(base, 'fox'), join(base, 'link'));
  const projects = [{ projectId: 'prj_1', root: join(base, 'fox') }, { projectId: 'prj_2', root: join(base, 'gone') }] as ProjectSummary[];
  const meant = (asked: string, cwd = base): string | undefined => projectMeant(projects, asked, cwd)?.projectId;
  assert.deepEqual(['prj_2', 'fox', join(base, 'fox'), 'link', 'gone'].map((asked) => meant(asked)), ['prj_2', 'prj_1', 'prj_1', 'prj_1', 'prj_2']);
  assert.equal(meant('.', join(base, 'fox')), 'prj_1');
  // A directory inside it is not it: nothing is removed by a guess.
  mkdirSync(join(base, 'fox', 'src'));
  assert.equal(meant('fox/src'), undefined);
  assert.equal(meant('fo'), undefined);
  // On a Mac it is the same directory.
  if (!existsSync(join(base, 'FOX'))) assert.equal(meant('FOX'), undefined);
});

test('what is said before a removal counts what goes, and names what stays', () => {
  const view: RemovalView = { schemaVersion: 1, projectId: 'prj_1' as RemovalView['projectId'], root: '/there/fox', missing: false, orders: 3, unfinished: 2, onlyHere: { orders: 1, directory: '/state/orders' }, keys: '/there/fox/.vigivela/secrets', branches: 2, requests: 1 };
  const full = removalWords(view).join('\n');
  assert.match(full, /3 orders, 2 of them not finished/);
  assert.match(full, /stopped where it is/);
  assert.match(full, /1 result holds files that git ignores\..*\/state\/orders/);
  assert.match(full, /Not touched: .*the branches of its orders, and 1 request that is open at the remote\./);
  assert.match(full, /Its keys stay in \/there\/fox\/\.vigivela\/secrets/);
  // Results that went into the directory itself left no branch.
  assert.doesNotMatch(removalWords({ ...view, branches: 0 }).join('\n'), /branches/);
  const none = removalWords({ ...view, orders: 0, unfinished: 0, onlyHere: null, keys: null, branches: 0, requests: 0, missing: true }).join('\n');
  assert.match(none, /not there any more/);
  assert.match(none, /It has no orders/);
  assert.doesNotMatch(none, /Deleted for good|stopped|branches|keys stay/);
});
