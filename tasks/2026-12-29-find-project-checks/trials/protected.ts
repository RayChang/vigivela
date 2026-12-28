// Trial for the design: may an order rewrite the script that an accepted check runs? And what does "." mean in appliesTo today?
import { parseChecksFile } from '../../../src/project/checks-file.ts';
import { standingChecks, restedOn, writeRefusal } from '../../../src/engine/registered.ts';
const file = (appliesTo: string[]) => JSON.stringify({ schemaVersion: 1, checks: [{ name: 'lint', expected: 'It passes.', run: ['bun', 'run', 'lint'], appliesTo }] });
const deliverables = [{ path: 'package.json', description: 'x' }, { path: 'src/a.ts', description: 'x' }] as never;
const checks = parseChecksFile(file(['src']));
const set = { checks, digest: 'x' } as never;
const criteria = [{ id: 'check:lint', description: 'x', check: { kind: 'command', ...checks[0] } }] as never;
console.log('checks attached:', standingChecks(set, deliverables).map((c) => c.name));
console.log('told as something a check rests on:', restedOn({ criteria, deliverables }, set));
console.log('writing package.json is refused:', writeRefusal(['package.json'], set, { criteria, deliverables }, process.cwd()));
try { console.log('"." parsed as:', parseChecksFile(file(['.']))[0]?.appliesTo); } catch (error) { console.log('"." in appliesTo:', (error as Error).message); }
