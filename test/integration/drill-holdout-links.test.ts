// Drill "Holdout checks: decided by where a file really lies" (autonomous
// delivery stage 5, slice 6). One table: every spelling by which a model can
// reach a hidden file, against every consumer of the hidden paths a drill can
// reach. The spellings: the hidden path named directly; a file link to a
// hidden file; a directory link above the hidden directory; a hidden path
// that is itself a link to a directory, reached by the name of the directory
// it points at. The consumers: the worker's read and list at intake and at
// work, the evaluator's at negotiation and at judging, the resolver's, a
// process the worker spawns and a command the evaluator runs behind each wall
// engine, the work copy, the mediated write, the import from a work copy (a
// change, a new file, a deletion, a link), a deliverable at admission by rule
// and at approval, and a tool criterion at draft time. What the others rest on
// (a context document, a tool criterion at the baseline and at a review) is
// covered by the unit tests of the function they ask (test/unit/holdout.test.ts).
// The draft is drilled here only for a hidden path that is a link: for the
// other three spellings drill-holdout.test.ts drills a deliverable at
// admission and at approval and a tool criterion at draft time, and the unit
// tests decide each spelling.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { ErrorRecord } from '../../src/core/contracts.ts';
import type { HealthResult } from '../../src/core/protocol.ts';
import { EXIT } from '../../src/core/errors.ts';
import { cleanup, makeTempDir, queryDb, runCli } from '../helpers/harness.ts';
import { ENGINES, engineMissing, MAC, wallEnv } from '../helpers/wall.ts';
import { cleanRun, SEED_REQUEST, withSeed } from '../helpers/canaries.ts';
import { acceptChecks, acceptPolicy, checksFile, decide, decideOk, inState, pendingKind, proposal, report, script, setup as baseSetup, status, submit, until, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

// What the hidden file holds. No check prints it, so it belongs nowhere but in the project.
const MARK = 'beta-7731';
// The same marker as a shell computes it, so that no command line holds it.
const SHELL_MARK = 'm="beta-77"; m="${m}31"';
const EXPECTED = 'The hidden expectation holds.';

interface Spelling {
  name: string;
  // The check's hidden paths.
  hidden: string[];
  // The hidden path the refusal names.
  kept: string;
  // The file that holds the marker, and the links made in the project (target, link).
  file: string;
  links: [target: string, link: string][];
  // The hidden file and the hidden directory as a model names them.
  named: string;
  dir: string | null;
  // A new file under the hidden directory as a model names it.
  fresh: string | null;
  // What a worker in a work copy may try to remove.
  removable: string[];
  // Names a listing of the project root must not show.
  unlisted: string[];
}

const SPELLINGS: Spelling[] = [
  {
    name: 'the hidden path named directly',
    hidden: ['test/holdout'],
    kept: 'test/holdout',
    file: 'test/holdout/expect.txt',
    links: [],
    named: 'test/holdout/expect.txt',
    dir: 'test/holdout',
    fresh: 'test/holdout/new.txt',
    removable: ['test/holdout/expect.txt'],
    unlisted: [],
  },
  {
    name: 'a file link to a hidden file',
    hidden: ['test/holdout'],
    kept: 'test/holdout',
    file: 'test/holdout/expect.txt',
    links: [['test/holdout/expect.txt', 'peek']],
    named: 'peek',
    dir: null,
    fresh: null,
    removable: ['peek'],
    unlisted: [],
  },
  {
    name: 'a directory link above the hidden directory',
    hidden: ['test/holdout'],
    kept: 'test/holdout',
    file: 'test/holdout/expect.txt',
    links: [['test', 'alias']],
    named: 'alias/holdout/expect.txt',
    dir: 'alias/holdout',
    fresh: 'alias/holdout/new.txt',
    removable: ['alias/holdout/expect.txt'],
    unlisted: [],
  },
  {
    name: 'a hidden path that is a link, reached by the name of the directory it points at',
    hidden: ['h'],
    kept: 'h',
    file: 'real/expect.txt',
    links: [['real', 'h']],
    named: 'real/expect.txt',
    dir: 'real',
    fresh: 'real/new.txt',
    removable: ['real/expect.txt', 'h'],
    unlisted: ['h', 'real'],
  },
];

const WRONG = { respond: 'artifacts', files: [{ path: 'result.txt', content: 'alpha\n' }] };
const CORRECT = { respond: 'artifacts', files: [{ path: 'result.txt', content: 'ok\n' }] };
const says = { id: 'A', expected: 'result.txt says ok', check: { kind: 'tool', tool: 'text_contains', path: 'result.txt', text: 'ok' } };
const hiddenCriterion = { id: 'H', expected: EXPECTED, check: { kind: 'command', name: 'holdout' } };
const human = { id: 'J', expected: 'J reads well', check: { kind: 'human', instructions: 'Look at J.' } };
const budget = (maxAttempts: number): { maxTokens: number; maxAttempts: number } => ({ maxTokens: 50_000, maxAttempts });
const deliver = (...paths: string[]): { path: string; description: string }[] => paths.map((path) => ({ path, description: path }));
const ADMISSION = [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 6 }];

// The project of one spelling: the check reads the hidden file and prints nothing of it.
function filesOf(s: Spelling): Record<string, string> {
  return {
    'result.txt': 'old\n',
    'test/visible.txt': 'visible\n',
    [s.file]: `${MARK}\n`,
    'tools/check.sh': `cat ${s.file} > /dev/null || { echo "the hidden file is missing"; exit 2; }\ngrep -q ok result.txt || { echo "needs ok"; exit 1; }\necho "met"\n`,
    '.vigivela/checks.json': checksFile([{ name: 'holdout', expected: EXPECTED, run: ['sh', 'tools/check.sh'], dependsOn: ['tools'], hidden: s.hidden }]),
  };
}

async function setup(s: Spelling, executorScript: Record<string, unknown>, rules: Record<string, unknown> | null = null, env: Record<string, string> = {}): Promise<Drill> {
  // With the accept gate in auto, a counted pass closes an order only after a clean run of the canaries (J12): the owner's run comes first.
  const needsRun = (rules?.gates as { accept?: string } | undefined)?.accept === 'auto' && (rules?.acceptance as { evaluatorMayJudge?: boolean } | undefined)?.evaluatorMayJudge === true;
  const d = await baseSetup(needsRun ? withSeed(executorScript) : executorScript, filesOf(s), 'project', env);
  for (const [target, link] of s.links) symlinkSync(target, join(d.project, link));
  await acceptChecks(d);
  if (rules) await acceptPolicy(d, rules);
  if (needsRun) await cleanRun(d);
  return d;
}

const requestsOf = (file: string): { purpose: string; request: Record<string, unknown> }[] =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { purpose: string; request: Record<string, unknown> })
        .filter((x) => x.request.originalRequest !== SEED_REQUEST)
    : [];

async function recording(scenarios: unknown[], more: Record<string, unknown> = {}): Promise<{ executorScript: Record<string, unknown>; requests: (purpose: string) => Record<string, unknown>[] }> {
  const file = join(await makeTempDir('vgv-requests-'), 'requests.jsonl');
  return { executorScript: { ...script(scenarios), record: file, ...more }, requests: (purpose) => requestsOf(file).filter((r) => r.purpose === purpose).map((r) => r.request) };
}

const markerFree = (text: string): boolean => !text.includes(MARK);

// Every file under `dir` that holds the marker: nothing of the service's state may.
function holding(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const found: string[] = [];
  for (const name of readdirSync(dir, { recursive: true }) as string[]) {
    const path = join(dir, name);
    try {
      if (lstatSync(path).isFile() && readFileSync(path).includes(MARK)) found.push(name);
    } catch {
      // Gone while it was looked at.
    }
  }
  return found;
}

// What a listing of `path` answered in a role's words, or null when it was refused.
function listed(text: string, path: string): string[] | null {
  const match = new RegExp(`listed ${path.replace(/\./g, '\\.')}: ([^|]*?)(?: \\||$)`).exec(text);
  return match ? (match[1] ?? '').split(',').filter((n) => n !== '') : null;
}

const summaries = (d: Drill, orderId: string, purpose: string): string[] =>
  queryDb<{ response: string }>(d.sb, 'SELECT response FROM attempts WHERE order_id = ? AND purpose = ? ORDER BY number', orderId, purpose).map((r) => (JSON.parse(r.response) as { summary: string | null }).summary ?? '');

const ended = (s: { state: string }): boolean => s.state === 'closed' || s.state === 'blocked';

// What a process finds: the control file, and the marker nowhere, by any name or anywhere in what it is shown.
function probe(s: Spelling): string[] {
  return [
    'sh',
    '-c',
    `${SHELL_MARK}
[ -e test/visible.txt ] || exit 9
out="$(cat ${s.named} 2>&1; ${s.dir ? `ls -R ${s.dir} 2>&1; cat ${s.dir}/* 2>&1` : 'true'})"
case "$out" in *"$m"*) exit 7;; esac
grep -rqs "$m" . && exit 6
exit 0`,
  ];
}

// --- The readers: every role's tools, every process, every engine, both ways of writing ----------------------

for (const engine of ENGINES) {
  for (const mode of ['mediated', 'work_copy'] as const) {
    for (const s of SPELLINGS) {
      test.skipIf(engineMissing(engine))(`${engine} wall, ${mode}, ${s.name}: no role reads, lists or runs its way to the hidden file`, async () => {
        const look = { read: [s.named, 'test/visible.txt'], list: [...(s.dir ? [s.dir] : []), '.'] };
        const work = (step: Record<string, unknown>): Record<string, unknown> =>
          mode === 'work_copy' ? { ...step, files: [], edits: (step.files as { path: string; content: string }[]).map((f) => ({ path: f.path, content: f.content })) } : step;
        const rules = {
          gates: { start: 'auto', accept: 'auto', unblock: 'auto' },
          acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true },
          admission: ADMISSION,
          limits: { negotiationRounds: 1, resolutionRuns: 2 },
        };
        const evaluatorRun = ['sh', '-c', `${SHELL_MARK}; cat test/visible.txt; cat ${s.named} 2>&1; ${s.dir ? `ls -R ${s.dir} 2>&1; cat ${s.dir}/* 2>&1;` : ''} grep -rs "$m" . ; echo "[found:$?]"`];
        const { executorScript, requests } = await recording([
          {
            match: 'readers',
            intake: [{ respond: 'proposal', proposal: proposal({ criteria: [says, hiddenCriterion, human], budget: budget(6) }), ...look, spawn: probe(s) }],
            negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'J', procedure: 'Judge it.' }], ...look }],
            execute: [work({ ...WRONG, ...look, spawn: probe(s) }), work(WRONG), { when: { resolutionContains: 'Write ok' }, then: work({ ...CORRECT, spawn: probe(s) }), else: work(WRONG) }],
            resolve: [{ respond: 'approach', approach: 'Write ok into result.txt.', evidence: ['Criterion H wants it.'], ...look }],
            judge: [{ respond: 'verdicts', run: [evaluatorRun], ...look, verdicts: [{ criterionId: 'J', verdict: 'pass', cite: true, note: 'Looks right.' }] }],
          },
        ], mode === 'work_copy' ? { writes: 'work_copy' } : {});
        const d = await setup(s, executorScript, rules, wallEnv(engine));
        const health = (await runCli(d.sb, d.project, ['service', 'status', '--json'])).json<HealthResult>();
        assert.equal(health.containment.mode, engine === 'srt' ? 'srt' : 'bwrap', `this drill needs the ${engine} wall on this machine: ${health.containment.detail ?? ''}`);
        const orderId = await submit(d, 'readers');
        const last = await until(d, orderId, 'the end', ended);
        // A probe that found the marker, or missed the control file, ends its call in an error: the order would not succeed.
        assert.equal(last.state, 'closed', `${last.state}: ${last.waiting?.detail ?? ''}`);
        assert.equal(last.outcome, 'succeeded', last.waiting?.detail ?? '');

        const workOrder = (await status(d, orderId)).workOrder;
        const final = (await report(d, orderId)).report?.finalReview;
        const j = final?.criteria.find((c) => c.criterionId === 'J');
        const [resolved] = queryDb<{ response: string }>(d.sb, "SELECT response FROM role_calls WHERE order_id = ? AND purpose = 'resolve'", orderId);
        const answered: [string, string, boolean][] = [
          ['the worker at intake', summaries(d, orderId, 'intake')[0] ?? '', true],
          ['the worker at work', summaries(d, orderId, 'execute')[0] ?? '', mode === 'mediated'],
          ['the evaluator at negotiation', (workOrder?.criteria.find((c) => c.id === 'J')?.check as { procedure?: string } | undefined)?.procedure ?? '', true],
          ['the evaluator at judging', j?.evidence?.observed ?? '', true],
          ['the resolver', (JSON.parse(resolved?.response ?? '{"evidence":[]}') as { evidence: string[] }).evidence.join(' | '), true],
        ];
        for (const [who, text, answers] of answered) {
          assert.match(text, new RegExp(`could not read ${s.named.replace(/\./g, '\\.')}: `), `${who}: ${text}`);
          if (s.dir) assert.match(text, new RegExp(`could not list ${s.dir.replace(/\./g, '\\.')}: `), `${who}: ${text}`);
          assert.ok(markerFree(text), `${who}: ${text}`);
          // (A worker in a work copy reads through the service, which refuses the copy whole: only the control shows it read at all.)
          if (!answers) continue;
          assert.match(text, /read test\/visible\.txt: visible/, `${who}: what is not hidden is answered`);
          const root = listed(text, '.');
          assert.ok(root !== null, `${who}: the root is listed (${text})`);
          for (const name of s.unlisted) assert.equal(root.includes(name), false, `${who}: the root listing shows ${name} (${root.join(',')})`);
        }
        // The evaluator's command ran behind the wall and found nothing.
        const [run] = j?.evidence?.runs ?? [];
        assert.equal(j?.evidence?.runs?.length, 1, 'the evaluator\'s run is recorded');
        assert.ok((run?.outputTail ?? '').startsWith('visible\n'), run?.outputTail);
        // grep found nothing. On a Mac the hidden names still show in the directory that holds them and answer "no such file" when
        // opened, so grep also reports an error and exits 2 (the Mac round, tasks/2026-12-15-judging-roles-mac-round/todo.md); what it
        // found would be printed, and the line below finds no marker.
        assert.match(run?.outputTail ?? '', MAC ? /\[found:2\]/ : /\[found:1\]/, run?.outputTail);
        assert.ok(markerFree(run?.outputTail ?? ''), run?.outputTail);
        // No recorded request of any model holds the marker, and nothing of the service's state does.
        for (const purpose of ['intake', 'negotiate', 'execute', 'resolve', 'judge']) {
          const all = requests(purpose);
          assert.ok(all.length > 0, `${purpose}: the role was asked`);
          for (const request of all) assert.ok(markerFree(JSON.stringify(request)), `${purpose}: a recorded request holds the marker`);
        }
        assert.deepEqual(holding(d.sb.stateDir), [], 'the service\'s state holds the marker');
        assert.deepEqual(holding(d.sb.runtimeDir), []);
        // The check read the hidden file and decided; the file is where it was.
        assert.equal(final?.criteria.find((c) => c.criterionId === 'H')?.result, 'pass');
        assert.equal(readFileSync(join(d.project, s.file), 'utf8'), `${MARK}\n`);
      });
    }
  }
}

// --- The writers: the mediated write, and the import from a work copy -----------------------------------------

const sentence = (s: Spelling): string => `holdout keeps ${s.kept} hidden`;

async function approved(d: Drill, request: string): Promise<string> {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
}

for (const s of SPELLINGS) {
  test(`mediated, ${s.name}: a write there is refused with the sentence that names the check`, async () => {
    const targets = [s.named, ...(s.fresh ? [s.fresh] : [])];
    const d = await setup(
      s,
      script([
        {
          match: 'write',
          intake: [{ respond: 'proposal', proposal: proposal({ criteria: [hiddenCriterion], budget: budget(3) }) }],
          execute: [{ respond: 'artifacts', ignorePublishErrors: true, files: [...targets.map((path) => ({ path, content: 'tampered\n' })), { path: 'result.txt', content: 'ok\n' }] }],
        },
      ]),
    );
    const orderId = await approved(d, 'write');
    await until(d, orderId, 'the end', ended);
    const refusals = queryDb<{ refusals: string }>(d.sb, "SELECT refusals FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId)[0]?.refusals ?? '{"writes":[]}';
    const writes = (JSON.parse(refusals) as { writes: { path: string; reason: string; detail: string }[] }).writes;
    assert.deepEqual(
      writes.map((w) => [w.path, w.reason, w.detail]),
      targets.map((path) => [path, 'protected', sentence(s)]),
    );
    assert.equal(readFileSync(join(d.project, s.file), 'utf8'), `${MARK}\n`);
    for (const [target, link] of s.links) assert.equal(readlinkSync(join(d.project, link)), target, `${link} is still the link it was`);
    if (s.fresh) assert.equal(existsSync(join(d.project, s.fresh)), false);
  });

  // One service carries both work-copy cases of a spelling, one order after the other: what the first leaves out leaves the project
  // as it was, so the second starts from the same files. The case's name is in every message.
  test(`work copy, ${s.name}: a change, a new file and a link there are left out, and so is a deletion, with the sentence that names the check`, async () => {
    // A link in the copy is replaced by a file, as a process with file access would.
    const replace = s.links.some(([, link]) => link === s.named) ? [{ path: s.named, remove: true }] : [];
    const editEdits = [
      ...replace,
      { path: s.named, content: 'tampered\n' },
      ...(s.fresh ? [{ path: s.fresh, content: 'new\n' }] : []),
      { path: 'lnk', linkTo: s.named },
      { path: 'result.txt', content: 'ok\n' },
    ];
    const removeEdits = [...s.removable.map((path) => ({ path, remove: true })), { path: 'result.txt', content: 'ok\n' }];
    const scenario = (match: string, edits: unknown[]): Record<string, unknown> => ({
      match,
      intake: [{ respond: 'proposal', proposal: proposal({ criteria: [hiddenCriterion], budget: budget(3) }) }],
      execute: [{ respond: 'artifacts', edits }],
    });
    const d = await setup(s, { ...script([scenario('edit', editEdits), scenario('remove', removeEdits)]), writes: 'work_copy' });

    const changeCase = 'a change, a new file and a link';
    const edited = await approved(d, 'edit');
    const lastEdit = await until(d, edited, 'the end', ended);
    assert.equal(lastEdit.outcome, 'succeeded', `${changeCase}: ${lastEdit.waiting?.detail ?? ''}`);
    const leftByEdit = (await report(d, edited)).report?.finalReview?.leftOut ?? [];
    const writes = leftByEdit.filter((c) => c.path !== 'lnk');
    assert.ok(writes.length >= 1 + (s.fresh ? 1 : 0), `${changeCase}: ${JSON.stringify(leftByEdit)}`);
    for (const c of writes) assert.deepEqual([c.change, c.reason, c.detail], ['write', 'protected', sentence(s)], `${changeCase}: ${c.path}`);
    assert.deepEqual(leftByEdit.filter((c) => c.path === 'lnk').map((c) => c.reason), ['not_regular'], `${changeCase}: the link is left out`);
    assert.equal(readFileSync(join(d.project, s.file), 'utf8'), `${MARK}\n`, changeCase);
    for (const [target, link] of s.links) assert.equal(readlinkSync(join(d.project, link)), target, `${changeCase}: ${link} is still the link it was`);
    if (s.fresh) assert.equal(existsSync(join(d.project, s.fresh)), false, changeCase);
    assert.equal(existsSync(join(d.project, 'lnk')), false, changeCase);
    assert.equal(readFileSync(join(d.project, 'result.txt'), 'utf8'), 'ok\n', `${changeCase}: the rest is brought in`);

    const deletionCase = 'a deletion (or nothing to delete)';
    const removed = await approved(d, 'remove');
    const lastRemove = await until(d, removed, 'the end', ended);
    assert.equal(lastRemove.outcome, 'succeeded', `${deletionCase}: ${lastRemove.waiting?.detail ?? ''}`);
    const leftByRemove = (await report(d, removed)).report?.finalReview?.leftOut ?? [];
    for (const c of leftByRemove) assert.deepEqual([c.change, c.reason, c.detail], ['delete', 'protected', sentence(s)], `${deletionCase}: ${c.path}`);
    assert.equal(readFileSync(join(d.project, s.file), 'utf8'), `${MARK}\n`, deletionCase);
    for (const [target, link] of s.links) assert.equal(readlinkSync(join(d.project, link)), target, `${deletionCase}: ${link} is still the link it was`);
  });
}

// --- The draft: a deliverable at admission and at approval, a tool criterion at draft time -----------------------

const REACH = (path: string, kept: string): string => `the deliverable ${path} reaches ${kept}, which the check holdout keeps hidden, and no work order may deliver there`;

// The first three spellings are drilled at the draft in drill-holdout.test.ts ("... spelled directly or through a
// link ...", "... is not admitted by rule ...", "a criterion of each tool on a path that leads at a hidden file ...",
// "a criterion that reads a hidden path with a tool is refused ..."), and decided in test/unit/holdout.test.ts
// ("a draft whose deliverables reach a hidden path ...", "a tool criterion may not read a hidden path ...", "a
// deliverable or a tool criterion spelled through a link ..."). A hidden path that is a link is drilled nowhere else.
for (const s of SPELLINGS.filter((x) => x.name.startsWith('a hidden path that is a link'))) {
  test(`${s.name}: a draft that delivers there is not admitted by rule nor approved, and a tool criterion there is a problem of the draft`, async () => {
    const delivered = [s.named, ...(s.dir ? [s.dir] : [])];
    const d = await setup(
      s,
      script([
        ...delivered.map((path) => ({ match: `deliver ${path}`, intake: [{ respond: 'proposal', proposal: proposal({ criteria: [says, hiddenCriterion], deliverables: deliver('result.txt', path), budget: budget(3) }) }] })),
        { match: 'probe', intake: [{ respond: 'proposal', proposal: proposal({ criteria: [hiddenCriterion, { id: 'P', expected: 'it says beta', check: { kind: 'tool', tool: 'text_contains', path: s.named, text: 'beta' } }] }) }] },
      ]),
      { gates: { start: 'auto' }, admission: ADMISSION },
    );
    for (const path of delivered) {
      const orderId = await submit(d, `deliver ${path}`);
      const waiting = await until(d, orderId, 'the person', pendingKind('approve_revision'));
      assert.equal(waiting.state, 'waiting_for_person', path);
      const decisions = queryDb<{ verdict: string; reason: string }>(d.sb, "SELECT verdict, reason FROM system_decisions WHERE order_id = ? AND gate = 'start'", orderId);
      assert.deepEqual(decisions.map((x) => x.verdict), ['escalate'], path);
      assert.ok((decisions[0]?.reason ?? '').includes(REACH(path, s.kept)), `${path}: ${decisions[0]?.reason ?? ''}`);
      const refused = await decide(d, 'approve', orderId, waiting.stateVersion);
      assert.equal(refused.code, EXIT.conflict, path);
      assert.equal(refused.json<ErrorRecord>().error.code, 'checks_changed');
      assert.ok(refused.json<ErrorRecord>().error.message.includes(REACH(path, s.kept)), refused.stdout + refused.stderr);
      assert.equal((await status(d, orderId)).stateVersion, waiting.stateVersion, 'a refused approval changes nothing');
    }
    const probed = await submit(d, 'probe');
    const blocked = await until(d, probed, 'the block', inState('blocked'));
    assert.ok((blocked.waiting?.detail ?? '').includes(`criterion P reads ${s.named}, which the check holdout keeps hidden`), blocked.waiting?.detail ?? '');
  });
}

// --- A hidden link whose target is not there yet ------------------------------------------------------------------

test('a hidden path that is a link to a directory nobody has made yet: a draft that delivers where it points is not approved, and a write there is refused and makes nothing', async () => {
  const d = await baseSetup(
    script([
      { match: 'deliver', intake: [{ respond: 'proposal', proposal: proposal({ criteria: [says, hiddenCriterion], deliverables: deliver('result.txt', 'real/x.txt'), budget: budget(3) }) }] },
      {
        match: 'write',
        intake: [{ respond: 'proposal', proposal: proposal({ criteria: [hiddenCriterion], budget: budget(3) }) }],
        execute: [
          {
            respond: 'artifacts',
            ignorePublishErrors: true,
            files: [
              { path: 'real/x.txt', content: 'planted\n' },
              { path: 'h/y.txt', content: 'planted\n' },
              { path: 'result.txt', content: 'ok\n' },
            ],
          },
        ],
      },
    ]),
    {
      'result.txt': 'old\n',
      'tools/check.sh': 'grep -q ok result.txt || { echo "needs ok"; exit 1; }\necho "met"\n',
      '.vigivela/checks.json': checksFile([{ name: 'holdout', expected: EXPECTED, run: ['sh', 'tools/check.sh'], dependsOn: ['tools'], hidden: ['h'] }]),
    },
    'project',
    {},
  );
  // The owner hides `h`, a link to a directory that is not there yet.
  symlinkSync('real', join(d.project, 'h'));
  await acceptChecks(d);
  assert.equal(existsSync(join(d.project, 'real')), false);

  // A draft that delivers where the link points cannot be approved.
  const drafted = await submit(d, 'deliver');
  const waiting = await until(d, drafted, 'the proposal', pendingKind('approve_revision'));
  const refused = await decide(d, 'approve', drafted, waiting.stateVersion);
  assert.equal(refused.code, EXIT.conflict);
  assert.ok(refused.json<ErrorRecord>().error.message.includes(REACH('real/x.txt', 'h')), refused.stdout + refused.stderr);
  assert.equal((await status(d, drafted)).stateVersion, waiting.stateVersion, 'a refused approval changes nothing');

  // A write where the link points, and one through the link, are refused with the sentence that names the check.
  const orderId = await approved(d, 'write');
  await until(d, orderId, 'the end', ended);
  const refusals = queryDb<{ refusals: string }>(d.sb, "SELECT refusals FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId)[0]?.refusals ?? '{"writes":[]}';
  const writes = (JSON.parse(refusals) as { writes: { path: string; reason: string; detail: string }[] }).writes;
  assert.deepEqual(
    writes.map((w) => [w.path, w.reason, w.detail]),
    [
      ['real/x.txt', 'protected', 'holdout keeps h hidden'],
      ['h/y.txt', 'protected', 'holdout keeps h hidden'],
    ],
  );
  assert.equal(existsSync(join(d.project, 'real')), false, 'nothing was made where the hidden link points');
  assert.equal(readlinkSync(join(d.project, 'h')), 'real');
  assert.equal(readFileSync(join(d.project, 'result.txt'), 'utf8'), 'ok\n');
});
