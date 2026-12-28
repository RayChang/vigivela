// Trial for the design: is the name of a script in a check's command taken for a path of the project?
import { parseChecksFile } from '../../../src/project/checks-file.ts';
import { restedOn, writeRefusal } from '../../../src/engine/registered.ts';
const ask = (run: string[], path: string): void => {
  const checks = parseChecksFile(JSON.stringify({ schemaVersion: 1, checks: [{ name: 'tests', expected: 'They pass.', run, appliesTo: ['src', 'test', 'tests'] }] }));
  const set = { checks, digest: 'x' } as never;
  const deliverables = [{ path, description: 'x' }] as never;
  const criteria = [{ id: 'check:tests', expected: 'x', check: { kind: 'command', ...checks[0] } }] as never;
  console.log(`${run.join(' ').padEnd(28)} order delivers ${path.padEnd(16)} rests on: ${JSON.stringify(restedOn({ criteria, deliverables }, set))}  write: ${writeRefusal([path], set, { criteria, deliverables }, process.cwd()) ?? 'allowed'}`);
};
ask(['bun', 'run', 'test'], 'test');
ask(['bun', 'run', 'test'], 'test/a.test.ts');
ask(['pytest', 'tests', '-q'], 'tests');
ask(['pytest', 'tests', '-q'], 'tests/test_a.py');
ask(['sh', '-c', "cd 'apps/web' && bun run test"], 'test');
