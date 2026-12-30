// Finding the commands of a project that look like its checks: by reading, never by running (src/project/find-checks.ts).
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { findChecks, type FoundIn } from '../../src/project/find-checks.ts';

function project(texts: Record<string, string | object>, { prefix = '', tools = [] as string[], also = [] as string[] } = {}): FoundIn {
  const files = new Map([...Object.entries(texts).map(([path, text]): [string, string] => [path, typeof text === 'string' ? text : JSON.stringify(text)]), ...also.map((path): [string, string] => [path, ''])]);
  return {
    names: async (dir) => [...new Set([...files.keys()].filter((path) => dir === '' || path.startsWith(`${dir}/`)).map((path) => path.slice(dir === '' ? 0 : dir.length + 1).split('/')[0] as string))],
    text: async (path) => files.get(path) ?? null,
    prefix,
    all: async () => [...files.keys()].filter((path) => prefix === '' || path.startsWith(`${prefix}/`)).map((path) => path.slice(prefix === '' ? 0 : prefix.length + 1)),
    tools: new Set(tools),
  };
}
const scripts = (of: Record<string, string>, more: object = {}): object => ({ scripts: of, ...more });
const flow = (steps: string, job = '', top = ''): string => `on:\n  pull_request:\n${top}jobs:\n  verify:\n${job}    steps:\n${steps}`;
const shown = async (files: FoundIn): Promise<string[]> => (await findChecks(files)).found.map((c) => `${c.turn} ${c.kind} ${c.run.join(' ')}`);
const left = async (files: FoundIn): Promise<string[]> => (await findChecks(files)).leftOut.map((l) => `${l.what}: ${l.why}`);

test('scripts are found by name, with the manager of the lock file, and parts of a kind wait', async () => {
  const files = project({ 'package.json': scripts({ lint: 'eslint .', typecheck: 'tsc', test: 'vitest run', 'test:unit': 'vitest run unit', 'test:watch': 'vitest', 'format:check': 'prettier --check .', format: 'prettier --write .', dev: 'vite', check: 'biome check --apply .', build: 'vite build' }), 'pnpm-lock.yaml': '' });
  assert.deepEqual(await shown(files), ['1 lint pnpm run lint', '1 types pnpm run typecheck', '1 test pnpm run test', '1 format pnpm run format:check', '1 build pnpm run build', '3 test pnpm run test:unit']);
  assert.deepEqual(await left(files), ['test:watch: by its name it does not end by itself, or changes something', 'check: it changes something, or cannot fail']);
  assert.deepEqual((await findChecks(files, ['lint'])).found.map((c) => c.name), ['lint-2', 'typecheck', 'test', 'format-check', 'build', 'test-unit']);
  assert.deepEqual(await shown(project({ 'package.json': scripts({ test: 'jest' }, { packageManager: 'yarn@4.1.0' }), 'package-lock.json': '' })), ['1 test yarn run test']);
  assert.deepEqual(await left(project({ 'package.json': scripts({ test: 'echo "Error: no test specified" && exit 1' }) })), ['test: an empty script']);
  assert.deepEqual(await findChecks(project({ 'package.json': 'not json' })), { found: [], leftOut: [] });
});

test('what the CI runs comes first, in the words of the script it runs, and names each place', async () => {
  const files = project({
    'package.json': scripts({ lint: 'eslint .', test: 'vitest run', 'test:unit': 'vitest run unit' }),
    '.github/workflows/ci.yml': flow('      - uses: actions/checkout@v4\n      - run: npm ci\n      - run: npm run test:unit\n      - run: npm test\n      - run: npx tsc --noEmit\n'),
    '.github/workflows/nightly.yml': 'on:\n  schedule: []\njobs:\n  a:\n    steps:\n      - run: npm run lint\n',
  });
  assert.deepEqual(await shown(files), ['1 lint npm run lint', '1 test npm run test', '1 test npm run test:unit', '1 types npx tsc --noEmit']);
  assert.deepEqual((await findChecks(files)).found[1]?.from, ['package.json, script test', '.github/workflows/ci.yml, job verify']);
  // A plain script waits where the CI checks its kind another way.
  assert.deepEqual(await shown(project({ 'package.json': scripts({ test: 'vitest' }), '.github/workflows/ci.yml': flow('      - run: bash scripts/run-test.sh\n') })), ['1 test bash scripts/run-test.sh', '2 test npm run test']);
  // What the CI runs is judged by what the script says too.
  assert.deepEqual(await left(project({ 'package.json': scripts({ lint: 'eslint --fix .' }), '.github/workflows/ci.yml': flow('      - run: npm run lint\n') })), ['lint: it changes something, or cannot fail', 'npm run lint: it changes something, or cannot fail']);
});

test('a step runs where the step, its job or the workflow says, and not outside the project', async () => {
  const at = (step: string, job = '', top = ''): FoundIn => project({ '.github/workflows/ci.yml': flow(`      - run: npm test\n${step}`, job, top) });
  const defaults = (dir: string, indent: string): string => `${indent}defaults:\n${indent}  run:\n${indent}    working-directory: ${dir}\n`;
  assert.deepEqual(await shown(at('', '', defaults('a', ''))), ["1 test bash -c cd 'a' && npm test"]);
  assert.deepEqual(await shown(at('', defaults('b', '    '), defaults('a', ''))), ["1 test bash -c cd 'b' && npm test"]);
  assert.deepEqual(await shown(at("        working-directory: it's here\n", defaults('b', '    '))), ["1 test bash -c cd 'it'\\''s here' && npm test"]);
  assert.deepEqual(await left(at('        working-directory: ../other\n')), ['npm test: it runs outside the project']);
  assert.deepEqual(await left(at('        working-directory: ${{ matrix.dir }}\n')), ['npm test: it needs a value that only the CI has']);
  // The project is one directory of the repository.
  const part = project({ 'web/package.json': scripts({ test: 'vitest run' }), '.github/workflows/ci.yml': flow('      - run: npm test\n        working-directory: web\n      - run: npm run lint\n') }, { prefix: 'web' });
  assert.deepEqual([await shown(part), await left(part)], [['1 test npm run test'], ['npm run lint: it runs outside the project']]);
});

test('a step of several commands is taken apart only where each is a check by itself', async () => {
  const step = (...lines: string[]): FoundIn => project({ '.github/workflows/ci.yml': flow(`      - run: |\n${lines.map((l) => `          ${l}\n`).join('')}`) });
  assert.deepEqual(await shown(step('set -euo pipefail', 'npm ci && npm run lint', 'npx eslint \\', '  --max-warnings 0 .', 'pytest tests/unit/*.py')), ['1 lint npm run lint', '1 lint npx eslint --max-warnings 0 .', '1 test bash -c pytest tests/unit/*.py']);
  for (const [lines, why] of [
    [['cd sub', 'npm test'], 'cd sub ; npm test: several commands that belong together'],
    [['npm test | tee log'], 'npm test | tee log: its end does not say whether the check passed'],
    [['npm test; npm run lint'], 'npm test; npm run lint: its end does not say whether the check passed'],
    [['pytest --token $TOKEN'], 'pytest --token $TOKEN: it needs a value that only the CI has'],
    [['npm run lint || true'], 'npm run lint || true: it changes something, or cannot fail'],
    [['npm test || echo "tests failed"'], 'npm test || echo "tests failed": its end does not say whether the check passed'],
    [['bun test -u'], 'bun test -u: it changes something, or cannot fail'],
    [['npx vitest run --update'], 'npx vitest run --update: it changes something, or cannot fail'],
    [['npx jest --ci --updateSnapshot'], 'npx jest --ci --updateSnapshot: it changes something, or cannot fail'],
    [['npm test -- -u'], 'npm test -- -u: it changes something, or cannot fail'],
    [['pytest --snapshot-update'], 'pytest --snapshot-update: it changes something, or cannot fail'],
    [['go test ./... -update'], 'go test ./... -update: it changes something, or cannot fail'],
    [['gofmt -l .'], 'gofmt -l .: it changes something, or cannot fail'],
    [['ruff format .'], 'ruff format .: a formatter that is not told to check'],
    [['cargo fmt'], 'cargo fmt: a formatter that is not told to check'],
    [['npx turbo run test'], 'npx turbo run test: not understood'],
  ] as const) assert.deepEqual([await shown(step(...lines)), await left(step(...lines))], [[], [why]]);
  assert.deepEqual(await shown(step('cargo fmt --all -- --check')), ['1 format cargo fmt --all -- --check']);
  assert.deepEqual(await shown(step('CI=true npm test')), ['1 test bash -c CI=true npm test']);
  assert.deepEqual(await shown(step('pytest -k "a|b"')), ['1 test bash -c pytest -k "a|b"']);
  assert.deepEqual(await shown(step('npm test || exit 1')), ['1 test bash -c npm test || exit 1']);
  assert.deepEqual(await shown(step('python -m pytest -x')), ['1 test python -m pytest -x']);
  // What names no check is not spoken of.
  assert.deepEqual(await findChecks(step('./deploy.sh', 'curl -f https://example.org')), { found: [], leftOut: [] });
});

test('a script whose end is not that of the check is no check, whatever it is called', async () => {
  const kept = async (body: string): Promise<boolean> => (await findChecks(project({ 'package.json': scripts({ test: body }) }))).found.length === 1;
  for (const body of ['vitest run || echo failed', 'jest || node report.js', 'vitest run; echo done', 'vitest run | tee log', 'vitest run -u', 'jest -u --ci', 'vitest run; exit 0']) assert.equal(await kept(body), false, body);
  for (const body of ['vitest run', 'tsc && vitest run', 'vitest run || exit 1', 'vitest run || (echo failed && exit 1)', 'vitest run || { echo failed; exit 1; }', 'jest --testPathPattern "(a|b)"', "node -e 'a || b; c' && jest", 'python3 -u -m pytest', 'cd web; vitest run']) assert.equal(await kept(body), true, body);
});

test('what the CI lets fail, and what stands in another file, is listed and not tried', async () => {
  const files = project({
    '.github/workflows/ci.yml': `${flow('      - run: npm test\n        continue-on-error: true\n      - uses: ./.github/actions/tests\n      - uses: ./.github/actions/tests\n      - run: npm run lint\n        shell: pwsh\n')}  other:\n    uses: ./.github/workflows/tests.yml\n`,
    '.github/workflows/broken.yml': 'on: [push\n',
  });
  assert.deepEqual(await findChecks(files).then((f) => f.found), []);
  assert.deepEqual((await left(files)).toSorted(), [
    './.github/actions/tests: its steps stand in another file',
    './.github/workflows/tests.yml: its steps stand in another file',
    '.github/workflows/broken.yml: it could not be read as YAML',
    'npm run lint: it is written for another shell',
    'npm test: the CI lets it fail',
  ]);
});

test('a job of GitLab is one script with what runs before it', async () => {
  const gitlab = (text: string): FoundIn => project({ '.gitlab-ci.yml': text });
  const files = gitlab(`include:
  - local: /ci/more.yml
  - template: Security/SAST.gitlab-ci.yml
default:
  before_script: [npm ci]
.base:
  script: [npm run lint]
lint:
  extends: .base
unit:
  script: [npm test]
types:
  before_script: [cd web]
  script: [npx tsc --noEmit]
loose:
  script: [npx eslint .]
  allow_failure: true
some codes:
  script: [pytest]
  allow_failure: { exit_codes: 137 }
by hand:
  script: [npx vitest run]
  when: manual
told:
  script:
    - !reference [.base, script]
`);
  assert.deepEqual(await shown(files), ['1 lint npm run lint', '1 test npm test', '1 test pytest']);
  assert.deepEqual(await left(files), [
    '/ci/more.yml: its steps stand in another file',
    'Security/SAST.gitlab-ci.yml: its steps stand in another file',
    'cd web ; npx tsc --noEmit: several commands that belong together',
    'npx eslint .: the CI lets it fail',
    'npx vitest run: the CI lets it fail',
    'told: its steps stand in another file',
  ]);
});

test('targets of make and just, in the file each program takes', async () => {
  const make = 'CHECK := x\n.PHONY: lint test\nlint:\n\truff check\ntest tests:\n\tpytest\nformat-check:\n\tblack .\ndeploy:\n\t./deploy.sh\n';
  assert.deepEqual(await shown(project({ Makefile: 'build:\n\ttrue\n', makefile: make })), ['1 lint make lint', '1 test make test', '1 test make tests']);
  assert.deepEqual(await left(project({ makefile: make })), ['make format-check: a formatter that is not told to check']);
  assert.deepEqual(await shown(project({ '.Justfile': 'x := "1"\n@lint:\n  ruff check\ntest arg:\n  pytest {{arg}}\ncheck: lint\n' })), ['1 lint just lint', '1 all just check']);
});

test('a configured tool gives its usual command, from the environment of the project where that has it', async () => {
  const python = { 'pyproject.toml': '[tool.ruff]\nline-length = 100\n[tool.pytest.ini_options]\n[tool.mypy]\n' };
  assert.deepEqual(await shown(project(python, { tools: ['pytest'] })), ['1 test .venv/bin/pytest', '1 lint ruff check', '1 types mypy .']);
  assert.deepEqual(await shown(project({ ...python, '.github/workflows/ci.yml': flow('      - run: pytest tests -q\n') }, { tools: ['pytest'] })), ['1 test .venv/bin/pytest tests -q', '1 lint ruff check', '1 types mypy .', '2 test .venv/bin/pytest']);
  assert.deepEqual(await shown(project({}, { also: ['go.mod', 'Cargo.toml'] })), ['1 test go test ./...', '1 lint go vet ./...', '1 test cargo test']);
});

test('end-to-end tests are a kind of their own: by the name of a script or a target, by the tool it starts, by what the CI runs', async () => {
  const names = project({ 'package.json': scripts({ test: 'vitest run', 'test:e2e': 'node e2e/run.js', 'test:e2e:smoke': 'playwright test --grep @smoke', 'test:e2e:ui': 'playwright test --ui', 'e2e:server': 'node server.js', 'e2e:install': 'playwright install' }) });
  assert.deepEqual(await shown(names), ['1 test npm run test', '1 e2e npm run test:e2e', '3 e2e npm run test:e2e:smoke']);
  assert.deepEqual((await left(names)).map((l) => l.split(':').slice(0, -1).join(':')), ['test:e2e:ui', 'e2e:server', 'e2e:install']);
  assert.deepEqual(await shown(project({ 'package.json': scripts({ test: 'cypress run', acceptance: 'wdio run wdio.conf.ts', 'cy:open': 'cypress open' }) })), ['1 e2e npm run test', '3 e2e npm run acceptance']);
  assert.deepEqual(await shown(project({ Makefile: 'e2e:\n\tgo test ./e2e/...\ntest:\n\tgo test ./internal/...\n' })), ['1 e2e make e2e', '1 test make test']);
  assert.deepEqual(await shown(project({ justfile: 'test-e2e:\n  pytest tests/e2e\n' })), ['1 e2e just test-e2e']);
  // In whatever language: the word or the tool says it.
  const line = async (run: string): Promise<string[]> => shown(project({ '.github/workflows/ci.yml': flow(`      - run: ${run}\n`) }));
  for (const run of ['npx playwright test --project chromium', 'pytest tests/e2e -q', 'go test ./e2e/...', 'cargo test --test e2e', './gradlew e2eTest', 'mvn verify -Pe2e', 'dotnet test tests/App.E2E', 'yarn cypress run', 'flutter test integration_test', 'bash scripts/run-e2e.sh', './tests/e2e/all.sh'])
    assert.deepEqual(await line(run), [`1 e2e ${run}`], run);
  // What fetches the browser is no part of the test.
  const ci = project({ 'package.json': scripts({ 'test:e2e': 'playwright test' }), '.github/workflows/ci.yml': flow('      - run: |\n          npx playwright install --with-deps chromium\n          npm run test:e2e\n') });
  assert.deepEqual([await shown(ci), await left(ci)], [['1 e2e npm run test:e2e'], []]);
});

test('end-to-end tests of a part of the project are found by the settings of their tool and by its scripts, and wait where the whole project has a command', async () => {
  const web = { 'package.json': scripts({ test: 'vitest run' }), 'apps/web/package.json': scripts({ e2e: 'playwright test', test: 'vitest' }), 'apps/web/playwright.config.ts': 'export default {}', 'apps/web/e2e/a.spec.ts': '' };
  assert.deepEqual(await shown(project(web)), ['1 test npm run test', "1 e2e bash -c cd 'apps/web' && npm run e2e"]);
  const [, found] = (await findChecks(project(web))).found;
  assert.deepEqual([found?.name, found?.from, found?.settings], ['apps-web-e2e', ['apps/web/package.json, script e2e'], ['apps/web/playwright.config.ts']]);
  assert.deepEqual(await shown(project({ ...web, 'package.json': scripts({ e2e: 'turbo run e2e' }) })), ['1 e2e npm run e2e', "3 e2e bash -c cd 'apps/web' && npm run e2e"]);
  // Settings that no script speaks of: the usual command of the tool, by the manager of the project.
  const bare = { 'pnpm-lock.yaml': '', 'package.json': scripts({}), 'e2e/playwright.config.ts': '', 'site/cypress.config.js': '', 'node_modules/x/playwright.config.ts': '', 'test/fixtures/a/cypress.json': '' };
  assert.deepEqual(await shown(project(bare)), ['1 e2e pnpm exec playwright test --config e2e/playwright.config.ts', '1 e2e pnpm exec cypress run --project site']);
  assert.deepEqual(await shown(project({ 'playwright.config.ts': '', 'bun.lock': '' })), ['1 e2e bunx playwright test']);
  // Settings that a command has to name say no command; a script that names them rests on them.
  const ci = project({ 'package.json': scripts({ e2e: 'playwright test -c playwright.ci.config.ts' }), 'playwright.ci.config.ts': '' });
  assert.deepEqual((await findChecks(ci)).found.map((c) => [c.run.join(' '), c.settings]), [['npm run e2e', ['playwright.ci.config.ts']]]);
  assert.deepEqual(await shown(project({ 'playwright.ci.config.ts': '' })), []);
  // It runs where its packages are.
  assert.deepEqual(await shown(project({ 'web/package.json': scripts({}), 'web/tests/wdio.conf.ts': '' })), ["1 e2e bash -c cd 'web' && npx wdio run tests/wdio.conf.ts"]);
  // One that needs a phone is said, and not tried.
  assert.deepEqual(await left(project({ '.detoxrc.js': '' })), ['.detoxrc.js: it needs a phone or a simulator']);
  // The project is one directory of the repository: what lies beside it is not its own.
  assert.deepEqual(await shown(project({ 'web/playwright.config.ts': '', 'other/playwright.config.ts': '' }, { prefix: 'web' })), ['1 e2e npx playwright test']);
});

// Each of these stood in a project that is public on GitHub.
test('what looks at a deployed site, gets something ready, or is another name for the same tests is told from the tests themselves', async () => {
  const deployed = 'it looks at what is deployed somewhere, and not at the result of an order';
  assert.deepEqual(await left(project({ 'package.json': scripts({ 'uat-smoke': 'playwright test -c playwright.uat.config.ts', 'e2e:staging': 'playwright test', e2e: 'BASE_URL=https://app.example.com playwright test' }) })), [`uat-smoke: ${deployed}`, `e2e:staging: ${deployed}`, `e2e: ${deployed}`]);
  assert.deepEqual(await shown(project({ 'package.json': scripts({ e2e: 'BASE_URL=http://localhost:3000 playwright test' }) })), ['1 e2e npm run e2e']);
  // One whole of a directory comes first, the other names wait, and no more than three of them.
  const many = scripts({ e2e: 'playwright test', 'test-e2e': 'npm run seed && npm run e2e', 'test-playwright': 'playwright test', 'cypress:run:chrome': 'cypress run', 'test:slomo': 'playwright test', 'lint:e2e': 'eslint e2e', 'check-types:e2e': 'tsc -p e2e' });
  assert.deepEqual((await left(project({ 'package.json': many }))).at(-1), 'test:slomo: enough others would show the same');
  assert.deepEqual(await shown(project({ 'package.json': many })), ['1 e2e npm run e2e', '3 e2e npm run test-e2e', '3 e2e npm run test-playwright', '3 e2e npm run cypress:run:chrome']);
  // A script that hands on to one of another package is a part.
  assert.deepEqual(await shown(project({ 'package.json': scripts({ 'e2e:docs': 'pnpm --filter e2e-docs run e2e' }) })), ['3 e2e npm run e2e:docs']);
  // Parts at the top do not stand before the whole of a directory below.
  const below = project({ 'package.json': scripts({ 'test:docker': 'playwright test --project=docker' }), 'web/package.json': scripts({ 'test:e2e': 'playwright test' }) });
  assert.deepEqual(await shown(below), ["1 e2e bash -c cd 'web' && npm run test:e2e", '3 e2e npm run test:docker']);
  // Tests that lie in a directory of that name are such tests, whatever runs them.
  assert.deepEqual(await shown(project({ 'e2e/package.json': scripts({ test: 'vitest run', 'test:web': 'vitest run web', build: 'tsc' }) })), ["1 e2e bash -c cd 'e2e' && npm run test", "3 e2e bash -c cd 'e2e' && npm run test:web"]);
  const ci = (step: string): FoundIn => project({ 'package.json': scripts({ 'e2e:setup': 'node e2e/setup.js', 'e2e:docs': 'node run.js', e2e: 'playwright test' }), '.github/workflows/ci.yml': flow(step) });
  assert.deepEqual(await shown(project({ '.github/workflows/ci.yml': flow('      - run: pnpm test\n        working-directory: ./e2e\n') })), ["1 e2e bash -c cd 'e2e' && pnpm test"]);
  // The CI and the script of that directory are one command, however each is written.
  const both = project({ 'e2e/package.json': scripts({ test: 'vitest run' }), '.github/workflows/ci.yml': flow('      - run: npm test\n        working-directory: e2e\n') });
  assert.deepEqual((await findChecks(both)).found.map((c) => [c.run[2], c.from.length]), [["cd 'e2e' && npm run test", 2]]);
  // Among more packages than are read, those with such tests are.
  const large = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`packages/a${i}/package.json`, scripts({ build: 'tsc' })]));
  assert.deepEqual(await shown(project({ ...large, 'packages/web/package.json': scripts({ 'e2e:playwright': 'playwright test' }), 'packages/web/playwright.config.ts': '' })), ["1 e2e bash -c cd 'packages/web' && npm run e2e:playwright"]);
  // What the CI runs under such a name counts, and what gets it ready does not.
  assert.deepEqual(await shown(ci('      - run: npm run e2e:docs\n')), ['1 e2e npm run e2e:docs', '2 e2e npm run e2e']);
  assert.deepEqual(await left(ci('      - run: |\n          npm run e2e:setup\n          npm run e2e\n')), ['e2e:setup: by its name it does not end by itself, or changes something', 'e2e:docs: its name speaks of end-to-end tests, and nothing shows that it runs them', 'npm run e2e:setup ; npm run e2e: several commands that belong together']);
});
