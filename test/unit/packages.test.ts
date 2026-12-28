// Whether the packages that are installed are the ones a lock file names. The lock files are what bun 1.4.5, npm 11 and
// pnpm 10 wrote for one project of three packages (2026-12-28), without the parts that are not read.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { capitalized, staleWords } from '../../src/core/words.ts';
import { locksIn, staleIn, type LockFiles, type LockName } from '../../src/project/packages.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

const LOCKS: Record<LockName, string> = {
  'bun.lock': `{
  "lockfileVersion": 2,
  "configVersion": 1,
  "workspaces": {
    "": {
      "name": "top",
      "dependencies": {
        "is-number": "7.0.0",
        "odd": "npm:is-odd@3.0.1",
      },
      "devDependencies": {
        "kind-of": "^6.0.3",
      },
      "optionalDependencies": {
        "fsevents": "2.3.3",
      },
    },
    "apps/web": {
      "name": "@top/web",
      "version": "1.0.0",
      "dependencies": {
        "is-number": "6.0.0",
        "tool": "*",
      },
    },
    "lib/tool": {
      "name": "tool",
      "version": "1.0.0",
      "dependencies": {
        "kind-of": "5.1.0",
      },
    },
  },
  "packages": {
    "@top/web": ["@top/web@workspace:apps/web"],

    "fsevents": ["fsevents@2.3.3", "", { "os": "darwin", "hasInstallScript": true }, "sha512-5xo=="],

    "is-number": ["is-number@7.0.0", "", {}, "sha512-41C=="],

    "kind-of": ["kind-of@6.0.3", "", {}, "sha512-dcS=="],

    "odd": ["is-odd@3.0.1", "", { "dependencies": { "is-number": "^6.0.0" } }, "sha512-CQp=="],

    "tool": ["tool@workspace:lib/tool"],

    "@top/web/is-number": ["is-number@6.0.0", "", {}, "sha512-Wu1=="],

    "odd/is-number": ["is-number@6.0.0", "", {}, "sha512-Wu1=="],

    "tool/kind-of": ["kind-of@5.1.0", "", {}, "sha512-NGE=="],
  }
}
`,
  'package-lock.json': JSON.stringify({
    name: 'top',
    lockfileVersion: 3,
    requires: true,
    packages: {
      '': { name: 'top', workspaces: ['apps/*', 'lib/*'], dependencies: { 'is-number': '7.0.0', odd: 'npm:is-odd@3.0.1' }, devDependencies: { 'kind-of': '^6.0.3' }, optionalDependencies: { fsevents: '2.3.3' } },
      'apps/web': { name: '@top/web', version: '1.0.0', dependencies: { 'is-number': '6.0.0', tool: '*' } },
      'apps/web/node_modules/is-number': { version: '6.0.0' },
      'lib/tool': { version: '1.0.0', dependencies: { 'kind-of': '5.1.0' } },
      'lib/tool/node_modules/kind-of': { version: '5.1.0' },
      'node_modules/@top/web': { resolved: 'apps/web', link: true },
      'node_modules/fsevents': { version: '2.3.3', optional: true, os: ['darwin'] },
      'node_modules/is-number': { version: '7.0.0' },
      'node_modules/kind-of': { version: '6.0.3', dev: true },
      'node_modules/odd': { name: 'is-odd', version: '3.0.1', dependencies: { 'is-number': '^6.0.0' } },
      'node_modules/odd/node_modules/is-number': { version: '6.0.0' },
      'node_modules/tool': { resolved: 'lib/tool', link: true },
    },
  }),
  'pnpm-lock.yaml': `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .:
    dependencies:
      is-number:
        specifier: 7.0.0
        version: 7.0.0
      odd:
        specifier: npm:is-odd@3.0.1
        version: is-odd@3.0.1
    devDependencies:
      kind-of:
        specifier: ^6.0.3
        version: 6.0.3(@babel/core@8.1.9)
    optionalDependencies:
      fsevents:
        specifier: 2.3.3
        version: 2.3.3

  apps/web:
    dependencies:
      is-number:
        specifier: 6.0.0
        version: 6.0.0
      tool:
        specifier: workspace:*
        version: link:../../lib/tool

  lib/tool:
    dependencies:
      kind-of:
        specifier: 5.1.0
        version: 5.1.0
`,
};

const INSTALLED = { 'is-number': '7.0.0', odd: '3.0.1', 'kind-of': '6.0.3', 'apps/web/is-number': '6.0.0', 'lib/tool/kind-of': '5.1.0' };

// Installs each: the last part of the path is the package, what comes before it the package of the project it is for.
async function project(installed: Record<string, string>): Promise<string> {
  const root = await makeTempDir('vigivela-packages-');
  for (const [path, version] of Object.entries(installed)) {
    const at = join(root, dirname(path), 'node_modules', path.split('/').at(-1) ?? '', 'package.json');
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, JSON.stringify({ version }));
  }
  return root;
}

test('what bun, npm and pnpm installed fits their lock files; what is older or missing is named, with the package that asks for it', async () => {
  const same = await project(INSTALLED);
  const other = await project({ ...INSTALLED, 'is-number': '6.0.0', 'lib/tool/kind-of': '6.0.3' });
  rmSync(join(other, 'node_modules/odd'), { recursive: true });
  for (const [lock, text] of Object.entries(LOCKS)) {
    assert.equal(staleIn({ [lock]: text }, same), null, lock);
    const stale = staleIn({ [lock]: text }, other);
    assert.deepEqual([stale?.lock, stale?.install, stale?.count], [lock, `${lock.split(/[.-]/)[0]?.replace('package', 'npm') ?? ''} install`, 3]);
    assert.deepEqual(stale?.packages, [
      { name: 'is-number', in: '', wanted: '7.0.0', installed: '6.0.0' },
      { name: 'odd', in: '', wanted: '3.0.1', installed: null },
      { name: 'kind-of', in: 'lib/tool', wanted: '5.1.0', installed: '6.0.3' },
    ], lock);
    assert.equal(stale && capitalized(staleWords(stale)), `The packages installed in the project are not the ones in ${lock}: is-number is 6.0.0 and not 7.0.0, odd is not installed, kind-of for lib/tool is 6.0.3 and not 5.1.0`);
  }
});

test('a package installed for everybody serves a package of the project too, and a project without packages of its own has its dependencies at the top', async () => {
  const root = await project({ zod: '4.0.0' });
  const npm = { packages: { 'apps/web': { dependencies: { zod: '^4.0.0' } }, 'node_modules/zod': { version: '4.0.0' } } };
  assert.equal(staleIn({ 'package-lock.json': JSON.stringify(npm) }, root), null);
  const pnpm = 'dependencies:\n  zod:\n    specifier: ^4.0.0\n    version: 4.0.1\n';
  assert.deepEqual(staleIn({ 'pnpm-lock.yaml': pnpm }, root)?.packages, [{ name: 'zod', in: '', wanted: '4.0.1', installed: '4.0.0' }]);
  // Of two lock files one is left over: the project goes by the one that fits.
  assert.equal(staleIn({ 'package-lock.json': JSON.stringify(npm), 'pnpm-lock.yaml': pnpm }, root), null);
});

test('a lock file that says nothing usable says nothing: not read, of another shape, names that lead out of the project', async () => {
  const root = await project({ zod: '4.0.0' });
  const bun = (dependency: string, id: string, dir = ''): LockFiles => ({ 'bun.lock': JSON.stringify({ workspaces: { [dir]: { name: 'x', dependencies: { [dependency]: '1' } } }, packages: { [dependency]: [id] } }) });
  for (const locks of [
    {},
    { 'bun.lock': '{' },
    { 'bun.lock': '[]' },
    { 'package-lock.json': JSON.stringify({ lockfileVersion: 1, dependencies: { zod: { version: '1.0.0' } } }) },
    { 'pnpm-lock.yaml': 'a: [' },
    bun('../../etc', 'x@1.0.0'),
    bun('zod', 'zod@github:colinhacks/zod#abc'),
    bun('zod', 'zod@1.0.0', '../elsewhere'),
    bun('zod', 'zod@1.0.0', 'apps/\u001b[2J'),
    bun('zod', 'zod@1.0.0\u001b[2J'),
  ] satisfies LockFiles[]) assert.equal(staleIn(locks, root), null, JSON.stringify(locks));
  assert.equal(staleIn(bun('zod', 'zod@1.0.0'), root)?.count, 1, 'the shape itself is read');
  writeFileSync(join(root, 'bun.lock'), 'x');
  assert.deepEqual(locksIn(root), { 'bun.lock': 'x' });
});
