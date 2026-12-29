// Drill "A series of orders". The owner places orders that build on each other at once. Each begins when those it
// depends on are done, from their results, and beside those it does not depend on; what they made goes in together: one
// request, or one take. Where the owner asked for a look, or an order ends without a result, nothing that depends on it
// begins before they say so.
// Where a series stands in each case is in test/unit/series.test.ts, and what is refused in test/unit/arrange.test.ts.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ErrorRecord, OrderList, OrdersPlaced, PushResult, SeriesList, SeriesResult, SeriesView } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import { addCleanup, cleanup, makeTempDir, runCli, startService, waitFor } from '../helpers/harness.ts';
import { acceptChecks, checksFile, decide, decideOk, inState, pendingKind, proposal, report, setup, status, until, writeFiles, type Drill } from '../helpers/orders.ts';
import { bareRepository, gitAt as git, httpGit, programStandIn, withoutStoredLogins } from '../helpers/remote.ts';

afterEach(cleanup);

type Obj = Record<string, unknown>;

const says = (id: string, path: string, text: string): Obj => ({ id, expected: `${path} says ${text}`, check: { kind: 'tool', tool: 'text_contains', path, text } });
// An order that writes one file, and may count on what another one wrote.
const writes = (match: string, goal: string, path: string, content: string, counts: [string, string][] = [], more: Obj = {}): Obj => ({
  match,
  intake: [{ respond: 'proposal', proposal: proposal({ goal, deliverables: [{ path, description: path }], criteria: [says('A', path, content.trim()), ...counts.map(([p, text], i) => says(`B${i + 1}`, p, text))], ...more }) }],
  execute: [{ respond: 'artifacts', edits: [{ path, content }] }],
});

interface Place extends Drill {
  // What the executor was asked, one request a line.
  asked: string;
}

// `web`: the address the remote is reached at, by the service `github`. The first push goes to the directory: it is made
// and waited for in the process that serves the address.
async function project(scenarios: Obj[], remote: string | null, web: string | null = null, env: Record<string, string> = {}): Promise<Place> {
  const asked = join(await makeTempDir('vgv-asked-'), 'asked.jsonl');
  const d = await setup({ name: 'scripted', version: '1', capabilities: ['workspace.write'], writes: 'work_copy', record: asked, scenarios }, {}, 'project', { VIGIVELA_TEST_TIMES: 'request_look_ms=200,push_again_ms=300', ...env });
  mkdirSync(d.project, { recursive: true });
  git(d.project, 'init', '-q', '-b', 'main');
  git(d.project, 'config', 'user.name', 'Owner');
  git(d.project, 'config', 'user.email', 'one@example.com');
  withoutStoredLogins(d.project);
  await writeFiles(d.project, { 'app.txt': 'app\n', '.gitignore': '.env\n.vigivela/secrets/\n' });
  git(d.project, 'add', '-A');
  git(d.project, 'commit', '-q', '-m', 'first');
  if (remote !== null) {
    git(d.project, 'remote', 'add', 'origin', remote);
    git(d.project, 'push', '-q', '-u', 'origin', 'main');
    if (web !== null) git(d.project, 'remote', 'set-url', 'origin', web);
  }
  const init = await runCli(d.sb, d.project, ['init', '--accept-discovered', '--deliver', remote === null ? 'branch' : 'request', ...(remote === null ? [] : ['--service', web === null ? 'gitlab' : 'github']), '--json']);
  assert.equal(init.code, 0, init.stdout + init.stderr);
  return { ...d, asked };
}

// The forms of the orders, as files, and the series placed from them.
async function placed(d: Drill, title: string, goals: string[], ...more: string[]): Promise<SeriesResult> {
  const dir = await makeTempDir('vgv-forms-');
  const forms = goals.map((goal, i) => {
    const path = join(dir, `${i + 1}.md`);
    writeFileSync(path, `# Goal\n\n${goal}\n`);
    return path;
  });
  const ran = await runCli(d.sb, d.project, ['series', 'submit', title, ...forms, ...more, '--json']);
  assert.equal(ran.code, 0, ran.stdout + ran.stderr);
  return ran.json<SeriesResult>();
}

const shown = async (d: Drill, seriesId: string): Promise<SeriesView> => {
  const [one] = (await runCli(d.sb, d.project, ['series', seriesId, '--json'])).json<SeriesList>().series;
  assert.ok(one);
  return one;
};
const stands = (d: Drill, seriesId: string, standing: SeriesView['standing']): Promise<SeriesView> =>
  waitFor(`the series to be ${standing}`, async () => {
    const now = await shown(d, seriesId);
    return now.standing === standing ? now : undefined;
  });
const start = async (d: Drill, orderId: string): Promise<void> => {
  const { stateVersion } = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, stateVersion);
};
const causeIs = (cause: string) => (s: { waiting: { cause: string } | null }): boolean => s.waiting?.cause === cause;
interface Asked {
  orderId: string;
  purpose: string;
  earlier?: Obj[];
  setAside?: string;
  returnReason?: string;
  priorReview: { criteria: { criterionId: string; result: string }[] } | null;
}
// What the executor was asked for one of the orders.
const askedFor = (d: Place, orderId: string): Asked[] => readFileSync(d.asked, 'utf8').trim().split('\n').map((l) => (JSON.parse(l) as { request: Asked }).request).filter((a) => a.orderId === orderId);
const directories = (d: Drill, ids: string[]): boolean[] => ids.map((id) => existsSync(join(d.sb.stateDir, 'orders', id, 'tree')));
const act = async (d: Drill, ...args: string[]): Promise<SeriesResult> => {
  const ran = await runCli(d.sb, d.project, ['series', ...args, '--json']);
  assert.equal(ran.code, 0, ran.stdout + ran.stderr);
  return ran.json<SeriesResult>();
};

test('three orders are worked one after another, each from the result before it and held to what that was checked for, and one merge closes them all', async () => {
  const there = bareRepository(join((await makeTempDir('vgv-srv-')), 'app.git'), { says: 'View merge request for $branch: https://git.example.com/owner/app/-/merge_requests/7' });
  const d = await project(
    [
      writes('store', 'Keep a store', 'store.txt', 'STORE\n'),
      // It breaks what the first made, and is told so.
      {
        ...writes('page', 'Show a page', 'page.txt', 'PAGE\n', [], { deliverables: [{ path: 'page.txt', description: 'the page' }, { path: 'store.txt', description: 'the store' }] }),
        execute: [
          { respond: 'artifacts', edits: [{ path: 'page.txt', content: 'PAGE\n' }, { path: 'store.txt', content: 'EMPTY\n' }] },
          { respond: 'artifacts', edits: [{ path: 'page.txt', content: 'PAGE\n' }, { path: 'store.txt', content: 'STORE of the page\n' }] },
        ],
      },
      writes('sync', 'Sync the two', 'sync.txt', 'SYNC\n', [['store.txt', 'STORE'], ['page.txt', 'PAGE']]),
    ],
    there,
  );
  const { series, startsFrom } = await placed(d, 'Work offline', ['Build the store', 'Build the page', 'Build the sync']);
  const { seriesId } = series;
  // The public shapes.
  assert.deepEqual(Object.keys(series).sort(), ['createdAt', 'mainLine', 'needs', 'orders', 'remote', 'seriesId', 'standing', 'title']);
  assert.deepEqual(Object.keys(series.orders[0] ?? {}).sort(), ['dependsOn', 'done', 'goal', 'lookAfter', 'nextAction', 'orderId', 'outcome', 'place', 'state', 'stateVersion', 'waiting']);
  const branch = `vigivela/${seriesId}`;
  const ids = series.orders.map((o) => o.orderId);
  const [first = '', second = '', third = ''] = ids;
  assert.deepEqual([startsFrom?.branch, startsFrom?.mainLine, ids.length], [branch, 'main', 3]);

  // Only the first is asked about; the others wait for their turn, and need nobody.
  const drafted = await until(d, first, 'the proposal', pendingKind('approve_revision'));
  assert.deepEqual(drafted.series, { seriesId, title: 'Work offline', place: 1, of: 3 });
  const waits = await status(d, second);
  assert.deepEqual([waits.state, waits.waiting?.cause, waits.nextAction.actor, waits.place], ['received', 'series_turn', 'service', null]);
  assert.equal(readFileSync(d.asked, 'utf8').trim().split('\n').length, 1);
  assert.match((await runCli(d.sb, d.project, ['series'])).stdout, new RegExp(`^Series ${seriesId}: Work offline\\n  waits for you\\n +1 +${first} +waiting_for_person +Keep a store\\n +2 +${second} +waits for its turn +Build the page  \\(after 1\\)\\n`));

  await start(d, first);
  // Done, and nothing for the owner to do about it: it waits for the others.
  const done = await until(d, first, 'to have joined', causeIs('in_series'));
  assert.deepEqual([done.state, done.pendingDecision, done.nextAction.actor], ['waiting_for_person', null, 'service']);
  const back = await decide(d, 'return', first, done.stateVersion, 'I want it otherwise');
  assert.equal(back.code, EXIT.conflict);
  assert.match(back.stdout, new RegExp(`vigivela series add ${seriesId}`));
  // The service is stopped hard in the middle of the series: the next one goes on from where it was.
  await until(d, second, 'the proposal', pendingKind('approve_revision'));
  assert.equal(git(d.project, 'rev-parse', `vigivela/${second}`), done.place?.commit ?? '');
  await d.service.kill();
  d.service = await startService(d.sb);
  await start(d, second);
  const held = await until(d, second, 'to have joined', causeIs('in_series'));
  assert.deepEqual(held.workOrder?.criteria.map((c) => [c.id, c.from?.place]), [['A', undefined], ['earlier:1:A', 1]]);
  assert.deepEqual(askedFor(d, second).map((a) => [a.purpose, a.earlier?.map((e) => e.id), a.priorReview?.criteria.filter((c) => c.result === 'fail').map((c) => c.criterionId)]), [
    ['intake', ['earlier:1:A'], undefined],
    ['execute', undefined, undefined],
    ['execute', undefined, ['earlier:1:A']],
  ]);
  await start(d, third);

  const offered = await until(d, third, 'the request', causeIs('request_open'));
  assert.deepEqual([(await shown(d, seriesId)).standing, offered.pendingDecision?.commands], ['offered', ['take']]);
  // One branch there, sent once, with a commit of each order.
  assert.equal(git(there, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/vigivela'), branch);
  assert.equal(git(there, 'log', '--reverse', '--format=%s|%(trailers:key=Vigivela-Order,valueonly,separator=)', `main..${branch}`), `Keep a store|${first}\nShow a page|${second}\nSync the two|${third}`);
  const pushes = readFileSync(join(there, 'pushes'), 'utf8').split('\n').filter((l) => l.startsWith('vigivela/'));
  assert.equal(pushes.length, 1);
  assert.match(pushes[0] ?? '', /\tmerge_request\.title=Work offline\tmerge_request\.description=.*Keep a store.*Show a page.*Sync the two/);
  // Only the last directory stands: it holds all of it.
  await waitFor('the earlier directories to go', () => Promise.resolve(directories(d, ids).join() === 'false,false,true' ? true : undefined));

  // Checks accepted now name the orders they come too late for, also those whose directories are gone.
  await writeFiles(d.project, { '.vigivela/checks.json': checksFile([{ name: 'stored', expected: 'it stores', run: ['true'], appliesTo: ['store.txt'] }]) });
  assert.deepEqual((await acceptChecks(d)).ordersAgreedBefore?.map((o) => [o.orderId, o.checks, o.held]), [[first, ['stored'], false], [second, ['stored'], false]]);

  const other = join(d.sb.base, 'other');
  git(d.sb.base, 'clone', '-q', there, other);
  git(other, '-c', 'user.name=Else', '-c', 'user.email=e@example.com', 'merge', '-q', '--no-ff', '-m', 'Merge it', `origin/${branch}`);
  git(other, 'push', '-q', 'origin', 'main');
  for (const id of ids) {
    assert.equal((await until(d, id, 'closure', inState('closed'))).outcome, 'succeeded');
    const { report: r } = await report(d, id);
    assert.deepEqual([r?.closure?.code, r?.delivery?.takenIn, r?.series?.of], ['taken_in', git(other, 'rev-parse', 'main'), 3]);
  }
  assert.equal((await shown(d, seriesId)).standing, 'over');
  await until(d, third, 'the directory to go', (s) => s.place?.branchKept === false);
  assert.equal(git(d.project, 'for-each-ref', 'refs/heads/vigivela', 'refs/vigivela'), '');
}, 30_000);

test('orders that name what they depend on: those that can begin work at the same time, the later ones go on top of the earlier and put a clash right by themselves, and one that has nothing to do with them goes its own way', async () => {
  const menu = (...lines: string[]): Obj => ({ path: 'menu.txt', content: `MENU\n${lines.map((l) => `${l}\n`).join('')}` });
  // An order that writes a file of its own and a line into the menu.
  const adds = (match: string, name: string, ...more: string[][]): Obj => ({
    ...writes(match, `Add the ${name}`, `${name}.txt`, `${name}\n`, [['menu.txt', name]], { deliverables: [{ path: `${name}.txt`, description: name }, { path: 'menu.txt', description: 'the menu' }] }),
    execute: [[name], ...more].map((lines) => ({ respond: 'artifacts', edits: [{ path: `${name}.txt`, content: `${name}\n` }, menu(...lines)] })),
  });
  const d = await project(
    [
      writes('Build the menu', 'Keep a menu', 'menu.txt', 'MENU\n'),
      adds('Build the page', 'page'),
      writes('Build the help', 'Write a help', 'help.txt', 'HELP\n', [['menu.txt', 'MENU']]),
      // It changes the place in the menu that the page has changed as well.
      adds('Build the sync', 'sync', ['page', 'sync']),
      writes('Build the tour', 'Show a tour', 'tour.txt', 'TOUR\n', [['menu.txt', 'page'], ['menu.txt', 'sync'], ['help.txt', 'HELP']]),
      writes('Mend a word', 'Mend a word', 'app.txt', 'App\n'),
    ],
    null,
    null,
    { VIGIVELA_TEST_FAULT: 'crash_before_order_moves' },
  );
  const dir = await makeTempDir('vgv-forms-');
  const form = (name: string, goal: string, dependsOn: string[] | null): string => {
    const path = join(dir, `${name}.md`);
    writeFileSync(path, `# Goal\n\n${goal}\n${dependsOn === null ? '' : `\n# Part of\n\nWork offline\n\n# Depends on\n\n${dependsOn.join('\n')}\n`}`);
    return path;
  };
  const submit = (...args: string[]): ReturnType<typeof runCli> => runCli(d.sb, d.project, ['submit', '--file', ...args, '--json']);

  // A cycle: nothing of it is placed, not even the order that has nothing to do with it.
  const word = form('word', 'Mend a word', null);
  const cycle = await submit(word, form('menu', 'Build the menu', ['tour']), form('tour', 'Build the tour', ['menu']));
  assert.match(cycle.json<ErrorRecord>().error.message, /^Nothing was placed\. These orders wait for each other, .*: "menu" depends on "tour", which depends on "menu"\.$/);
  assert.deepEqual((await runCli(d.sb, d.project, ['list', '--json'])).json<OrderList>().orders, []);

  // In no order at all: the service arranges them.
  const ran = await submit(form('tour', 'Build the tour', ['page', 'help', 'sync']), form('sync', 'Build the sync', ['menu']), word, form('page', 'Build the page', ['menu']), form('menu', 'Build the menu', []), form('help', 'Build the help', ['menu.md']), '--look-after', 'help');
  assert.equal(ran.code, 0, ran.stdout + ran.stderr);
  const placed = ran.json<OrdersPlaced>();
  assert.deepEqual(Object.keys(placed).sort(), ['named', 'orders', 'projectId', 'schemaVersion', 'series', 'toldBy']);
  const id = Object.fromEntries(placed.named.map(({ name, orderId }) => [name, orderId])) as Record<string, string> as Record<'menu' | 'page' | 'help' | 'sync' | 'tour' | 'word', string>;
  const series = placed.series[0]?.series;
  assert.ok(series);
  const { seriesId } = series;
  assert.deepEqual([placed.series.length, placed.orders.map((o) => o.orderId), series.title], [1, [id.word], 'Work offline']);
  assert.deepEqual(series.orders.map((o) => [o.orderId, o.dependsOn, o.lookAfter]), [[id.menu, [], false], [id.sync, [1], false], [id.page, [1], false], [id.help, [1], true], [id.tour, [2, 3, 4], false]]);

  // The menu and the word begin at once; the word is done and taken in while the others are at work.
  await start(d, id.menu);
  await start(d, id.word);
  const mended = await until(d, id.word, 'the result', pendingKind('take_in'));
  assert.equal(mended.series, undefined);
  await until(d, id.menu, 'to have joined', causeIs('in_series'));
  // Three depend on the menu alone: all of them are drafted before one of them is started.
  await Promise.all([id.page, id.help, id.sync].map((one) => until(d, one, 'the proposal', pendingKind('approve_revision'))));
  assert.match((await status(d, id.tour)).waiting?.detail ?? '', /^It depends on orders 2, 3 and 4 of its series and begins when those are done\.$/);
  await decideOk(d, 'take', id.word, mended.stateVersion);

  await start(d, id.page);
  const page = await until(d, id.page, 'to have joined', causeIs('in_series'));
  // The help is done after the page, and has not seen it. The service stops hard when that is on record, and before the
  // files are there.
  await start(d, id.help);
  assert.equal(await d.service.exited, null, 'the service was killed by the fault');
  delete d.sb.env.VIGIVELA_TEST_FAULT;
  d.service = await startService(d.sb);
  const help = await until(d, id.help, 'the stop for a look', causeIs('series_look'));
  assert.equal(git(d.project, 'rev-parse', `${help.place?.commit}^`), page.place?.commit);
  assert.equal(readFileSync(join(d.sb.stateDir, 'orders', id.help, 'tree', 'page.txt'), 'utf8'), 'page\n');
  // What the page was checked for holds for the help as well now. (It asks itself for what the menu was checked for.)
  assert.deepEqual(help.workOrder?.criteria.map((c) => c.id), ['A', 'B1', 'earlier:3:A', 'earlier:3:B1']);
  assert.deepEqual(help.latestReview?.criteria.map((c) => `${c.criterionId} ${c.result}`), ['A pass', 'B1 pass', 'earlier:3:A pass', 'earlier:3:B1 pass']);
  assert.equal(askedFor(d, id.help).filter((a) => a.purpose === 'execute').length, 1);

  // The sync changed the line of the menu that the page had changed: its own worker puts it right, and nobody is asked.
  await start(d, id.sync);
  const sync = await until(d, id.sync, 'to have joined', causeIs('in_series'));
  const [before, after] = askedFor(d, id.sync).filter((a) => a.purpose === 'execute');
  assert.deepEqual([before?.setAside, before?.returnReason ?? null], [undefined, null]);
  assert.match(after?.setAside ?? '', /^-?.*[\s\S]*\+sync\n/);
  assert.match(after?.returnReason ?? '', /^Orders 3 and 4 of the series were done while this one was at work, and both changed the same place in menu\.txt\. Those files now stand as they were left there/);
  assert.equal(git(d.project, 'show', `${sync.place?.commit}:menu.txt`), 'MENU\npage\nsync');
  assert.equal(git(d.project, 'rev-parse', `${sync.place?.commit}^`), help.place?.commit);

  // The tour waits for the look at the help only.
  assert.equal((await status(d, id.tour)).waiting?.cause, 'series_turn');
  await act(d, 'go-on', seriesId, '--order', id.help);
  await start(d, id.tour);
  const whole = await until(d, id.tour, 'the result', pendingKind('take_in'));
  await decideOk(d, 'take', id.tour, whole.stateVersion);
  assert.equal(git(d.project, 'log', '--format=%s', whole.place?.commit ?? ''), 'Show a tour\nAdd the sync\nWrite a help\nAdd the page\nKeep a menu\nfirst');
  assert.deepEqual(['app.txt', 'tour.txt', 'menu.txt'].map((f) => readFileSync(join(d.project, f), 'utf8')), ['App\n', 'TOUR\n', 'MENU\npage\nsync\n']);
  assert.deepEqual((await shown(d, seriesId)).orders.map((o) => o.outcome), Array(5).fill('succeeded'));
}, 30_000);

test('a series stops where the owner wants to look and where an order ends without a result, takes an added order, and comes in with one take', async () => {
  const d = await project(
    [
      writes('store', 'Keep a store', 'store.txt', 'STORE\n'),
      writes('page', 'Show a page', 'page.txt', 'PAGE\n'),
      writes('plain view', 'Show a plain view', 'view.txt', 'VIEW\n', [['store.txt', 'STORE']]),
      writes('sync', 'Sync the two', 'sync.txt', 'SYNC\n', [['view.txt', 'VIEW']]),
      writes('colour', 'Give it a colour', 'colour.txt', 'BLUE\n', [['sync.txt', 'SYNC']]),
      ...['left', 'right'].map((side) => writes(side, `Go ${side}`, 'way.txt', `${side}\n`, [], { budget: { maxTokens: null, maxAttempts: 1 } })),
      writes('end', 'Arrive', 'end.txt', 'END\n'),
      writes('after all', 'Go both ways', 'way.txt', 'left, right\n'),
    ],
    null,
  );
  const { series } = await placed(d, 'Work offline', ['Build the store', 'Build the page', 'Build the sync'], '--look-after', '1');
  const { seriesId } = series;
  const [first = '', second = '', third = ''] = series.orders.map((o) => o.orderId);
  await start(d, first);

  // The look: nothing after it begins, and the owner is told what to do.
  const look = await until(d, first, 'the stop for a look', causeIs('series_look'));
  assert.equal(look.nextAction.actor, 'person');
  assert.match(look.nextAction.description, new RegExp(`vigivela open ${first}\\. Then go on with order 2: vigivela series go-on ${seriesId}`));
  assert.deepEqual((await shown(d, seriesId)).needs, { orderId: first, description: look.nextAction.description });
  assert.match((await runCli(d.sb, d.project, ['open', first])).stdout, /Keep a store/);
  assert.match((await runCli(d.sb, d.project, ['list'])).stdout, new RegExp(`${first}  waiting_for_person +needs you`));
  await act(d, 'go-on', seriesId);

  // The second is cancelled at work: the third may count on it, so it does not begin.
  const { stateVersion } = await until(d, second, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'cancel', second, stateVersion, 'Not this way');
  const held = await until(d, third, 'the stop', causeIs('series_held'));
  assert.deepEqual([held.nextAction.actor, held.place], ['person', null]);

  // Another one takes its place, and starts from the first. It has the next free number.
  const { added = '', series: longer } = await act(d, 'add', seriesId, 'Build a plain view instead');
  assert.deepEqual(longer.orders.map((o) => [o.orderId, o.dependsOn]), [[first, []], [second, [1]], [third, [2, 4]], [added, [2]]]);
  await start(d, added);
  await start(d, third);
  await until(d, third, 'the result', pendingKind('take_in'));
  // One more, while the whole result waits already.
  const { added: last = '' } = await act(d, 'add', seriesId, 'Give it a colour');
  await start(d, last);
  const whole = await until(d, last, 'the result', pendingKind('take_in'));
  assert.equal((await status(d, third)).waiting?.cause, 'in_series', 'one order offers it all');
  await stands(d, seriesId, 'offered');

  // The main line changed the same place: what is said to do about it can be done for a series.
  writeFileSync(join(d.project, 'store.txt'), 'ANOTHER\n');
  git(d.project, 'add', '-A');
  git(d.project, 'commit', '-q', '-m', 'meanwhile');
  const clash = (await decide(d, 'take', last, whole.stateVersion)).json<ErrorRecord>().error;
  assert.equal(clash.code, 'not_taken_in');
  assert.match(clash.message, new RegExp(`changed the same place in store\\.txt\\. .*vigivela series cancel ${seriesId} `));
  assert.doesNotMatch(clash.message, /vigivela (cancel|return) /);
  git(d.project, 'reset', '-q', '--keep', 'HEAD~1');

  await decideOk(d, 'take', last, whole.stateVersion);
  assert.equal(git(d.project, 'log', '--reverse', '--format=%s', 'main'), 'first\nKeep a store\nShow a plain view\nSync the two\nGive it a colour');
  assert.equal(existsSync(join(d.project, 'colour.txt')), true);
  const list = (await runCli(d.sb, d.project, ['list', '--json'])).json<OrderList>().orders;
  assert.deepEqual(list.map((o) => [o.orderId, o.outcome]).sort(), [[first, 'succeeded'], [second, 'cancelled'], [added, 'succeeded'], [third, 'succeeded'], [last, 'succeeded']].sort());
  const late = await runCli(d.sb, d.project, ['series', 'add', seriesId, 'One more']);
  assert.equal(late.code, EXIT.conflict);

  // Two that change the same place, and the second has no attempt left to put it right: that is the owner's.
  const dir = await makeTempDir('vgv-forms-');
  const paths = [['left', ''], ['right', ''], ['end', 'left\nright']].map(([name = '', needs = '']) => {
    writeFileSync(join(dir, `${name}.md`), `# Goal\n${name}\n# Part of\nThe way\n# Depends on\n${needs}\n`);
    return join(dir, `${name}.md`);
  });
  const both = await runCli(d.sb, d.project, ['submit', '--file', ...paths, '--json']);
  assert.equal(both.code, 0, both.stdout + both.stderr);
  const [other] = both.json<OrdersPlaced>().series.map((s) => s.series);
  assert.ok(other);
  const [left = '', right = ''] = other.orders.map((o) => o.orderId);
  await start(d, left);
  await until(d, left, 'to have joined', causeIs('in_series'));
  await start(d, right);
  const stuck = await until(d, right, 'the owner to be asked', pendingKind('resolve_block'));
  assert.match(stuck.waiting?.detail ?? '', /^Order 1 of the series was done while this one was at work, and both changed the same place in way\.txt\. The attempt limit of 1 is used up\.$/);
  assert.equal(git(d.project, 'show', `vigivela/${right}:way.txt`), 'right', 'what it made is still on its branch');
  assert.equal((await shown(d, other.seriesId)).needs?.orderId, right);
  // Another order goes on from it, in its place. What clashed is not taken over.
  await decideOk(d, 'fail', right, stuck.stateVersion, 'Not beside the other');
  const end = other.orders[2]?.orderId ?? '';
  const waits = await until(d, end, 'the stop', causeIs('series_held'));
  assert.match(waits.nextAction.description, new RegExp(`with --from ${right} to go on from what that one made`));
  const { added: instead = '', series: mended } = await act(d, 'add', other.seriesId, 'Both of them after all', '--from', right);
  assert.deepEqual(mended.orders.map((o) => o.dependsOn), [[], [], [1, 2, 4], [2]]);
  await start(d, instead);
  await until(d, instead, 'to have joined', causeIs('in_series'));
  assert.equal(git(d.project, 'show', `vigivela/${instead}:way.txt`), 'left, right');
  assert.equal((await status(d, instead)).continues, right);
  // A series that is given up closes all it has left, also what has not begun.
  const given = await act(d, 'cancel', other.seriesId, 'No longer wanted');
  assert.deepEqual([given.series.standing, given.series.orders.map((o) => o.outcome)], ['over', ['cancelled', 'failed', 'cancelled', 'cancelled']]);

  // What cannot be placed is refused as a whole, and says why.
  const form = join(await makeTempDir('vgv-form-'), 'one.md');
  writeFileSync(form, '# Goal\n\nBuild it\n');
  const refused = async (why: RegExp, ...args: string[]): Promise<void> => {
    const ran = await runCli(d.sb, d.project, ['series', ...args]);
    assert.notEqual(ran.code, 0, args.join(' '));
    assert.match(ran.stdout + ran.stderr, why);
  };
  await Promise.all([
    refused(/One order alone: vigivela submit --file/, 'submit', 'One', form),
    refused(/--look-after takes the number of an order that another one follows \(1 to 1\)/, 'submit', 'Two', form, form, '--look-after', '2'),
    refused(/The form could not be read/, 'submit', 'Two', form, `${form}.gone`),
    refused(/Usage: vigivela series go-on/, 'go-on'),
    refused(/ser_none/, 'ser_none'),
  ]);
  assert.equal((await runCli(d.sb, d.project, ['init', '--accept-discovered', '--deliver', 'directory', '--json'])).code, 0);
  await refused(/^[\s\S]*Nothing was placed: [\s\S]*vigivela init --deliver branch/, 'submit', 'Two', form, form);
  assert.equal((await runCli(d.sb, d.project, ['series', '--json'])).json<SeriesList>().series.length, 2);
}, 30_000);

test('a result that may hold a secret joins its series on the owner\'s word; an order added later goes into the same request; a series given up closes it', async () => {
  const SECRET = 'p8Qz-41kd-Lr77-vN';
  const srv = join(await makeTempDir('vgv-srv-'), 'srv');
  const there = bareRepository(join(srv, 'owner/app.git'));
  const server = httpGit(srv, null);
  addCleanup(() => Promise.resolve(server.stop()));
  const gh = programStandIn(join(await makeTempDir('vgv-bin-'), 'bin'), 'gh');
  const leaks = (words: string): Obj => ({ respond: 'artifacts', edits: [{ path: 'store.txt', content: `STORE ${words} ${SECRET}\n` }] });
  const d = await project(
    [
      { ...writes('store', 'Keep a store', 'store.txt', 'STORE'), execute: [leaks('with'), leaks('still with')] },
      writes('page', 'Show a page', 'page.txt', 'PAGE\n', [['store.txt', 'STORE']]),
      // It is meant to undo what the page said.
      writes('colour', 'Give it a colour', 'page.txt', 'BLUE\n', [], { replaces: [{ criterion: 'earlier:2:A', reason: 'The colour takes its place' }] }),
    ],
    there,
    `${server.web}/owner/app.git`,
    { PATH: `${gh.dir}:${process.env.PATH ?? ''}` },
  );
  await writeFiles(d.project, { '.env': `DATABASE_PASSWORD=${SECRET}\n` });
  assert.equal((await runCli(d.sb, d.project, ['config', 'delivery', 'gh', '--json'])).code, 0);
  const { series } = await placed(d, 'Work offline', ['Build the store', 'Build the page']);
  const { seriesId } = series;
  const [first = '', second = ''] = series.orders.map((o) => o.orderId);
  await start(d, first);
  const held = await until(d, first, 'the secret to be found', causeIs('secret_found'));
  assert.deepEqual([held.pendingDecision?.commands, (await status(d, second)).waiting?.cause], [['return', 'cancel'], 'series_turn']);
  const pushed = await runCli(d.sb, d.project, ['push', first, '--anyway', '--at', String(held.stateVersion), '--json']);
  assert.deepEqual([pushed.code, pushed.json<PushResult>().joins, pushed.json<PushResult>().sent], [0, true, false]);
  await start(d, second);
  await until(d, second, 'the request', causeIs('request_open'));
  assert.deepEqual(gh.requests().map((r) => [r.title, r.branch, r.state]), [['Work offline', `vigivela/${seriesId}`, 'OPEN']]);

  const { added = '' } = await act(d, 'add', seriesId, 'Give it a colour');
  const undoes = await until(d, added, 'the proposal', pendingKind('approve_revision'));
  assert.deepEqual(undoes.workOrder?.replaces, [{ criterion: 'earlier:2:A', expected: 'page.txt says PAGE', reason: 'The colour takes its place' }]);
  assert.match((await runCli(d.sb, d.project, ['status', added])).stdout, /given up: +earlier:2:A: page\.txt says PAGE \(The colour takes its place\)/);
  await start(d, added);
  const open = await until(d, added, 'the same request', causeIs('request_open'));
  assert.deepEqual([gh.requests().length, open.place?.request?.address, open.place?.request?.added], [1, 'https://service.example/owner/app/pull/1', 0]);
  const { body = '' } = gh.requests()[0] ?? {};
  assert.match(body, /Keep a store[\s\S]*Show a page[\s\S]*Give it a colour\n- No longer so, on purpose: page\.txt says PAGE \(The colour takes its place\)/);
  assert.equal(body.match(/page\.txt says PAGE/g)?.length, 1, 'it is not among what was confirmed');
  assert.equal(git(there, 'rev-parse', `vigivela/${seriesId}`), open.place?.commit ?? '');

  const given = await act(d, 'cancel', seriesId, 'No longer wanted');
  assert.match(given.note ?? '', /^Its pull request at GitHub is closed: https:\/\/service\.example\/owner\/app\/pull\/1\./);
  assert.deepEqual([gh.requests()[0]?.state, given.series.orders.map((o) => o.outcome)], ['CLOSED', ['cancelled', 'cancelled', 'cancelled']]);
  // Where the project is removed, the request that all three share is not told of as open.
  assert.match((await runCli(d.sb, d.project, ['project', 'remove'])).stdout, /Not touched: the project's directory, its code, the branches of its orders\./);
}, 30_000);
