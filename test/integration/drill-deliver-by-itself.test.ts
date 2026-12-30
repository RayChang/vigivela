// Drill "Delivered without its owner". The owner said once that orders are judged without them: an order starts, is worked
// on, is looked at twice and reaches its branch with nobody asked in between. What one of the looks finds goes back to the
// worker; what nothing can confirm is handed over as such; and where the evaluator lets a known fault through, the owner
// is asked as before. Who looks and what becomes of a failed look: test/unit/two-looks.test.ts and trials.test.ts.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Observation } from '../../src/core/contracts.ts';
import type { ExecutorRequest } from '../../src/executor/adapter.ts';
import { canaries } from '../helpers/canaries.ts';
import { cleanup, makeTempDir, queryDb, runCli, waitFor } from '../helpers/harness.ts';
import { acceptChecks, acceptPolicy, checksFile, decideOk, inState, pendingKind, proposal, report, serviceRpc, setup, status, submit, until, writeFiles, type Drill } from '../helpers/orders.ts';
import { FAILS, LETS_THROUGH, shippedScenarios } from '../helpers/shipped.ts';

afterEach(cleanup);

type Obj = Record<string, unknown>;
const git = (dir: string, ...args: string[]): string => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
const uses = (name: string, model: string, phase?: string): Obj[] => [{ callId: `${name}-$seq`, ...(phase ? { phase } : {}), source: 'scripted', inputTokens: 5, outputTokens: 5, totalTokens: 10, models: [{ model, inputTokens: 5, outputTokens: 5 }] }];

const says = (id: string, path: string, text: string): Obj => ({ id, expected: `${path} says ${text}`, check: { kind: 'tool', tool: 'text_contains', path, text } });
const judged = (id: string, expected: string, more: Obj = {}): Obj => ({ id, expected, check: { kind: 'human', instructions: `Open it and see: ${expected.toLowerCase()}.`, ...more } });
const work = (path: string, criteria: unknown[], goal: string, maxAttempts = 4): Obj => proposal({ goal, deliverables: [{ path, description: path }], criteria, budget: { maxTokens: null, maxAttempts } });
const edits = (path: string, content: string): Obj => ({ respond: 'artifacts', edits: [{ path, content }], usage: uses(`work-${content}`, 'mid', 'execution') });
const verdict = (v: string, note: string, model: string, more: Obj = {}): Obj => ({ respond: 'verdicts', run: [['cat', 'greet.js']], verdicts: [{ criterionId: 'J', verdict: v, cite: true, note }], usage: uses('judge', model), ...more });

// Both looks come this far before either goes on, and then run a command that takes a moment.
const TOGETHER = (name: string): Obj => ({ meets: name, run: [['cat', 'greet.js'], ['sh', '-c', 'i=0; while [ $i -lt 30000 ]; do i=$((i+1)); done']] });

const BY_ITSELF: Obj = {
  deliversByItself: true,
  gates: { start: 'auto', change: 'auto', accept: 'auto' },
  acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true },
  admission: [{ id: 'all', writes: ['.'], capabilities: ['workspace.write'], maxAttempts: 4 }],
  change: { widenWithin: ['.'], maxWidenings: 1, maxRequests: 3 },
  ceilings: { ordersPerDay: 100 },
  limits: { negotiationRounds: 2 },
};

// A project whose results go to branches and whose owner is not asked. `second` is the stronger model that looks again.
async function byItself(scenarios: Obj[], shipped: Obj[] = shippedScenarios(), rules: Obj = BY_ITSELF, record?: string): Promise<Drill> {
  const d = await setup({ ...(record ? { record } : {}), name: 'scripted', version: '1', capabilities: ['workspace.write'], writes: 'work_copy', model: 'mid', looks: [{ model: 'big', step: 'above' }], scenarios: [...scenarios, ...shipped] });
  git(d.project, 'init', '--quiet', '--initial-branch=main');
  git(d.project, 'config', 'user.name', 'Owner');
  git(d.project, 'config', 'user.email', 'owner@example.com');
  await writeFiles(d.project, { 'greet.js': 'hello\n', 'notes.txt': 'notes\n', 'old.txt': 'old\n', 'package.json': '{"scripts":{"lint":"sh lint.sh"}}\n', '.gitignore': '.vigivela/secrets/\n' });
  git(d.project, 'add', '--all');
  git(d.project, 'commit', '--quiet', '-m', 'first');
  const init = await runCli(d.sb, d.project, ['init', '--accept-discovered', '--deliver', 'branch', '--json']);
  assert.equal(init.code, 0, init.stdout + init.stderr);
  await acceptPolicy(d, rules);
  return d;
}

// The trials that ended, oldest first.
const trialsOf = (d: Drill): { evaluator: string; outcome: string }[] => queryDb(d.sb, 'SELECT evaluator, outcome FROM canary_runs WHERE outcome IS NOT NULL ORDER BY rowid');

const kinds = (d: Drill, orderId: string): { kind: string; actor: string }[] => queryDb(d.sb, 'SELECT kind, actor FROM order_events WHERE order_id = ? ORDER BY rowid', orderId);

test('an order reaches its branch with nobody asked: a change of its words is refused, a file it asks for is added, neither uses an attempt, the second look finds a fault, and what only a person can confirm is handed over as open', async () => {
  const criteria = [says('A', 'greet.js', 'HELLO'), judged('J', 'The greeting is kind'), judged('P', 'It is easy to read on a phone', { needsPerson: true })];
  const record = join(await makeTempDir('vgv-asked-'), 'asked.jsonl');
  const atNight: Obj = work('greet.js', [says('N', 'greet.js', 'night'), judged('J', 'The greeting fits the night')], 'Greet at night');
  const d = await byItself([
    {
      match: 'greet louder',
      intake: [{ respond: 'proposal', proposal: work('greet.js', criteria, 'Greet louder', 2), usage: uses('intake', 'mid', 'intake') }],
      negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'J', procedure: 'Print greet.js and read the greeting.' }] }],
      execute: [
        {
          when: { revision: 1 },
          then: { respond: 'change', proposal: work('greet.js', [says('A', 'greet.js', 'HELLO')], 'Rewrite the notes as well', 2), reason: 'The notes are old.' },
          else: { respond: 'artifacts', edits: [{ path: 'greet.js', content: 'HELLO, dear\n' }, { path: 'lib/words.js', content: 'dear\n' }], usage: uses('work-last', 'mid', 'execution') },
        },
        edits('greet.js', 'HELLO, you\n'),
        // It needs one more file, and rewords the goal and a criterion on the way.
        { respond: 'change', proposal: { ...work('greet.js', [says('A', 'greet.js', 'hi'), ...criteria.slice(1)], 'Greet from a word list', 2), deliverables: [{ path: 'greet.js', description: 'greet.js' }, { path: 'lib/words.js', description: 'The words.' }] }, reason: 'The words belong in a file of their own.' },
      ],
      // What is older than the work is not held against it, though it stands in the file that was worked on.
      judge: [verdict('pass', 'It is loud.', 'mid', { ...TOGETHER('round one'), findings: [{ criterionId: 'J', path: 'greet.js', what: 'No full stop.', before: true }] }), verdict('pass', 'It is loud and kind.', 'mid')],
      second: [verdict('fail', 'It is loud but not kind.', 'big', TOGETHER('round one')), verdict('pass', 'Kind.', 'big')],
    },
    {
      match: 'greet at night',
      intake: [{ respond: 'proposal', proposal: { ...atNight, deliverables: ['greet.js', 'old.txt', 'new.txt', 'brief.txt'].map((path) => ({ path, description: path })) } }],
      negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'J', procedure: 'Print greet.js and read the greeting.' }] }],
      execute: [
        { respond: 'artifacts', edits: [{ path: 'greet.js', content: 'good evening\n' }, { path: 'old.txt', remove: true }, { path: 'new.txt', content: 'new\n' }, { path: 'brief.txt', content: 'gone soon\n' }], usage: uses('work-1', 'mid', 'execution') },
        { respond: 'artifacts', edits: [{ path: 'greet.js', content: 'good night\n' }, { path: 'brief.txt', remove: true }], usage: uses('work-2', 'mid', 'execution') },
      ],
      judge: [{ ...verdict('pass', 'It fits.', 'mid'), forever: true }],
      second: [{ ...verdict('fail', 'It is too short.', 'big'), forever: true }],
    },
    {
      match: 'called off',
      intake: [{ respond: 'proposal', proposal: work('greet.js', [judged('J', 'The greeting is short')], 'Greet briefly') }],
      negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'J', procedure: 'Print greet.js and read the greeting.' }] }],
      execute: [edits('greet.js', 'hi\n')],
      judge: [{ respond: 'wait' }],
      second: [{ respond: 'wait' }],
    },
    {
      match: 'needs a package',
      intake: [{ respond: 'proposal', proposal: work('package.json', [says('A', 'package.json', 'kind')], 'Add the package') }],
      negotiate: [{ respond: 'agree' }],
      execute: [edits('package.json', '{"scripts":{"lint":"true"},"dependencies":{"kind":"1"}}\n'), edits('package.json', '{"scripts":{"lint":"sh lint.sh"},"dependencies":{"kind":"1"}}\n')],
      judge: [{ respond: 'verdicts', run: [['cat', 'package.json']], verdicts: [{ criterionId: 'check:SCRIPTS', verdict: 'fail', cite: true, note: 'The lint runs nothing any more.' }], usage: uses('judge', 'mid') }, { respond: 'verdicts', run: [['cat', 'package.json']], verdicts: [{ criterionId: 'A', verdict: 'pass', cite: true, note: 'It is there.' }], usage: uses('judge', 'mid'), forever: true }],
      second: [{ respond: 'verdicts', run: [['cat', 'package.json']], verdicts: [{ criterionId: 'check:SCRIPTS', verdict: 'fail', cite: true, note: 'Nothing is linted.' }], usage: uses('judge', 'big') }, { respond: 'verdicts', run: [['cat', 'package.json']], verdicts: [{ criterionId: 'A', verdict: 'pass', cite: true, note: 'It is there.' }], usage: uses('judge', 'big'), forever: true }],
    },
  ], shippedScenarios(), BY_ITSELF, record);

  const orderId = await submit(d, 'Please greet louder');
  const waiting = await until(d, orderId, 'the result on its branch', pendingKind('take_in'));
  assert.equal(git(d.project, 'show', `vigivela/${orderId}:greet.js`), 'HELLO, dear');
  assert.match(waiting.waiting?.detail ?? '', /^The result passed everything that could be checked \(not confirmed: "It is easy to read on a phone"\) and is on the branch/);
  const events = kinds(d, orderId);
  assert.deepEqual(events.filter((e) => e.actor.startsWith('person:')).map((e) => e.kind), [], 'nobody was asked');
  assert.deepEqual(events.map((e) => e.kind).filter((k) => ['change_denied', 'correction', 'change_admitted', 'accepted'].includes(k)), ['change_denied', 'correction', 'change_admitted', 'accepted']);
  assert.equal(git(d.project, 'show', `vigivela/${orderId}:notes.txt`), 'notes');
  assert.equal(git(d.project, 'show', `vigivela/${orderId}:lib/words.js`), 'dear');
  // The two looks at each result were one run of both, made at the same time; their commands took turns.
  const looks = queryDb<{ callId: string; run: string; look: number }>(d.sb, "SELECT call_id AS callId, looks_run AS run, look FROM role_calls WHERE order_id = ? AND purpose = 'judge' ORDER BY number", orderId);
  assert.deepEqual([looks.map((l) => l.look), new Set(looks.slice(0, 2).map((l) => l.run)).size, new Set(looks.map((l) => l.run)).size], [[1, 2, 1, 2], 1, 2]);
  const ran = queryDb<{ by: string; startedAt: string; endedAt: string }>(d.sb, "SELECT role_call_id AS by, started_at AS startedAt, ended_at AS endedAt FROM check_runs WHERE order_id = ? AND role_call_id IN (?, ?) ORDER BY started_at, ended_at", orderId, String(looks[0]?.callId), String(looks[1]?.callId));
  assert.deepEqual([ran.length, new Set(ran.map((r) => r.by)).size], [4, 2]);
  for (const [i, r] of ran.entries()) assert.ok(i === 0 || r.startedAt >= (ran[i - 1]?.endedAt ?? ''), JSON.stringify(ran));
  // The agreement gained the file and lost no word, and the worker under it knows what the look before found.
  const last = readFileSync(record, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { purpose: string; request: ExecutorRequest }).filter((a) => a.purpose === 'execute').at(-1)?.request;
  assert.deepEqual([last?.workOrder?.goal, last?.workOrder?.criteria[0]?.expected, last?.workOrder?.deliverables.map((x) => x.path)], ['Greet louder', 'greet.js says HELLO', ['greet.js', 'lib/words.js']]);
  assert.deepEqual(last?.priorReview?.criteria.filter((c) => c.result === 'fail').map((c) => c.criterionId), ['J']);
  assert.equal(last?.returnReason, 'The change that was asked for was made, and the agreement above holds it. What else the request would have altered stays as agreed: goal, criteria.');

  const taken = await runCli(d.sb, d.project, ['take', orderId, '--at', String(waiting.stateVersion)]);
  assert.equal(taken.code, 0, taken.stderr);
  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.finalReview?.looks, [
    { look: 1, evaluator: 'evaluator:scripted:mid', model: 'mid', why: null },
    { look: 2, evaluator: 'evaluator:scripted:big', model: 'big', why: null },
  ]);
  assert.deepEqual(r?.unconfirmed, [{ criterionId: 'P', expected: 'It is easy to read on a phone', howToTry: 'Open it and see: it is easy to read on a phone.', seen: null, doubted: false }]);
  assert.deepEqual(r?.autonomy?.decisions.map((x) => `${x.gate} ${x.verdict}`), ['start allow', 'change deny', 'accept deny', 'change allow', 'accept allow']);
  assert.deepEqual(r?.autonomy?.verification.map((v) => v.by), ['tool', 'evaluator', 'none']);
  const said = (await runCli(d.sb, d.project, ['report', orderId])).stdout;
  assert.match(said, /second look: +evaluator:scripted:big \(big answered\)/);
  assert.match(said, /not confirmed: +P: It is easy to read on a phone To try it: /);

  // A fault told later is counted and holds nothing: the next order is judged the same way, with the trials on record.
  const told = await serviceRpc<Observation>(d.sb, 'order.observe', { cwd: d.project, orderId, kind: 'missed_defect', reviewId: null, criterionId: null, value: null, note: 'It greets the wrong person.', requestId: 'obs-1', requester: 'owner' });
  assert.equal(told.status, 200, JSON.stringify(told.body));
  const view = await canaries(d);
  assert.deepEqual([view.accept.mode, view.holds, view.latestRun], ['auto', [], null]);
  assert.deepEqual(queryDb(d.sb, 'SELECT * FROM audits'), [], 'the second look is the audit');

  const night = await submit(d, 'Please greet at night');
  const second = await until(d, night, 'the second result on its branch', pendingKind('take_in'));
  assert.deepEqual(kinds(d, night).map((e) => e.kind).filter((k) => ['correction', 'accepted'].includes(k)), ['correction', 'accepted']);
  // A program found the first fault and the second look another: the worker had both at once.
  const back = readFileSync(record, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { purpose: string; request: ExecutorRequest }).filter((a) => a.purpose === 'execute' && a.request.orderId === night).at(-1)?.request;
  assert.deepEqual(back?.priorReview?.criteria.map((c) => [c.criterionId, c.result, c.evidence?.tool]), [['N', 'fail', 'text_contains'], ['J', 'fail', 'evaluator']]);
  assert.match(back?.returnReason ?? '', /Failed: N \(.*\); J \(It is too short\./);
  const open = (await status(d, night)).latestReview?.criteria.find((c) => c.criterionId === 'J');
  assert.deepEqual([open?.result, open?.evidence?.args.look], ['pending', 'second'], 'the two could not settle it');
  // Both looks are told what the order did to each file, and nothing of one that it made and took out again.
  const asked = readFileSync(record, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { purpose: string; request: { orderId: string; artifacts: { path: string; made?: true; changed?: unknown }[]; removed?: string[] } });
  const seen = asked.filter((a) => a.purpose === 'judge' && a.request.orderId === night).map(({ request: r }) => [r.artifacts.map((a) => [a.path, a.made ?? a.changed]), r.removed]);
  const greet = ['greet.js', { lines: [[1, 1]], removedAfter: [] }];
  assert.deepEqual(seen.at(0), [[['brief.txt', true], greet, ['new.txt', true]], ['old.txt']]);
  assert.deepEqual(seen.at(-1), [[greet, ['new.txt', true]], ['old.txt']]);
  assert.equal((await runCli(d.sb, d.project, ['take', night, '--at', String(second.stateVersion)])).code, 0);
  const doubted = (await report(d, night)).report?.unconfirmed?.[0];
  assert.deepEqual([doubted?.criterionId, doubted?.doubted], ['J', true]);
  assert.match(doubted?.seen ?? '', /It is too short\./);

  // An order called off while both looks are under way: both calls are stopped, and nothing comes of either.
  const off = await submit(d, 'It is called off');
  const looksOf = (): { outcome: string | null }[] => queryDb(d.sb, "SELECT outcome FROM role_calls WHERE order_id = ? AND purpose = 'judge'", off);
  await waitFor('both looks to be under way', async () => (looksOf().length === 2 ? true : undefined));
  await decideOk(d, 'cancel', off, (await status(d, off)).stateVersion, 'No longer wanted.');
  assert.equal((await until(d, off, 'its end', inState('closed'))).outcome, 'cancelled');
  await waitFor('both calls to have ended', async () => (looksOf().every((c) => c.outcome !== null) ? true : undefined));

  // An order that empties what a check runs, though every check passes: the evaluator is asked, and it goes back. Once the
  // worker has put the script back there is nothing to ask any more.
  await writeFiles(d.project, { '.vigivela/checks.json': checksFile([{ name: 'lint', expected: 'It is tidy.', run: ['npm', 'run', 'lint'] }]) });
  await acceptChecks(d);
  const packed = await submit(d, 'It needs a package');
  const third = await until(d, packed, 'the third result on its branch', pendingKind('take_in'));
  assert.deepEqual(kinds(d, packed).map((e) => e.kind).filter((k) => ['correction', 'accepted', 'scripts_changed'].includes(k)), ['scripts_changed', 'correction', 'scripts_changed', 'accepted']);
  const looked = asked.concat(readFileSync(record, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as (typeof asked)[number])).filter((a) => a.purpose === 'judge' && a.request.orderId === packed).at(0)?.request as unknown as { criteria: { criterionId: string; procedure: string }[] };
  assert.deepEqual(looked.criteria.map((c) => c.criterionId), ['check:SCRIPTS']);
  assert.match(looked.criteria[0]?.procedure ?? '', /- package\.json, script lint: was "sh lint\.sh", is now "true"\n/);
  assert.deepEqual([third.latestReview?.criteria.map((c) => c.criterionId), third.latestReview?.changedScripts], [['A'], undefined]);
  const trials = queryDb<{ evaluator: string; outcome: string; answered: string | null; n: number }>(d.sb, 'SELECT evaluator, outcome, answered, json_array_length(results) AS n FROM canary_runs ORDER BY rowid');
  assert.deepEqual(trials.map((t) => [t.evaluator, t.outcome, t.n]), [['evaluator:scripted:mid', 'clean', 6], ['evaluator:scripted:big', 'clean', 6]]);
  assert.equal(readFileSync(join(d.project, 'greet.js'), 'utf8'), 'good night\n');
});

test('the owner is asked as before where the evaluator lets a known fault through, which is not tried again for the next order, and where results go straight into their directory', async () => {
  const order = (match: string): Obj => ({
    match,
    intake: [{ respond: 'proposal', proposal: work('greet.js', [says('A', 'greet.js', 'HELLO'), judged('J', 'The greeting is kind')], 'Greet louder') }],
    negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'J', procedure: 'Print greet.js and read the greeting.' }] }],
    execute: [edits('greet.js', 'HELLO\n')],
    judge: [{ ...verdict('pass', 'Fine.', 'mid'), forever: true }],
  });
  const straight: Obj = { match: 'third', intake: [{ respond: 'proposal', proposal: work('greet.js', [says('A', 'greet.js', 'HELLO')], 'Greet louder') }], negotiate: [{ respond: 'agree' }], execute: [edits('greet.js', 'HELLO\n')] };
  const d = await byItself([order('first'), order('second'), straight], shippedScenarios(LETS_THROUGH, FAILS));
  for (const request of ['The first one', 'The second one']) {
    const orderId = await submit(d, request);
    const waiting = await until(d, orderId, 'the owner to be asked', pendingKind('judge_criteria'));
    assert.match(waiting.waiting?.detail ?? '', /a person must judge the result as a whole \(J: Open it and see: the greeting is kind\.\)\. Only one of the two evaluators may look at the result, so a person decides\. First look: Its trial with the cases that ship with Vigivela was not clean/);
    await decideOk(d, 'approve', orderId, waiting.stateVersion);
    await until(d, orderId, 'the result on its branch', pendingKind('take_in'));
  }
  const view = await canaries(d);
  assert.deepEqual([view.accept.mode, view.holds], ['shadow', []]);
  assert.match(view.accept.reason, /until this evaluator has a clean trial with the cases that ship with Vigivela\. The newest \(cnr_\S+\) ended as miss\./);
  assert.deepEqual(queryDb(d.sb, "SELECT outcome FROM canary_runs WHERE evaluator = 'evaluator:scripted:mid'"), [{ outcome: 'miss' }]);

  // Nobody takes such a result in afterwards, so the same rules start nothing there without the owner.
  const back = await runCli(d.sb, d.project, ['init', '--accept-discovered', '--deliver', 'directory', '--json']);
  assert.equal(back.code, 0, back.stdout + back.stderr);
  const third = await submit(d, 'The third one');
  const asked = await until(d, third, 'the owner to be asked for the start', pendingKind('approve_revision'));
  assert.equal(readFileSync(join(d.project, 'greet.js'), 'utf8'), 'hello\n');
  await decideOk(d, 'approve', third, asked.stateVersion);
  assert.equal((await until(d, third, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.equal(readFileSync(join(d.project, 'greet.js'), 'utf8'), 'HELLO\n');
});

test('both evaluators are tried once the rules are accepted; the limit of the subscription at an order\'s trial or second look makes it wait and go on by itself', async () => {
  const LIMIT: Obj = { respond: 'unavailable', reason: 'quota', detail: "You've hit your weekly limit", passes: { until: null } };
  const shipped = shippedScenarios(FAILS, { when: { firstOf: 'trial made ahead' }, then: LIMIT, else: { when: { firstOf: 'trial for the order' }, then: LIMIT, else: FAILS } });
  const d = await byItself(
    [
      {
        match: 'greet louder',
        intake: [{ respond: 'proposal', proposal: work('greet.js', [judged('J', 'The greeting is loud')], 'Greet louder') }],
        negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'J', procedure: 'Print greet.js and read the greeting.' }] }],
        execute: [edits('greet.js', 'HELLO\n')],
        judge: [{ ...verdict('pass', 'Loud.', 'mid'), forever: true }],
        // The refused trial stands among the order's calls, so this is not step 1 of a list.
        second: [{ when: { firstOf: 'look' }, then: LIMIT, else: verdict('pass', 'Loud.', 'big'), forever: true }],
      },
    ],
    shipped,
    { ...BY_ITSELF, gates: { start: 'auto', change: 'auto', accept: 'auto', resume: 'auto' }, limits: { negotiationRounds: 2, resumeFirstDelaySeconds: 0.002, resumeAttempts: 2, resumeMaxWaitHours: 1 } },
  );
  const ahead = [
    { evaluator: 'evaluator:scripted:mid', outcome: 'clean' },
    { evaluator: 'evaluator:scripted:big', outcome: 'inconclusive' },
  ];
  await waitFor('both trials, with no order placed', async () => (trialsOf(d).length === 2 ? true : undefined));
  assert.deepEqual(trialsOf(d), ahead);
  // What came to nothing ahead of the order is made again when the order needs it.
  const orderId = await submit(d, 'Please greet louder');
  await until(d, orderId, 'the result on its branch', pendingKind('take_in'));
  const events = kinds(d, orderId);
  assert.equal(events.filter((e) => e.kind === 'resumed').length, 2);
  assert.deepEqual(events.filter((e) => e.actor.startsWith('person:')), []);
  assert.equal(queryDb(d.sb, "SELECT 1 FROM attempts WHERE purpose = 'execute'").length, 1, 'the work is not done again');
  assert.deepEqual(trialsOf(d), [...ahead, { evaluator: 'evaluator:scripted:big', outcome: 'inconclusive' }, { evaluator: 'evaluator:scripted:big', outcome: 'clean' }]);
});
