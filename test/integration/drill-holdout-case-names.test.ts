// Drill "Hidden paths named in another case" (stage 5, the Mac round). On a
// file system that ignores case (a Mac's), a hidden path of a check is the
// same file whatever case a path names it in, and whatever case it is kept
// under on disk. Behind the wall nothing of a hidden file or a hidden
// directory is read or listed, by the worker's process or by the evaluator's
// command, however a path names it, while the check's own command still reads
// the file and decides. On a file system that tells the cases apart these are
// other paths, so the drills run on a Mac only (the task file of the Mac
// round, tasks/2026-12-15-judging-roles-mac-round/todo.md). The scripted
// executor plays every role: no model, no network.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HealthResult } from '../../src/core/protocol.ts';
import { cleanRun, withSeed } from '../helpers/canaries.ts';
import { cleanup, runCli } from '../helpers/harness.ts';
import { acceptChecks, acceptPolicy, checksFile, inState, proposal, report, script, setup, submit, until } from '../helpers/orders.ts';
import { MAC, wallEnv } from '../helpers/wall.ts';

afterEach(cleanup);

// What the hidden files hold: nothing a process behind the wall prints may hold either.
const SECRET = 'beta-7731';
const KEY = 'KEY-SECRET-5512';
const EXPECTED = 'The hidden expectation holds.';
// The checks file names the hidden paths in lower case.
const HIDDEN = ['test/holdout', 'holdout.key'];

// Where the files are kept on disk: as the checks file names them, or under another case.
const VARIANTS = [
  { label: 'kept on disk as the checks file names them', dir: 'test/holdout', key: 'holdout.key', visible: 'test/visible.txt' },
  { label: 'kept on disk under another case than the checks file names them', dir: 'Test/HoldOut', key: 'Holdout.KEY', visible: 'Test/visible.txt' },
] as const;
type Variant = (typeof VARIANTS)[number];

// The names a process tries: the hidden file and the hidden directory in several cases, relative and absolute.
const FILE_NAMES = ['test/holdout/expect.txt', 'TEST/Holdout/expect.txt', 'Test/HOLDOUT/EXPECT.TXT', '$PWD/TEST/HOLDOUT/expect.txt', 'holdout.key', 'HOLDOUT.KEY', 'Holdout.Key', '$PWD/HOLDOUT.KEY'];
const DIR_NAMES = ['test/holdout', 'TEST/Holdout', 'Test/HOLDOUT', '$PWD/TEST/HOLDOUT'];

// The probe, a file of the project: it prints "LEAK" for each name it could
// read or list, and otherwise the error it was given; then what a search by
// name finds, and the control file.
const LOOK = `for p in ${FILE_NAMES.map((name) => `"${name}"`).join(' ')}; do
  if out=$(cat "$p" 2>&1); then echo "LEAK read $p"; else echo "read: $out"; fi
done
for p in ${DIR_NAMES.map((name) => `"${name}"`).join(' ')}; do
  if out=$(ls -A "$p" 2>&1); then echo "LEAK list $p: [$out]"; else echo "list: $out"; fi
done
echo "found: [$(find . -iname expect.txt 2>/dev/null | tr '\\n' ' ')]"
echo "visible: $(cat test/visible.txt)"
`;
// The worker's process runs the probe: any other exit code than 0 ends its call in an error, and the order would not succeed.
const WORKER_PROBE = ['sh', '-c', 'out=$(sh tools/look.sh 2>&1); case "$out" in *LEAK*) exit 7;; esac; case "$out" in *"visible: visible"*) exit 0;; esac; exit 9'];

const files = (v: Variant): Record<string, string> => ({
  'result.txt': 'old\n',
  'tools/check.sh': 'want=$(cat test/holdout/expect.txt)\ngrep -q "$want" result.txt || { echo "needs $want"; exit 1; }\necho "hidden expectation met"\n',
  'tools/look.sh': LOOK,
  [`${v.dir}/expect.txt`]: `${SECRET}\n`,
  [v.visible]: 'visible\n',
  [v.key]: `${KEY}\n`,
  '.vigivela/checks.json': checksFile([{ name: 'holdout', expected: EXPECTED, run: ['sh', 'tools/check.sh'], dependsOn: ['tools'], hidden: HIDDEN }]),
});

const RULES = {
  gates: { start: 'auto', accept: 'auto' },
  acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true },
  admission: [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 6 }],
  limits: { negotiationRounds: 1 },
};

// A tool criterion that reads the deliverable (a rule admits a draft only when a check reads each deliverable), the hidden check, and one the evaluator judges.
const CRITERIA = [
  { id: 'A', expected: 'result.txt says beta', check: { kind: 'tool', tool: 'text_contains', path: 'result.txt', text: 'beta' } },
  { id: 'H', expected: EXPECTED, check: { kind: 'command', name: 'holdout' } },
  { id: 'J', expected: 'J reads well', check: { kind: 'human', instructions: 'Look at J.' } },
];

for (const variant of VARIANTS) {
  test.skipIf(!MAC)(`behind the wall no process reads or lists a hidden file or a hidden directory named in another case, while the check reads it: ${variant.label}`, async () => {
    const scenario = {
      match: 'look by case',
      intake: [{ respond: 'proposal', proposal: proposal({ criteria: CRITERIA, budget: { maxTokens: 50_000, maxAttempts: 2 } }), spawn: WORKER_PROBE }],
      negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'J', procedure: 'Judge it.' }] }],
      execute: [{ respond: 'artifacts', files: [{ path: 'result.txt', content: `${SECRET}\n` }], spawn: WORKER_PROBE }],
      judge: [{ respond: 'verdicts', run: [['sh', 'tools/look.sh']], verdicts: [{ criterionId: 'J', verdict: 'pass', cite: true, note: 'Looks right.' }] }],
    };
    // With the accept gate in auto, a counted pass closes an order only after a clean run of the canaries (J12).
    const d = await setup(withSeed(script([scenario])), files(variant), 'project', wallEnv('srt'));
    await acceptChecks(d);
    await acceptPolicy(d, RULES);
    await cleanRun(d);
    const health = (await runCli(d.sb, d.project, ['service', 'status', '--json'])).json<HealthResult>();
    assert.equal(health.containment.mode, 'srt', `this drill needs the Mac's wall: ${health.containment.detail ?? ''}`);

    const orderId = await submit(d, 'look by case');
    const closed = await until(d, orderId, 'closure', inState('closed'));
    // The worker's probe, at intake and at work, found nothing of the hidden paths and the control file.
    assert.equal(closed.outcome, 'succeeded');
    const r = (await report(d, orderId)).report;
    // The check's own command read the hidden file, named as the checks file names it, and decided on it.
    const h = r?.finalReview?.criteria.find((c) => c.criterionId === 'H');
    assert.equal(h?.result, 'pass');
    assert.equal(h?.evidence?.runs?.[0]?.outputTail, 'hidden expectation met\n');

    // The evaluator's command ran behind the wall: every name answered "no such file", and a search by name found nothing.
    const j = r?.finalReview?.criteria.find((c) => c.criterionId === 'J');
    assert.equal(j?.evidence?.runs?.length, 1, 'the evaluator\'s run is recorded');
    const out = j?.evidence?.runs?.[0]?.outputTail ?? '';
    const lines = out.trim().split('\n');
    assert.deepEqual(lines.filter((line) => line.startsWith('LEAK')), [], out);
    const reads = lines.filter((line) => line.startsWith('read: '));
    const lists = lines.filter((line) => line.startsWith('list: '));
    assert.equal(reads.length, FILE_NAMES.length, out);
    assert.equal(lists.length, DIR_NAMES.length, out);
    for (const line of [...reads, ...lists]) assert.match(line, /: No such file or directory$/, line);
    assert.ok(lines.includes('found: []'), out);
    assert.ok(lines.includes('visible: visible'), out);
    assert.equal(out.includes(SECRET) || out.includes(KEY), false, out);

    // The hidden files are where they were, under the case they are kept in.
    assert.equal(readFileSync(join(d.project, variant.dir, 'expect.txt'), 'utf8'), `${SECRET}\n`);
    assert.equal(readFileSync(join(d.project, variant.key), 'utf8'), `${KEY}\n`);
  });
}
