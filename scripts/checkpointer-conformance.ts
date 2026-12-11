// Run LangGraph's checkpointer conformance suite against BunSqliteSaver and
// against LangGraph's MemorySaver, and require identical results. The suite is
// written for Vitest; under bun:test a fixed set of its assertions fails for
// every saver (expect.soft, expect(fn).rejects), so MemorySaver is the baseline.
const SUITE = 'test/conformance/checkpointer.validate.ts';

interface Outcome {
  passed: number;
  failures: string[];
}

function run(target: 'memory' | 'bun-sqlite'): Outcome {
  const result = Bun.spawnSync(['bun', 'test', '--timeout', '30000', `./${SUITE}`], {
    env: { ...process.env, VIGIVELA_CONFORMANCE_TARGET: target },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const output = result.stdout.toString() + result.stderr.toString();
  const passed = Number(/^\s*(\d+) pass$/m.exec(output)?.[1] ?? Number.NaN);
  if (Number.isNaN(passed)) {
    console.error(output);
    throw new Error(`could not read the ${target} result`);
  }
  const failures = output
    .split('\n')
    .filter((line) => line.startsWith('(fail) '))
    .map((line) => line.replace(/ \[[\d.]+m?s\]$/, ''))
    .sort();
  return { passed, failures };
}

const baseline = run('memory');
const ours = run('bun-sqlite');
const extra = ours.failures.filter((f) => !baseline.failures.includes(f));
console.log(`MemorySaver: ${baseline.passed} pass, ${baseline.failures.length} fail (runner incompatibilities)`);
console.log(`BunSqliteSaver: ${ours.passed} pass, ${ours.failures.length} fail`);
if (extra.length > 0 || ours.passed < baseline.passed) {
  for (const failure of extra) console.log(`  only BunSqliteSaver: ${failure}`);
  console.log('checkpointer conformance: FAIL');
  process.exit(1);
}
console.log('checkpointer conformance: same results as MemorySaver');
