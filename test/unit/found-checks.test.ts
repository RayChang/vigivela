// From commands that were found to checks of the project.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import type { FoundCheck, TriedCheck } from '../../src/core/contracts.ts';
import { parseChecksFile } from '../../src/project/checks-file.ts';
import { expectedOf, stillToOffer, withTried } from '../../src/project/found-checks.ts';

const found = (name: string, kind: FoundCheck['kind'], run: string[]): FoundCheck => ({ name, kind, run, from: ['package.json'], turn: 1 });
const tried = (check: FoundCheck, more: Partial<TriedCheck> = {}): TriedCheck => ({ ...check, passed: true, writes: false, seconds: 3, tests: null, failed: null, ...more });
const lint = found('lint', 'lint', ['bun', 'run', 'lint']);
const types = found('types', 'types', ['bun', 'run', 'types']);
const tests = found('test', 'test', ['bun', 'run', 'test']);

test('what passed is added for the whole project; what the owner wrote stays as it is', () => {
  const own = JSON.stringify({ schemaVersion: 1, checks: [{ name: 'own', expected: 'Mine.', run: ['sh', 'own.sh'], appliesTo: ['src/'] }] });
  const made = withTried(own, [tried(lint), tried(types, { writes: true, seconds: 100 }), tried(tests, { passed: false })]);
  assert.deepEqual((JSON.parse(made) as { checks: unknown[] }).checks, [
    { name: 'own', expected: 'Mine.', run: ['sh', 'own.sh'], appliesTo: ['src/'] },
    { name: 'lint', expected: "The project's own lint check passes: bun run lint", run: lint.run, appliesTo: ['.'] },
    { name: 'types', expected: "The project's own type check passes: bun run types", run: types.run, appliesTo: ['.'], timeoutSeconds: 500, writes: true },
  ]);
  // It is a file the service takes, a long command and a slow one included.
  const long = tried(found('test', 'test', ['bash', '-c', 'x'.repeat(2000)]), { seconds: 5000 });
  const parsed = parseChecksFile(withTried(null, [long]));
  assert.deepEqual([parsed[0]?.timeoutSeconds, parsed[0]?.expected.length], [3600, 500]);
});

test('one that is to be put right is registered for no order, offered again, and then for the whole project under the same name', () => {
  const waiting = withTried(null, [tried(lint), tried(tests, { passed: false })], ['test']);
  const accepted = parseChecksFile(waiting);
  assert.deepEqual(accepted.map((c) => [c.name, c.appliesTo]), [['lint', ['.']], ['test', []]]);
  const offer = stillToOffer([lint, { ...tests, name: 'test-2' }, types], accepted);
  assert.deepEqual([offer.registered, offer.found.map((c) => c.name)], [['lint'], ['test', 'types']]);
  assert.deepEqual(parseChecksFile(withTried(waiting, [tried(tests)])).map((c) => [c.name, c.appliesTo]), [['lint', ['.']], ['test', ['.']]]);
  // What was measured when it failed is not kept.
  const slow = withTried(null, [tried(tests, { passed: false, seconds: 500, writes: true })], ['test']);
  assert.deepEqual((JSON.parse(withTried(slow, [tried(tests)])) as { checks: object[] }).checks, [{ name: 'test', expected: expectedOf('test', tests.run), run: tests.run, appliesTo: ['.'] }]);
  // One that its owner wrote without paths is theirs.
  assert.deepEqual(stillToOffer([tests], [{ ...(accepted[1] as (typeof accepted)[number]), expected: 'Mine.' }]).registered, ['test']);
  assert.match(expectedOf('test', tests.run), /^The project's own tests pass: /);
});

test('end-to-end tests that pass outside the wall are written down so, with the settings they rest on; the yes is kept for a repair', () => {
  const e2e: FoundCheck = { ...found('e2e', 'e2e', ['make', 'e2e']), settings: ['web/playwright.config.ts'] };
  const passed = tried(e2e, { outside: true, seconds: 100 });
  const made = withTried(null, [passed]);
  assert.deepEqual((JSON.parse(made) as { checks: unknown[] }).checks, [
    { name: 'e2e', expected: "The project's own end-to-end tests pass: make e2e", run: e2e.run, appliesTo: ['.'], timeoutSeconds: 500, outside: true, dependsOn: ['web/playwright.config.ts'] },
  ]);
  assert.equal(parseChecksFile(made)[0]?.outside, true);
  const waiting = withTried(null, [tried(e2e, { outside: true, passed: false })], ['e2e']);
  assert.deepEqual(stillToOffer([e2e], parseChecksFile(waiting)).found, [{ ...e2e, outside: true }]);
  // Behind the wall it is a check like any other.
  assert.equal(parseChecksFile(withTried(waiting, [tried(e2e, { writes: true })]))[0]?.outside, undefined);
});
