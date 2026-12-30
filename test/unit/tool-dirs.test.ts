// Where the owner's tools lie, by the PATH of their own terminal: what is proposed to be shown behind the wall, what of
// it stays hidden, and what a command is told of it. For no one language: a place nobody listed is found as well.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { toolCopies, toolDirs, toolEnvironment, toolLogins } from '../../src/engine/tool-dirs.ts';
import { realPath } from '../../src/engine/wall.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

async function ownersHome(...dirs: string[]): Promise<string> {
  const home = realPath(await makeTempDir('vgv-tools-'));
  for (const dir of dirs) mkdirSync(join(home, dir), { recursive: true });
  return home;
}

// What every wall shows already.
const SYSTEM = ['/usr', '/bin'];
const at = (home: string, ...dirs: string[]): string[] => dirs.map((dir) => join(home, dir));
const path = (home: string, ...dirs: string[]): NodeJS.ProcessEnv => ({ PATH: ['/usr/bin', ...at(home, ...dirs), '/bin'].join(delimiter) });

test('the installation a directory of the PATH belongs to is proposed, whatever the language, and never the home directory', async () => {
  const home = await ownersHome('sdk/flutter/bin', 'sdk/flutter/packages', '.unheard-of/v3/bin', '.unheard-of/v3/lib', 'notes/bin', 'odd/tools', '.local/bin', '.local/lib', 'bin', 'lib', 'secret/bin');
  const env = path(home, 'sdk/flutter/bin', '.unheard-of/v3/bin', 'odd/tools', '.local/bin', 'bin', 'notes/bin', 'gone/bin', 'secret/bin');
  assert.deepEqual(toolDirs({ ...env, PATH: `${env.PATH}${delimiter}${home}${delimiter}relative` }, home, { shown: SYSTEM, hidden: at(home, 'secret'), passing: [] }), at(home, '.local/bin', '.unheard-of/v3', 'bin', 'notes/bin', 'odd/tools', 'sdk/flutter'));
  // What is shown already is not proposed again.
  assert.deepEqual(toolDirs(path(home, 'odd/tools', 'sdk/flutter/bin'), home, { shown: [...SYSTEM, ...at(home, 'sdk')], hidden: [], passing: [] }), at(home, 'odd/tools'));
});

test('a manager of versions is proposed whole, also where the PATH names a link or its shims, and with the packages it fetched', async () => {
  const home = await ownersHome('.pyenv/shims', '.pyenv/versions/3.12/bin', '.cargo/bin', '.rustup/toolchains', 'go/bin', 'go/pkg/mod', '.local/share/fnm/node-versions/v24/installation/bin', '.local/share/fnm/node-versions/v24/installation/lib', 'run');
  symlinkSync(join(home, '.local/share/fnm/node-versions/v24/installation'), join(home, 'run/shell'));
  assert.deepEqual(toolDirs(path(home, '.pyenv/shims', '.cargo/bin', 'go/bin', 'run/shell/bin'), home, { shown: SYSTEM, hidden: [], passing: [] }), at(home, '.cargo', '.local/share/fnm/node-versions/v24/installation', '.pyenv', '.rustup', 'go/bin', 'go/pkg/mod'));
});

test('a directory of a login, of an agent or of the moment is never proposed, also when the PATH names it', async () => {
  const home = await ownersHome('.claude/x/bin', '.config/tool/bin', '.ssh/bin', '.cargo/bin', '.gemini/bin', 'agent/of/mine/bin');
  const passing = realPath(await makeTempDir('vgv-passing-'));
  assert.deepEqual(toolDirs({ CLAUDE_CONFIG_DIR: join(home, 'agent/of/mine'), PATH: [...at(home, '.claude/x/bin', '.config/tool/bin', '.ssh/bin', '.cargo/bin', '.gemini/bin', 'agent/of/mine/bin'), passing].join(delimiter) }, home, { shown: SYSTEM, hidden: [], passing: [passing] }), at(home, '.cargo'));
});

test('the logins that lie among the tools are named, also those that are not there yet', async () => {
  const home = await ownersHome('kept/cargo', '.gradle');
  symlinkSync(join(home, 'kept/cargo'), join(home, '.cargo'));
  const logins = toolLogins({ CARGO_HOME: join(home, 'elsewhere') }, home);
  // A directory that was shown when the variable named it holds its login also for a service that knows nothing of the variable.
  assert.ok(toolLogins({}, home, at(home, 'elsewhere')).includes(join(home, 'elsewhere/credentials.toml')));
  assert.ok(!toolLogins({}, home).includes(join(home, 'elsewhere/credentials.toml')));
  for (const login of at(home, 'kept/cargo/credentials.toml', 'elsewhere/credentials.toml', '.gradle/gradle.properties')) assert.ok(logins.includes(login), login);
});

test('a command is told of the places it is shown, since its own home is another, and of no other', async () => {
  const home = await ownersHome('.cargo/bin', '.rustup', 'go/pkg/mod', 'jdk', 'hidden-jdk');
  const shown = at(home, '.cargo', '.rustup', 'jdk');
  assert.deepEqual(toolEnvironment({ JAVA_HOME: join(home, 'jdk'), GOROOT: join(home, 'hidden-jdk'), CARGO_REGISTRY_TOKEN: 'word', RUSTUP_HOME: join(home, 'not-there') }, home, shown), {
    CARGO_HOME: join(home, '.cargo'),
    JAVA_HOME: join(home, 'jdk'),
  });
  assert.deepEqual(toolEnvironment({}, home, shown), { CARGO_HOME: join(home, '.cargo'), RUSTUP_HOME: join(home, '.rustup') });
});

test('of a tool that writes into its own directory a project that uses it gets a copy, and no other project', async () => {
  const home = await ownersHome('.gradle', '.pub-cache', 'sdk/flutter/bin', 'plain', 'jvm/app', 'mobile/packages/ui');
  writeFileSync(join(home, 'sdk/flutter/bin/flutter'), '', { mode: 0o755 });
  writeFileSync(join(home, 'jvm/app/build.gradle.kts'), '');
  writeFileSync(join(home, 'mobile/packages/ui/pubspec.yaml'), '');
  const env = path(home, 'sdk/flutter/bin');
  const shown = at(home, '.gradle', '.pub-cache', 'sdk/flutter');
  assert.deepEqual(toolCopies(join(home, 'plain'), env, home, shown), []);
  assert.deepEqual(toolCopies(join(home, 'jvm'), env, home, shown), [{ variable: 'GRADLE_USER_HOME', dir: join(home, '.gradle') }]);
  assert.deepEqual(toolCopies(join(home, 'mobile'), env, home, shown), [{ variable: 'PUB_CACHE', dir: join(home, '.pub-cache') }, { variable: 'FLUTTER_ROOT', dir: join(home, 'sdk/flutter') }]);
  // Never of what the owner did not let the wall show.
  assert.deepEqual(toolCopies(join(home, 'mobile'), env, home, at(home, '.gradle')), []);
});
