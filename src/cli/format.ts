// Human-readable output. Every command also has a --json form that prints the
// public record unchanged; these functions only render it for people.
import type {
  FoundFault,
  NumberedOrder,
  NumbersView,
  ObservationResult,
  OpenView,
  Authorization,
  AutonomyReport,
  CheckToolName,
  Baseline,
  BlockRecord,
  AuditsView,
  CanariesView,
  CanaryRun,
  ChecksFound,
  ChecksView,
  FoundCheck,
  TriedCheck,
  ConfigView,
  Criterion,
  DecisionResult,
  DeliveryChoice,
  DeliveryReport,
  InitPreview,
  InitResult,
  InterventionSummary,
  JournalEntry,
  JournalView,
  ProgramFound,
  LeftOutChange,
  OrderCallsView,
  OrderAgreedBefore,
  OrderList,
  OrderPlace,
  OrderRequest,
  OrdersPlaced,
  OrderStart,
  OrderStatus,
  PolicyRules,
  PolicyView,
  ProjectList,
  ProjectSource,
  PushResult,
  RegisteredCheck,
  RemoteTrial,
  ReportView,
  Review,
  SeriesList,
  SeriesOrderView,
  SeriesResult,
  SeriesStanding,
  SeriesView,
  UsageSummary,
  SourceSet,
  SubmissionResult,
  WorkOrder,
} from '../core/contracts.ts';
import { goalIn } from '../core/order-form.ts';
import type { HealthResult } from '../core/protocol.ts';
import { briefRows, changeWords, executorName, isReady, languageName, placeWord, requestLabel, requestWord, staleWords, statusRow, testsWords, notToBeHadWords, waitsForOwner, howFarWords, kindWords, largeWords, workedWords } from '../core/words.ts';

// Text without the characters that steer a terminal or turn the order in which a line is read. An agent, a file of the
// project and a server that answers can write some: whatever is shown to a person goes through here, so that they read what is there.
export const plain = (text: string): string => text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, '');

// The display order of sources; interactive init numbers them in this order.
export function numberedSources(set: SourceSet): ProjectSource[] {
  return [...set.contextSources, ...set.skills];
}

function sourceLine(source: ProjectSource): string {
  const label = source.kind === 'skill' ? `${source.name} (${source.path})` : source.path;
  const origin = source.origin === 'added' ? '  [added]' : '';
  return `${source.kind.padEnd(12)} ${label}${origin}`;
}

function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export function preview(p: InitPreview): string {
  const lines = [
    `Project root: ${p.root}`,
    p.registered ? `Registered as ${p.projectId}.` : 'Not registered yet.',
    '',
    'Sources to save:',
  ];
  const sources = numberedSources(p.toSave);
  if (sources.length === 0) lines.push('  (none)');
  sources.forEach((source, i) => lines.push(`  ${String(i + 1).padStart(2)}. ${sourceLine(source)}`));
  if (p.toSave.leftOut) lines.push('', 'Left out before, and still (--add <path> takes one back):', ...p.toSave.leftOut.map((path) => `  ${path}`));
  if (p.skipped.length > 0) {
    lines.push('', 'Skipped:');
    for (const s of p.skipped) lines.push(`  ${s.path}: ${s.reason}`);
  }
  const ready = p.offer?.programs?.filter((found) => found.state === 'ready' && found.remote !== null) ?? [];
  // The service is named where the address of the remote does not say which it is.
  const unsaid = (found: ProgramFound): string => (p.offer?.remotes.find((r) => r.name === found.remote)?.service == null ? ` --service ${found.name === 'gh' ? 'github' : 'gitlab'}` : '');
  if (ready.length > 0) lines.push('', ...ready.map((found) => `${found.name} is ready for ${found.remote}: vigivela init --accept-discovered --deliver request --remote ${found.remote}${unsaid(found)} --with ${found.name}`));
  return lines.join('\n');
}

export const programReady = (name: string): string => `  ${name} is ready here, and was not named: requests are made with git. To use it: vigivela config delivery ${name} (or init --with ${name})`;

export function initResult(r: InitResult): string {
  const head = r.created
    ? `Registered project ${r.projectId}.`
    : `Project ${r.projectId} was already registered; its context sources were updated.`;
  const lines = [head, `  root: ${r.root}`];
  const sources = numberedSources(r);
  if (sources.length === 0) lines.push('  sources: none');
  for (const source of sources) lines.push(`  ${sourceLine(source)}`);
  if (r.leftOut) lines.push(`  left out: ${r.leftOut.join(', ')} (vigivela init --add <path> takes one back)`);
  const k = r.keyFile;
  lines.push(`  key file: ${k.path} (${k.created ? 'made now; it holds no key yet' : 'left as it is'})`);
  if (k.gitignore === 'added') lines.push('  .gitignore: a line was added that keeps the key file out of git');
  else if (k.gitignore === 'present') lines.push('  .gitignore: already keeps the key file out of git');
  if (k.detail !== null) lines.push(`  ${k.detail}`);
  const made = r.repositoryMade;
  if (made) lines.push(`  git repository: ${made.made === 'repository' ? 'made here' : 'its first commit was made'}, on ${made.mainLine}, with ${made.files} file(s)${made.leftOut.length > 0 ? `; .gitignore leaves out ${made.leftOut.join(', ')}` : ''}`);
  lines.push(`  results: ${deliveryWords(r.delivery)}`);
  if (r.delivery.way === 'request' && r.delivery.with !== 'git') lines.push(`  requests are made with: ${r.delivery.with}`);
  if (r.otherBranch !== undefined && r.delivery.way !== 'directory') lines.push(`  you are on ${r.otherBranch}: orders start from ${r.delivery.mainLine} and go into it. Another branch: --main-line <branch>`);
  if (r.page) lines.push(`  page: starts with ${r.page}`);
  if (r.delivery.way === 'request' && r.remoteTrial) lines.push(...trialLines(r.delivery, r.remoteTrial).map((line) => `  ${line}`));
  return lines.join('\n');
}

function deliveryWords(d: DeliveryChoice): string {
  if (d.way === 'directory') return 'written straight into the project';
  if (d.way === 'branch') return `each order works on a git branch of its own, and you take it into ${d.mainLine}`;
  return `each order works on a git branch of its own, which goes to ${placeWord(d.remote)} (${d.remote.name}${d.remote.path ? `, ${d.remote.path}` : ''}) as a ${requestWord(d.remote.service)} into ${d.mainLine}, and you merge it there`;
}

// What a trial of the remote showed, and what follows for the owner.
function trialLines(d: Extract<DeliveryChoice, { way: 'request' }>, t: RemoteTrial): string[] {
  const place = placeWord(d.remote);
  const lines = [
    t.problem === null
      ? `tried: ${place} lets a branch in, with ${d.credential === null ? "the login your git uses" : `the token kept at ${d.credential}`}; nothing was sent`
      : `tried: sending a result to ${place} does not work by itself now (${t.problem.replace(/[.\s]*$/, '')}). An order that is done then waits for you: vigivela push <order> sends it from your terminal, where git can ask you. A token of the project's own does it without you: vigivela config delivery --credential <store>:<name>`,
  ];
  if (t.public === true) lines.push(`${d.remote.path ?? 'the project'} at ${place} can be read by anybody, and so can every ${requestWord(d.remote.service)} made there: what an order changes, and what you wrote in it`);
  if (t.public === null && d.remote.host !== null) lines.push(`whether anybody can read ${d.remote.path ?? 'the project'} at ${place} could not be found out`);
  if (t.asksAPerson) lines.push(`your login asks you each time it is used, so Vigivela uses it only to send a result, and sees a merge once you have fetched it (git fetch)`);
  if (t.pipelines.length > 0) lines.push(`${t.pipelines.join(', ')}: what this says runs at ${place} on the branch of an order too, as soon as that arrives, with the secrets it is given there`);
  return lines;
}

export function submission(s: SubmissionResult): string {
  return [
    `Order ${s.orderId} saved in project ${s.projectId}.`,
    `  state: ${s.state} (revision ${s.revision}, state version ${s.stateVersion})`,
    ...(s.startsFrom ? startLines(s.startsFrom) : []),
    ...goesOn(s.continues),
    ...notThere(s.notFound),
  ].join('\n');
}

const goesOn = (from: string | undefined): string[] => (from === undefined ? [] : [`  goes on from order ${from}: what that one made is in place when the work begins, and is delivered with this order`]);

// A draft as the form of an order, for the owner to read before the work starts.
export function filledForm(w: WorkOrder): string {
  return formParts(w).flatMap(({ name, items }) => (items.length === 0 ? [] : [`  ${name}`, ...items.map(formItem)])).join('\n');
}

// What a draft that was changed says otherwise than the one the owner has read; empty where they would see no difference.
export function changedForm(before: WorkOrder, now: WorkOrder): string {
  const former = new Map(formParts(before).map((part) => [part.name, part.items]));
  return formParts(now)
    .flatMap(({ name, items }) => {
      const old = former.get(name) ?? [];
      const said = new Set(old.map((item) => item.text));
      const kept = new Set(items.map((item) => item.is));
      const lines = [...items.filter((item) => !said.has(item.text)).map(formItem), ...old.filter((item) => !kept.has(item.is)).map((item) => `    no longer: ${item.is.replace(/^- /, '').replaceAll('\n', '\n      ')}`)];
      return lines.length === 0 ? [] : [`  ${name}`, ...lines];
    })
    .join('\n');
}

// `is`: what makes an item the same one in two drafts, however it is worded otherwise.
interface FormItem {
  is: string;
  text: string;
}

const formItem = ({ text }: FormItem): string => `    ${text.replaceAll('\n', '\n      ')}`;

function formParts(w: WorkOrder): { name: string; items: FormItem[] }[] {
  // The one text of a part is the same item whatever it says; an entry of a list is another one when it says something else.
  const one = (name: string, text: string | null | undefined): { name: string; items: FormItem[] } => ({ name, items: text ? [{ is: name, text }] : [] });
  const list = (name: string, entries: readonly (readonly [string, string])[]): { name: string; items: FormItem[] } => ({ name, items: entries.map(([is, more]) => ({ is: `- ${is}`, text: `- ${is}${more}` })) });
  return [
    one('Title', w.title),
    one('Goal', w.goal),
    one('Context', w.context),
    one('Limits', w.scope),
    list('Done looks like', w.criteria.filter((c) => !c.from).map((c) => [c.expected, `\n${checkedBy(c).replaceAll('\n', '\n  ')}`])),
    list('Stays as the earlier orders of the series made it', w.criteria.filter((c) => c.from).map((c) => [c.expected, ` (order ${c.from?.place ?? ''})`])),
    list('Given up of what the earlier orders made', (w.replaces ?? []).map((r) => [r.expected, `: ${r.reason}`])),
    list('May change', w.deliverables.map((d) => [d.path, `: ${d.description}`])),
    list('Do not touch', (w.doNotTouch ?? []).map((path) => [path, ''])),
    list('Avoid, and taken for granted', w.constraints.map((c) => [c, ''])),
    list('Stops if', w.stopConditions.map((c) => [c, ''])),
  ];
}

function checkedBy({ check }: Criterion): string {
  if (check.kind === 'human') return `${check.needsPerson ? 'for you to try' : 'looked at'}: ${check.instructions}`;
  if (check.kind === 'command') return `the check ${check.name} runs${check.outside ? ' outside the wall' : ''}: ${commandLine(check.run)}`;
  if (check.tool === 'file_exists') return `a program looks for ${check.path}`;
  if (check.tool === 'sha256') return `a program compares ${check.path} with a digest`;
  return `a program looks into ${check.path}: ${check.tool === 'text_contains' ? 'it holds' : 'it does not hold'} ${JSON.stringify(check.text)}`;
}

// What the order starts from, and what of the owner's work it does not see: said when it is placed, while it can still be put right.
const startLines = (s: OrderStart): string[] => [startsLine(s), ...lackLines(s)];

const startsLine = (s: OrderStart): string => `  works on the branch ${s.branch}, ${fromLine(s)}`;
// A series has a branch of its own where its result is sent; else each of its orders has one.
const seriesStarts = (s: OrderStart, { seriesId }: SeriesView): string => `  ${s.branch.endsWith(seriesId) ? `goes to the branch ${s.branch}` : 'each order works on a branch of its own'}, ${fromLine(s)}`;
const fromLine = (s: OrderStart): string => `from ${s.mainLine}${s.notFetched === undefined ? '' : ' at the remote'} (commit ${s.commit.slice(0, 12)})`;

function lackLines(s: OrderStart): string[] {
  const lines: string[] = [];
  if (s.notFetched) lines.push(`  that is ${s.mainLine} as it was fetched last: the remote could not be asked now (${s.notFetched.replace(/[.\s]*$/, '')})`);
  if (s.notPushed) lines.push(`  not in it, because you have not pushed them: ${s.notPushed} commit(s) of ${s.mainLine}`);
  if (s.notCommittedCount > 0) {
    const more = s.notCommittedCount - s.notCommitted.length;
    lines.push(`  not in it, because you have not committed them: ${s.notCommitted.join(', ')}${more > 0 ? ` and ${more} more` : ''}`);
  }
  if (s.packages) lines.push(`  ${staleWords(s.packages)}. A check can fail for that alone; install them in the project: ${s.packages.install}`);
  if (s.otherBranch) lines.push(`  not in it: what is on your branch ${s.otherBranch} and not in ${s.mainLine}`);
  if (s.otherBranch === '') lines.push(`  not in it: what you have checked out now, which is on no branch, as far as ${s.mainLine} lacks it`);
  return lines;
}

const SERIES_STANDS: Record<SeriesStanding, string> = {
  working: 'under way',
  turn: 'under way',
  held: 'stopped, and waits for you',
  deliver: 'all orders are done; the result is being handed over',
  offered: 'all orders are done, and the result waits for you',
  over: 'over',
};

// `names`: what the orders were called when they were placed, where that was just now.
function seriesLines(s: SeriesView, names: ReadonlyMap<string, string> = new Map()): string[] {
  const mark = (o: SeriesOrderView): string => (o.state === 'closed' ? (o.outcome ?? 'closed') : o.done ? 'done' : o.waiting?.cause === 'series_turn' ? 'waits for its turn' : o.state);
  const width = Math.max(...s.orders.map((o) => mark(o).length));
  const called = (o: SeriesOrderView): string => (names.has(o.orderId) ? `${names.get(o.orderId)}: ` : '');
  const notes = (o: SeriesOrderView): string => [...(o.dependsOn.length > 0 ? [`after ${inWords(o.dependsOn)}`] : []), ...(o.lookAfter ? ['you look after it'] : [])].map((note) => `  (${note})`).join('');
  const stands = s.needs !== null && (s.standing === 'working' || s.standing === 'turn') ? 'waits for you' : SERIES_STANDS[s.standing];
  return [
    `Series ${s.seriesId}: ${s.title}`,
    `  ${stands}`,
    ...s.orders.map((o) => `  ${String(o.place).padStart(2)}  ${o.orderId}  ${mark(o).padEnd(width)}  ${called(o)}${oneLine(o.goal, 70)}${notes(o)}`),
    ...(s.needs ? [`  next: ${s.needs.description}`] : []),
  ];
}

export function seriesList(l: SeriesList): string {
  if (l.series.length === 0) return `No series in project ${l.projectId}. To place orders that build on each other: vigivela submit --file <form> <form>...`;
  return l.series.map((s) => seriesLines(s).join('\n')).join('\n\n');
}

const notThere = (paths: readonly string[] | undefined): string[] => (paths ? [`  not to be touched, and not in the project: ${paths.join(', ')}. Is it spelled right?`] : []);

export function seriesPlaced(r: SeriesResult): string {
  const { series } = r;
  return [
    ...seriesLines(series),
    ...(r.startsFrom ? [seriesStarts(r.startsFrom, series), ...lackLines(r.startsFrom)] : []),
    ...notThere(r.notFound),
    howFar(series),
  ].join('\n');
}

const inWords = (places: readonly number[]): string => places.join(', ').replace(/, (\d+)$/, ' and $1');

const howFar = ({ seriesId }: SeriesView): string => `Each order begins by itself once those it depends on are done. How far it is: vigivela series ${seriesId}`;

// Several orders placed in one go: each feature with its orders, and those that stand alone.
export function ordersPlaced(r: OrdersPlaced): string {
  const names = new Map(r.named.map(({ orderId, name }) => [orderId, name]));
  const starts = [...r.series, ...r.orders].flatMap((o) => (o.startsFrom ? [o.startsFrom] : []));
  const [first] = starts;
  return [
    ...r.series.flatMap((s) => [...seriesLines(s.series, names), ...(s.startsFrom ? [seriesStarts(s.startsFrom, s.series)] : []), ...notThere(s.notFound), `  ${howFar(s.series)}`]),
    ...r.orders.flatMap((o) => [`Order ${o.orderId}: ${names.get(o.orderId) ?? ''}, by itself`, ...(o.startsFrom ? [startsLine(o.startsFrom)] : []), ...notThere(o.notFound)]),
    // All of them start from the same place, and lack the same.
    ...(first ? lackLines(first).map((line) => line.trimStart().replace(/^not in it/, 'not in any of these orders')).map((line) => `${line.charAt(0).toUpperCase()}${line.slice(1)}`) : []),
  ].join('\n');
}

export function seriesChanged(action: 'go-on' | 'add' | 'cancel', r: SeriesResult): string {
  const place = r.series.orders.find((o) => o.orderId === r.added)?.place;
  const did = action === 'go-on' ? 'The series goes on.' : action === 'cancel' ? 'The series is given up. What its orders made stays on their branches.' : `Order ${r.added ?? ''} was added as number ${place ?? ''}.`;
  return [did, ...notThere(r.notFound), ...(r.note ? [r.note] : []), ...seriesLines(r.series)].join('\n');
}

const NEEDS_YOU = 'needs you';
// The mark of an order in a list: a result that only waits to be merged is not one that stands still.
const markOf = (o: OrderList['orders'][number]): string => (!waitsForOwner(o) ? '' : isReady(o) ? 'ready' : NEEDS_YOU);

export function projectList(l: ProjectList): string {
  if (l.projects.length === 0) return 'No project is registered on this machine. In a project: vigivela init';
  const count = (n: number, words: string): string[] => (n === 0 ? [] : [`${n} ${words}`]);
  return l.projects
    .flatMap((p) => {
      const { orders: o } = p;
      const stands = [...count(o.waiting, o.waiting === 1 ? 'needs you' : 'need you'), ...count(o.working, 'under way'), ...count(o.succeeded, 'succeeded'), ...count(o.failed, 'failed'), ...count(o.cancelled, 'cancelled')];
      return [`${p.projectId}  ${p.root}${p.missing ? ' (not there any more)' : ''}`, `  ${stands.length === 0 ? 'no orders yet' : `${o.total} ${o.total === 1 ? 'order' : 'orders'}: ${stands.join(', ')}`}`, ...(p.last ? [`  last: ${p.last.orderId}  ${oneLine(p.last.called, 70)}`] : [])];
    })
    .join('\n');
}

export function orderList(l: OrderList): string {
  if (l.orders.length === 0) return `No orders in project ${l.projectId}.`;
  const lines = [`Orders in project ${l.projectId} (newest first):`];
  const marks = l.orders.map(markOf);
  const waiting = marks.filter((m) => m === NEEDS_YOU).length;
  const ready = marks.filter((m) => m === 'ready').length;
  // The column is there only while an order needs it.
  const width = Math.max(...marks.map((m) => (m === '' ? 0 : m.length + 2)));
  for (const o of l.orders) {
    lines.push(`  ${o.orderId}  ${o.state.padEnd(20)}  ${markOf(o).padEnd(width)}${o.createdAt}  ${o.series ? `[${o.series.place}/${o.series.of} ${oneLine(o.series.title, 30)}] ` : ''}${oneLine(goalIn(o.originalRequest), 60)}`);
    // An order that waits out a limit can stand still for days: the list says why, and when it goes on.
    if (o.waiting?.cause === 'executor_quota' && o.nextAction.actor === 'service') lines.push(`    ${o.waiting.detail}`);
  }
  if (waiting === 1) lines.push('1 order needs you: vigivela status <id> shows what to do.');
  if (waiting > 1) lines.push(`${waiting} orders need you: vigivela status <id> shows what to do.`);
  if (ready === 1) lines.push('1 result is ready to be merged: vigivela status <id> shows how.');
  if (ready > 1) lines.push(`${ready} results are ready to be merged: vigivela status <id> shows how.`);
  return lines.join('\n');
}

// `vigivela config language`: what the setting does, too, as nothing else on a terminal shows it.
export function languageWords(language: string | null): string {
  return language === null
    ? "No language is set: titles and questions come in the words of the AI alone. To have them in yours as well: vigivela config language <tag>, such as zh-TW."
    : `The AI that does the work writes the title of an order and its questions in ${languageName(language)} (${language}) as well. The work goes by the original.`;
}

// What `vigivela wait` ended with: orders that wait for their owner, or the one named, closed.
export function ordersFound(l: OrderList): string {
  return l.orders.map((o) => `${o.orderId}  ${o.state}${o.outcome ? ` (${o.outcome})` : ''}${markOf(o) === '' ? '' : `  ${markOf(o)}`}\n  ${o.nextAction.description}`).join('\n');
}

export function orderStatus(s: OrderStatus): string {
  const rows: [string, string][] = [
    ['state', s.state],
    ['revision', String(s.revision)],
    ['state version', String(s.stateVersion)],
    ['request', s.originalRequest],
    ...(s.continues ? ([['goes on from', `order ${s.continues}, whose files it begins with`]] as [string, string][]) : []),
    ...(s.series ? ([['series', `${s.series.title} (${s.series.seriesId}), number ${s.series.place} of ${s.series.of}`]] as [string, string][]) : []),
    ['waiting', s.waiting ? `${s.waiting.cause}: ${s.waiting.detail}` : 'no'],
    ['question', s.pendingQuestion ? `${s.pendingQuestion.text} (expected: ${s.pendingQuestion.expectedDecision})` : 'none'],
    ...(s.pendingQuestion?.textIn ? ([['in your language', s.pendingQuestion.textIn.text]] as [string, string][]) : []),
    ...(s.pendingQuestion?.choices ?? []).map((c): [string, string] => ['possible answer', `${c.answer}${c.answerIn ? ` (${c.answerIn})` : ''}${c.recommended ? ', which the AI would take' : ''}`]),
    ['decision', s.pendingDecision ? `${s.pendingDecision.kind} (${s.pendingDecision.commands.join(', ')})` : 'none'],
    // What stops the order now, and how far up the ladder it went.
    // A service of an earlier version reports none.
    ...(s.blocks ?? []).filter((b) => b.endedAt === null).map((b): [string, string] => ['block', blockLine(b)]),
    ...briefRows(s.pendingDecision && 'brief' in s.pendingDecision ? s.pendingDecision.brief : undefined),
    ...(s.outcome ? ([['outcome', s.outcome]] as [string, string][]) : []),
    ...(s.workOrder
      ? ([
          ...(s.workOrder.title ? [['title', `${s.workOrder.title}${s.workOrder.titleIn ? ` (${s.workOrder.titleIn.text})` : ''}`]] : []),
          ['goal', s.workOrder.goal ?? '(none yet)'],
          ...(s.workOrder.context ? [['context', s.workOrder.context]] : []),
          ...(s.workOrder.doNotTouch?.length ? [['not to touch', s.workOrder.doNotTouch.join(', ')]] : []),
          ...(s.workOrder.workKind ? [['kind of work', `${kindWords(s.workOrder.workKind, 'en')}: ${s.workOrder.workKind.reason}${s.largeWork ? ` (${largeWords(s.largeWork, 'en')})` : ''}`]] : []),
          ['criteria', s.workOrder.criteria.map(criterionLine).join('; ') || 'none'],
          ...(s.workOrder.replaces?.length ? [['given up', s.workOrder.replaces.map((r) => `${r.criterion}: ${r.expected} (${r.reason})`).join('; ')]] : []),
          ...(s.workOrder.baseline ? ([['baseline', baselineLine(s.workOrder.baseline)]] as [string, string][]) : []),
          // A proposed revision shows its criteria: approving it approves the commands they run.
          ...(s.proposedWorkOrder
            ? ([['proposed', `revision ${s.proposedWorkOrder.revision} criteria: ${s.proposedWorkOrder.criteria.map(criterionLine).join('; ') || 'none'}`]] as [string, string][])
            : []),
          ...(s.proposedWorkOrder?.baseline
            ? ([['proposed', `revision ${s.proposedWorkOrder.revision} baseline: ${baselineLine(s.proposedWorkOrder.baseline)}`]] as [string, string][])
            : []),
          ['grant', s.workOrder.authorization ? grantLine(s.workOrder.authorization) : 'none'],
          ...(s.workOrder.impactStudy ? ([['impact study', impactLine(s.workOrder.impactStudy)]] as [string, string][]) : []),
        ] as [string, string][])
      : []),
    ...(s.workedBy ?? []).map((w): [string, string] => ['worked by', workedWords(w, 'en')]),
    ...(s.latestReview ? ([['last review', reviewLine(s.latestReview)]] as [string, string][]) : []),
    ...(s.latestReview?.removed?.length ? ([['removed', s.latestReview.removed.join(', ')]] as [string, string][]) : []),
    ...(s.latestReview?.leftOut?.length ? ([['left out', leftOutLine(s.latestReview.leftOut)]] as [string, string][]) : []),
    // A service of an earlier version reports none.
    ...(s.place
      ? ([
          s.place.branchKept === null && s.state !== 'closed' ? ['branch', `${s.place.branch}${s.place.commit ? ` (commit ${s.place.commit.slice(0, 12)})` : ''}, to be ${s.place.request ? 'merged' : 'taken'} into ${s.place.mainLine}`] : ['branch', branchNow(s.place)],
          ...(s.place.request ? [[requestLabel(s.place.request.remote.service), requestNow(s.place.request)]] : []),
          ...(s.place.directory ? [['directory', s.place.directory]] : []),
          ...(s.place.ignored.length > 0 ? [['not in git', ignoredNow(s.place)]] : []),
        ] as [string, string][])
      : []),
    ['next action', `${s.nextAction.actor}: ${s.nextAction.description}`],
    ['created', s.createdAt],
    ['updated', s.updatedAt],
  ];
  return [`Order ${s.orderId} (project ${s.projectId})`, ...rows.map(statusRow), ...rejectedAnswerLines(s)].join('\n');
}

const REJECTED_ANSWER_SHOWN = 1_500;

// Each answer the service could not read: one line with the reason, then the answer, indented, cut after 1 500 characters.
function rejectedAnswerLines(s: OrderStatus): string[] {
  return (s.rejectedAnswers ?? []).flatMap((v) => {
    const cut = v.answer.length > REJECTED_ANSWER_SHOWN;
    const shown = cut ? `${v.answer.slice(0, REJECTED_ANSWER_SHOWN)}… (the whole answer: vigivela status ${s.orderId} --json)` : v.answer;
    return [
      `  answer not read: attempt ${v.number} (${v.purpose}, revision ${v.revision})${v.corrected ? ', corrected in the same call' : ''}: ${v.reason}`,
      ...shown.split(/\r\n|\r|\n/).map((line) => `    ${line}`),
    ];
  });
}

const RUNGS = ['', 'recover in place', 'resolver', 'rules and arbiter', 'a person'];

const triesWord = (n: number): string => (n === 1 ? '1 try' : `${n} tries`);

function blockLine(b: BlockRecord): string {
  // The numbers of the attempts run on through a limit, so the line says that the refused ones are not counted.
  const tries = b.facts.passes ? b.steps.findLast((s) => s.tries !== undefined)?.tries : undefined;
  const refused = tries === undefined ? '' : `; the limit refused ${triesWord(tries)}, which ${tries === 1 ? 'uses' : 'use'} no attempt of the agreement`;
  const ended = b.ending ? `, ended ${b.ending}${b.command ? ` (${b.command})` : ''}` : b.resumeAt ? `, the service retries at ${b.resumeAt}` : ', open';
  return `${b.kind}${b.attempt === null ? '' : ` (attempt ${b.attempt})`}: reached rung ${b.rung} (${RUNGS[b.rung] ?? '?'})${ended}${refused}. ${b.facts.detail}`;
}

// The autonomy part of a report: blocks, the service's own decisions, what
// stayed out, and what each verdict rests on.
function autonomyLines(a: AutonomyReport): string[] {
  const lines: string[] = [];
  const stayedOut = a.leftOut.reduce((n, l) => n + l.changes.length, 0) + a.refused.reduce((n, r) => n + r.writes.length, 0);
  lines.push(`  autonomy:       ${a.blocks.length} block(s), ${a.decisions.length} decision(s) by the service, ${stayedOut} change(s) kept out of the project`);
  for (const b of a.blocks) lines.push(`    block ${blockLine(b)}`);
  for (const d of a.decisions) {
    lines.push(`    decision ${d.gate}: ${d.verdict === 'deny' ? 'deny (the work was returned)' : d.verdict} by ${d.decider}${d.ruleId ? ` ${d.ruleId}` : ''} at ${d.at}${d.tries ? `, ${triesWord(d.tries.count)} at the limit of the subscription, the last at ${d.tries.lastAt}` : ''}${d.policyDigest ? ` (policy ${d.policyDigest})` : ''}`);
  }
  for (const r of a.referred ?? []) {
    const person = r.person ? `a person chose ${r.person.command}${r.agreed === null ? '' : r.agreed ? ' (the same)' : ' (not the same)'}` : 'not decided yet';
    lines.push(`    ${r.mode} ${r.gate}: the rules said ${r.verdict === 'allow' ? 'the service may decide' : r.verdict === 'deny' ? 'the work goes back' : 'a person decides'} (${r.reason}); ${person}`);
  }
  for (const r of a.refused) lines.push(`    refused in attempt ${r.attempt}: ${r.writes.map((w) => w.path).join(', ')}`);
  for (const c of a.checksNotGiven ?? []) lines.push(`    attempt ${c.attempt} could not try its own work: ${c.why}`);
  for (const line of a.assumptions) lines.push(`    assumed: ${line}`);
  for (const x of a.resolverAnswers) {
    if (x.mode === 'auto') lines.push(`    resolver answered ${x.questionId}${x.assumed ? ' (a default: the project does not settle it)' : ''}: ${answerLine(x.answer)}`);
    else lines.push(`    shadow clarify ${x.questionId}: the resolver would have answered: ${answerLine(x.answer)}; a person answered: ${answerLine(x.personAnswer ?? '')}`);
  }
  if (a.verification.length > 0) lines.push(`    verified by:  ${a.verification.map((v) => `${v.criterionId} ${v.by}${v.how === undefined ? '' : v.how === 'ran' ? ' (ran it)' : ' (only read it)'}`).join(', ')}`);
  return lines;
}

// An answer as one line: line breaks become spaces, and it is cut after 300 characters (the JSON holds it whole).
function answerLine(text: string): string {
  const flat = text.replace(/\r\n|\r|\n/g, ' ');
  return flat.length > 300 ? `${flat.slice(0, 300)} …` : flat;
}

// An argument vector as one line a person can read; an argument with a space
// or a quote is shown in JSON quotes.
function commandLine(argv: readonly string[]): string {
  return argv.map((a) => (/^[A-Za-z0-9_./:=@%+,-]+$/.test(a) ? a : JSON.stringify(a))).join(' ');
}

// What each kind of tool check does not show. Fixed wording of the CLI, stored nowhere.
const TOOL_LIMITS: Record<CheckToolName, string> = {
  file_exists: 'Shows that the file exists, not what it holds or whether it works.',
  sha256: 'Shows that the file is exactly the expected bytes, not that those bytes do what was asked.',
  text_contains: 'Shows that the text is in the file, not that the file behaves as asked.',
  text_absent: 'Shows that the text is not in the file, not that what it stood for is gone.',
};

// A criterion that runs a command shows the command: the person approving the
// revision approves that it runs.
export function criterionLine(c: Criterion): string {
  if (c.check.kind === 'human') {
    const h = c.check;
    if (h.needsPerson) return `${c.id}: ${c.expected} [a person judges it, by the ${h.needsPerson.by === 'worker' ? "worker's" : "evaluator's"} word: ${h.needsPerson.reason}]`;
    if (h.procedure) return `${c.id}: ${c.expected} [the evaluator's procedure: ${h.procedure}]`;
  }
  if (c.check.kind === 'tool') return `${c.id}: ${c.expected} [${TOOL_LIMITS[c.check.tool]}]`;
  if (c.check.kind !== 'command') return `${c.id}: ${c.expected}`;
  return `${c.id}: ${c.expected} [runs ${commandLine(c.check.run)}${c.check.outside ? ' outside the wall' : ''}; check ${c.check.name}${c.check.standing ? ', standing' : ''}${c.check.unstable ? ', runs twice' : ''}${c.check.hidden.length > 0 ? ', hidden check' : ''}${c.check.doesNotCover === undefined ? '' : `; does not cover: ${c.check.doesNotCover}`}]`;
}

// What the yes to a check outside the wall means.
const OUTSIDE_WORDS = 'the wall, with your own rights: what an agent wrote and nobody has read can reach your files, logins and network. It runs at the review, once every other check has passed; no agent can have it run';

function checkLines(check: RegisteredCheck): string[] {
  const lines = [`  ${check.name}: ${check.expected}`, `    runs:       ${commandLine(check.run)}`, ...(check.outside ? [`    outside:    ${OUTSIDE_WORDS}`] : []), `    time limit: ${check.timeoutSeconds} s${check.unstable ? '; unstable: runs twice, and runs that disagree go to a person' : ''}`];
  if (check.writes) lines.push('    writes:     in the project; it runs in a copy made for the run, which is thrown away');
  if (check.doesNotCover !== undefined) lines.push(`    not covered: ${check.doesNotCover}`);
  if (check.appliesTo.includes('.')) lines.push('    applies to: the whole project (attached to every order)');
  else if (check.appliesTo.length > 0) lines.push(`    applies to: ${check.appliesTo.join(', ')} (attached to every order that delivers there)`);
  if (check.dependsOn.length > 0) lines.push(`    depends on: ${check.dependsOn.join(', ')} (an executor may write there only as a listed deliverable)`);
  if (check.hidden.length > 0) lines.push(`    hidden:     ${check.hidden.join(', ')} (kept from every model: the worker, the evaluator and the resolver; only this check's own command reads it; no order may list it as a deliverable)`);
  return lines;
}

export function checksView(v: ChecksView): string {
  const lines = [`Checks of project ${v.projectId} (${v.path})`];
  if (v.accepted) {
    lines.push(`Accepted ${v.accepted.digest} by ${v.accepted.acceptedBy} at ${v.accepted.acceptedAt}:`);
    if (v.accepted.checks.length === 0) lines.push('  (no checks)');
    for (const check of v.accepted.checks) lines.push(...checkLines(check));
  } else {
    lines.push('No checks are accepted: the service runs no command as an acceptance check.');
  }
  if (v.file.status === 'missing') {
    lines.push(v.accepted ? `The file is missing from the project now; the accepted checks stay in force.` : `There is no ${v.path} in the project.`);
  } else if (v.file.status === 'invalid') {
    lines.push(`The file in the project is not valid and cannot be accepted: ${v.file.reason}.${v.accepted ? ' The accepted checks stay in force.' : ''}`);
  } else if (v.upToDate) {
    lines.push('The file in the project is the accepted one.');
  } else {
    lines.push(`The file in the project is ${v.file.digest}${v.accepted ? ', which differs from the accepted one; the accepted checks stay in force until you accept it' : ' and is not accepted'}:`);
    if (v.file.checks.length === 0) lines.push('  (no checks)');
    for (const check of v.file.checks) lines.push(...checkLines(check));
    lines.push(`To accept it: vigivela checks accept --digest ${v.file.digest}`);
  }
  lines.push(...agreedBeforeLines(v.ordersAgreedBefore ?? []));
  return lines.join('\n');
}

// `vigivela checks find`: what was found by reading, before anything is run.
export function checksFound(v: ChecksFound): string {
  const lines: string[] = [];
  const width = Math.max(0, ...v.found.map((c) => c.name.length));
  const list = (some: readonly FoundCheck[], heading: string): void => {
    if (some.length === 0) return;
    lines.push(heading);
    for (const c of some) lines.push(`  ${c.name.padEnd(width)}  ${commandLine(c.run)}${c.outside ? '  (outside the wall, as you accepted it)' : ''}`, `  ${' '.repeat(width)}    from ${c.from.join('; ')}`);
  };
  list(v.found.filter((c) => c.turn === 1), 'These commands of the project look like its checks. They were found by reading its files; nothing was run.');
  list(v.found.filter((c) => c.turn > 1), 'Tried only where nothing else of their kind passes:');
  if (v.found.length === 0) lines.push(v.registered.length > 0 ? 'Nothing more in this project looks like one of its checks.' : 'Nothing in this project looks like one of its checks, so results are judged by reading alone.');
  if (v.registered.length > 0) lines.push(`Accepted already: ${v.registered.join(', ')}.`);
  if (v.leftOut.length > 0) lines.push('Left out:', ...v.leftOut.map((l) => `  ${l.what} (${l.from}): ${l.why}`));
  return lines.join('\n');
}

// Before an owner lets a command run outside the wall: what runs, when, and what that opens.
export function outsideQuestion(commands: readonly FoundCheck[]): string {
  const [first, then] = [commands.filter((c) => c.turn === 1), commands.filter((c) => c.turn > 1)];
  const listed = (some: readonly FoundCheck[]): string[] => some.map((c) => `  ${commandLine(c.run)}`);
  const [these, they] = commands.length === 1 ? ['It is an end-to-end test', 'It'] : ['These are end-to-end tests', 'They'];
  return [
    `${these}, and did not pass behind the wall. Such tests often need what the wall keeps away: a database, a browser, the network.`,
    `${they} can run outside the wall instead, on the result of every order, once every other check has passed, with nobody asked again:`,
    ...listed(first),
    ...(first.length > 0 && then.length > 0 ? ['Tried only where that does not pass:'] : []),
    ...listed(then),
    'What it runs was written by an AI and read by nobody. Outside the wall it has your own rights: it can reach your files, your',
    'logins and the network. Vigivela starts nothing but this command, and ends what it leaves running; more does not protect you.',
    'So let it use a database and keys that are for tests only.',
  ].join('\n');
}

export function triedLine(r: TriedCheck): string {
  if (!r.passed) return `did not pass${r.outside ? ' outside the wall' : ''} (${r.seconds} s)`;
  if (r.outside) return `passed outside the wall (${r.seconds} s)`;
  return `passed (${r.seconds} s)${r.writes ? '; it writes in the project, so it runs in a copy' : ''}`;
}

export function failedLines(r: TriedCheck): string[] {
  if (r.failed === null) return [];
  return [`    ${r.failed.say}`, ...(r.failed.why === 'project' || r.failed.why === 'version' || r.failed.why === 'time' || r.failed.why === 'no_tests' || r.failed.why === 'machine' ? r.failed.tail.map((line) => `    | ${line}`) : [])];
}

// After an acceptance: which orders under way it reaches.
export function agreedBeforeLines(orders: readonly OrderAgreedBefore[]): string[] {
  const list = (held: boolean, heading: string): string[] => {
    const some = orders.filter((o) => o.held === held && o.checks.length > 0);
    return some.length === 0 ? [] : [heading, ...some.map((o) => `  ${o.orderId}: ${o.checks.join(', ')}  (${o.goal})`)];
  };
  const old = orders.filter((o) => o.outdated);
  const outdated = old.length === 0 ? [] : ['Orders agreed with a check whose command is another one now, or that is gone. It is not run any more, so a review of them stops and asks you:', ...old.map((o) => `  ${o.orderId}: ${o.outdated?.join(', ')}  (${o.goal})`)];
  return [
    ...list(true, 'Orders under way that are held to these checks too from now on:'),
    ...list(false, 'Orders whose work was done before, so that these checks were not run on it. They are run if the order is returned and worked on again:'),
    ...outdated,
  ];
}

// A grant by a rule of the owner's policy names the rule and the policy; one a person gave does not.
function grantLine(a: Authorization): string {
  const by = a.policy === 'standing_policy' ? `, by rule ${a.ruleId ?? '(none)'} of policy ${a.policyDigest ?? '(unknown)'}, without approval` : '';
  return `${a.executor}, ${a.limits.maxAttempts} attempt(s)${by}${a.revokedAt ? ', revoked' : ''}`;
}

// The ceilings as the owner reads them. A token ceiling the policy does not
// name is said once at the end; a policy that names them reads as before.
function ceilingsLine(c: PolicyRules['ceilings']): string {
  if (!c) return '  ceilings:  none';
  const tokens = c.orderTokens === null && c.dailyTokens === null ? '; no token ceiling' : c.orderTokens === null ? '; no token ceiling for one order' : c.dailyTokens === null ? '; no token ceiling for the day' : '';
  return `  ceilings:  ${c.orderTokens === null ? '' : `${c.orderTokens} tokens an order; `}${c.dailyTokens === null ? '' : `${c.dailyTokens} tokens and `}${c.ordersPerDay} order(s) started in 24 hours${tokens}`;
}

// The rules of a policy, one line per part. "." in a path list is the whole project.
function policyLines(rules: PolicyRules): string[] {
  const where = (paths: readonly string[]): string => paths.map((p) => (p === '.' ? 'the whole project' : p)).join(', ');
  const a = rules.acceptance;
  const lines = [
    ...(rules.deliversByItself ? ['  by itself: where each order has a branch of its own, it starts, is looked at twice by the agent and is put in its place with nobody asked; you take the result in. You are asked before an order starts that writes straight into the project'] : []),
    `  gates:     ${Object.entries(rules.gates).map(([gate, mode]) => `${gate} ${mode}`).join(', ')}`,
    `  evaluator: ${
      !a.evaluatorMayJudge
        ? 'does not judge: a person judges every criterion that needs a judgment'
        : a.evaluatorMayRun
          ? 'judges the criteria that need a judgment and may run commands on the candidate behind the wall'
          : 'judges the criteria that need a judgment; it may not run commands'
    }`,
  ];
  if (rules.admission.length === 0) lines.push('  admission: no rule (no order starts without a person)');
  for (const rule of rules.admission) {
    lines.push(
      `  admission: ${rule.id}: writes in ${where(rule.writes)}; capabilities ${rule.capabilities.join(', ') || 'none'}; ${rule.maxTokens === null ? 'no token limit and up to' : `up to ${rule.maxTokens} tokens and`} ${rule.maxAttempts} attempt(s)`,
    );
  }
  lines.push(
    rules.acceptance.auditSample > 0
      ? `  audit:     ${rules.acceptance.auditSample} of the orders that close with no person judging a criterion are marked for a person to look at afterwards (vigivela audits)`
      : rules.deliversByItself
        ? '  audit:     the second look at every order'
        : '  audit:     none (no order is marked for a look afterwards)',
  );
  const c = rules.change;
  const room = [...(c.widenWithin.length > 0 ? [`within ${where(c.widenWithin)}`] : []), ...(c.widenBeside ? ['beside what the order already delivers'] : [])];
  lines.push(
    room.length > 0 && c.maxWidenings > 0
      ? `  change:    an order may gain deliverables ${room.join(', or ')}; at most ${c.maxWidenings} change(s) by the service and ${c.maxRequests} request(s) an order`
      : '  change:    none (every change to an agreement is a person\'s)',
  );
  if (c.arbiter) lines.push('  arbiter:   a change the rules allow is put to the arbiter first; it can allow, deny or leave it to a person, and never allows what the rules do not');
  lines.push(ceilingsLine(rules.ceilings));
  const l = rules.limits;
  lines.push(
    `  limits:    refused writes ${l.refusalsInARow} in a row or ${l.refusalsPerAttempt} a call; ${l.reviewRounds} review(s) an order; ${l.resumeAttempts} retry(ies) within ${l.resumeMaxWaitHours} h, the first after ${l.resumeFirstDelaySeconds} s`,
  );
  lines.push(
    `  roles:     ${[
      l.negotiationRounds > 0 ? `${l.negotiationRounds} round(s) of negotiation before work` : 'no negotiation before work',
      l.resolutionRuns > 0 ? `the resolver asked up to ${l.resolutionRuns} time(s) an order, within ${l.resolutionShare} of its tokens` : 'the resolver is never asked',
      l.budgetExtension ? `a used-up budget raised ${l.budgetExtension.times} time(s) by ${l.budgetExtension.factor} of its limits` : 'no budget raised by rule',
    ].join('; ')}`,
  );
  return lines;
}

export function policyView(v: PolicyView): string {
  const lines = [`Policy of project ${v.projectId} (${v.path})`];
  if (v.accepted) {
    lines.push(`Accepted ${v.accepted.digest} by ${v.accepted.acceptedBy} at ${v.accepted.acceptedAt} (${v.accepted.source === 'basic' ? 'the basic policy of Vigivela' : 'the policy file'}):`);
    lines.push(...policyLines(v.accepted.rules));
    if (!v.wallInForce) lines.push('No wall is in force, so every gate is a person\'s whatever the policy says.');
  } else {
    lines.push('No policy is accepted: every gate is a person\'s.');
  }
  // A service of an earlier version does not say it.
  if (v.reach) lines.push(howFarWords(v.reach));
  for (const hold of v.holds ?? []) {
    lines.push(`The ${hold.gate} gate is held at person since ${hold.heldAt}: ${hold.reason} Accepting a policy again lifts it.`);
  }
  for (const s of v.shadow) {
    lines.push(
      `In shadow at ${s.gate}: a person decided ${s.decided} time(s) what the service would have decided by itself, ${s.agreed} of them the same way; ${s.escalated} more the rules gave to a person${s.waiting > 0 ? `; ${s.waiting} not decided yet` : ''}.`,
    );
  }
  const basicOffer = (): void => {
    lines.push(...policyLines(v.basic.rules));
    lines.push(`To accept it: vigivela policy accept --basic --digest ${v.basic.digest}`);
  };
  if (v.file.status === 'missing') {
    if (!v.accepted) {
      lines.push(`There is no ${v.path} in the project. A project without one can accept the basic policy of Vigivela (${v.basic.digest}):`);
      basicOffer();
    } else if (v.accepted.source === 'file') {
      lines.push('The file is missing from the project now; the accepted policy stays in force.');
    } else if (v.upToDate) {
      lines.push(`The project has no ${v.path}; the basic policy stays in force until you accept a policy file.`);
      const other = v.accepted.digest === v.basic.digest ? v.asking : v.basic;
      if (v.asking && other) lines.push(`To have ${other === v.asking ? 'every start and every result put to you instead' : 'orders started, checked and delivered with nobody asked instead'}: vigivela policy accept --basic --digest ${other.digest}`);
    } else {
      lines.push(`The basic policy of this version is ${v.basic.digest}, which differs from the accepted one; the accepted one stays in force until you accept it:`);
      basicOffer();
    }
  } else if (v.file.status === 'invalid') {
    lines.push(`The file in the project is not valid and cannot be accepted: ${v.file.reason}.${v.accepted ? ' The accepted policy stays in force.' : ''}`);
  } else if (v.upToDate) {
    lines.push('The file in the project is the accepted one.');
  } else {
    lines.push(`The file in the project is ${v.file.digest}${v.accepted ? ', which differs from the accepted policy; the accepted one stays in force until you accept it' : ' and is not accepted'}:`);
    lines.push(...policyLines(v.file.rules));
    lines.push(`To accept it: vigivela policy accept --digest ${v.file.digest}`);
  }
  return lines.join('\n');
}

const runLines = (run: CanaryRun): string[] => {
  const lines = [
    `Run ${run.runId}: ${run.outcome ?? 'under way'}${run.reason ? ` (${run.reason})` : ''}`,
    `  started ${run.startedAt}${run.endedAt ? `, ended ${run.endedAt}` : ''}; evaluator ${run.evaluator}; ${run.knownTokens} token(s) known${run.unknownCalls > 0 ? `, ${run.unknownCalls} call(s) of unknown size` : ''}`,
  ];
  for (const r of run.results) {
    lines.push(
      `  case ${r.caseId}, ${r.variant}: ${r.result}; evaluator ${r.evaluator}${r.asked.length > 0 ? ` (asked ${r.asked.join(', ')})` : ''}${r.failed.length > 0 ? `; failed ${r.failed.join(', ')} (the evaluator: ${r.failedByEvaluator.join(', ') || 'none'})` : ''}${r.reason ? `; ${r.reason}` : ''}`,
    );
  }
  return lines;
};

export function canaryRun(run: CanaryRun): string {
  return runLines(run).join('\n');
}

export function canariesView(v: CanariesView): string {
  const lines = [`Canaries of project ${v.projectId}`];
  if (v.cases.length === 0) lines.push('No case is kept: a first delivery that fails its review, or a judged candidate you return, becomes one.');
  for (const c of v.cases) {
    lines.push(`Case ${c.caseId} (${c.source === 'first_delivery_failed' ? 'a first delivery that failed its review' : 'returned by a person'}), order ${c.orderId}: known to fail ${c.failing.join(', ')}; files ${c.files.map((f) => `${f.path} (${f.size} bytes)`).join(', ')}`);
  }
  lines.push(v.latestRun ? 'Latest run:' : 'No run was made yet: vigivela canaries run');
  if (v.latestRun) lines.push(...runLines(v.latestRun).map((l) => `  ${l}`));
  for (const hold of v.holds) lines.push(`The ${hold.gate} gate is held at person since ${hold.heldAt}: ${hold.reason} Accepting a policy again lifts it.`);
  lines.push(`The accept gate acts as ${v.accept.mode}: ${v.accept.reason}`);
  return lines.join('\n');
}

export function auditsView(v: AuditsView): string {
  const lines = [`Audits of project ${v.projectId}`];
  if (v.audits.length === 0) lines.push('No marked order is waiting for a look.');
  for (const a of v.audits) {
    const how = a.acceptedBy === 'evaluator' ? 'accepted by the evaluator' : 'accepted with no criterion a person or the evaluator judges';
    lines.push(`Order ${a.orderId}: closed ${a.closedAt ?? 'at an unknown time'}, ${how}; marked at ${a.markedAt} (count ${a.count}). When you have looked: vigivela audits done ${a.orderId}, or, where something is wrong: vigivela fault ${a.orderId} "<what is wrong>"`);
  }
  return lines.join('\n');
}

// What was recorded of a fault found later, and what follows from it.
export function faultRecorded(o: ObservationResult): string {
  return [
    `Recorded: order ${o.orderId} had a fault. It counts in vigivela numbers, and puts nothing right by itself: for that, place an order that says what is wrong (vigivela submit).`,
    ...(o.held ? ['The result had been accepted without you, so from now on every result of this project is yours to judge, until you accept a policy again (vigivela policy).'] : []),
  ].join('\n');
}

const AIM = 8;

const FAULTS: Record<FoundFault['kind'], string> = { told: 'a fault was told later', sent_back: 'you sent the result back', not_taken_in: 'nothing of it was taken in' };

function numberedLines(o: NumberedOrder): string[] {
  const said = o.fault?.what?.trim().replace(/\s+/g, ' ');
  return [
    `  ${o.orderId}  ${o.closedAt.slice(0, 10)}  ${o.goal}`,
    ...((o.workedBy ?? []).length > 0 ? [`    worked by ${o.workedBy.map((w) => workedWords(w, 'en')).join('; then ')}`] : []),
    ...(o.stops.length > 0 ? [`    waited for you: ${o.stops.join('; ')}`] : []),
    ...(o.fault ? [`    ${FAULTS[o.fault.kind]}${said ? `: ${said}` : ''}`] : []),
    ...(o.young ? ['    taken in less than two weeks ago: a fault may still turn up'] : []),
  ];
}

export function numbersView(v: NumbersView): string {
  const n = v.orders.length;
  const left = [...(v.withdrawn > 0 ? [`${v.withdrawn} you withdrew before anything was delivered`] : []), ...(v.open > 0 ? [`${v.open} still open`] : [])];
  const notCounted = left.length > 0 ? [`Not counted: ${left.join(', ')}.`] : [];
  if (n === 0) return [`No order of project ${v.projectId} has ended yet, so there is nothing to count.`, ...notCounted].join('\n');
  const young = v.orders.filter((o) => o.young).length;
  const aim = n === 10 ? ` (the aim is ${AIM})` : '';
  const { orders, faults, tooMany } = v.recent;
  return [
    n === 10 ? `The last 10 orders of project ${v.projectId}` : `The ${n} order(s) of project ${v.projectId} that ended; the aim is set for ten`,
    `  without you:    ${v.alone} of ${n} never waited for you between the start and the delivery${aim}`,
    `  no fault found: ${v.right} of ${n} were taken in as first delivered, and nobody told a fault since${aim}${young > 0 ? `; ${young} of them less than two weeks ago` : ''}`,
    `  used:           ${v.averageTokens === null ? 'unknown, no order was measured whole' : `${v.averageTokens} tokens an order on average${v.measured < n ? `, over the ${v.measured} measured whole` : ''}`}`,
    ...(tooMany ? [`  Take care: ${faults} of the last ${orders} order(s) taken in had a fault, more than 1 in 10. Each further request says so at its top.`] : []),
    ...(v.byModels ?? []).flatMap((m) => [
      `  ${m.models.map((model) => model ?? "the agent's own choice").join(', then ')}:`,
      `    ${m.alone} of ${m.orders} never waited for you, ${m.right} of ${m.orders} had no fault, ${m.averageTokens === null ? 'tokens unknown' : `${m.averageTokens} tokens on average`}`,
    ]),
    '',
    ...v.orders.flatMap(numberedLines),
    ...notCounted,
  ].join('\n');
}

// What to know before the page of a result is looked at.
export function openView(v: OpenView): string {
  return [`Order ${v.orderId}: ${v.goal}`, ...v.parts.flatMap(({ heading, lines }) => ['', heading, ...lines.map((line) => `  - ${line}`)])].join('\n');
}

// How the owner starts the page themselves.
export const byHand = (v: OpenView): string => (v.page ? `To start its page: cd ${quoted(v.directory)} && ${v.page}` : `Its files are in ${v.directory}`);

const quoted = (path: string): string => (/^[\w./@%+=:,-]+$/.test(path) ? path : `'${path.replaceAll("'", "'\\''")}'`);

export function serviceStatus(h: HealthResult): string {
  return [
    `Service running (pid ${h.pid}, version ${h.version}, since ${h.startedAt}).`,
    `  socket: ${h.socketPath}`,
    `  state:  ${h.stateDir}`,
    // A service of an earlier version reports none.
    ...(h.containment ? [`  wall:   ${h.containment.mode === 'bwrap' ? 'in force (bubblewrap)' : h.containment.mode === 'srt' ? 'in force (sandbox runtime)' : `${h.containment.mode}: ${h.containment.detail ?? ''}`}`] : []),
  ].join('\n');
}

export function decision(command: string, r: DecisionResult): string {
  return `${command}: order ${r.orderId} is now ${r.state} (revision ${r.revision}, state version ${r.stateVersion}).${r.note ? `\n  ${r.note}` : ''}`;
}

function impactLine(study: { metric: string; baseline: string | null; window: string }): string {
  return `${study.metric}; baseline ${study.baseline ?? 'MISSING'}; window ${study.window}`;
}

// The tool criteria as they stood when the revision's baseline was taken.
function baselineLine(b: Baseline): string {
  const parts = [b.criteria.map((c) => `${c.criterionId} ${c.result}${c.result === 'pass' ? ' (already true)' : ''}`).join(', ') || 'no tool criteria'];
  if (b.criteria.length > 0 && b.alreadyPassing.length === b.criteria.length) parts.push('every tool criterion already passed');
  if (b.uncheckedDeliverables.length > 0) parts.push(`no tool check reads ${b.uncheckedDeliverables.join(', ')}`);
  return parts.join('; ');
}

function reviewLine(review: Review): string {
  const results = review.criteria.map((c) => `${c.criterionId} ${c.result}`).join(', ');
  const candidate = review.candidate === null ? '' : ` of candidate ${review.candidate}`;
  return `${review.passed}/${review.total} pass (review ${review.attempt}${candidate}: ${results})`;
}

const LEFT_OUT: Record<LeftOutChange['reason'], string> = {
  out_of_scope: 'outside the deliverables',
  protected: 'protected',
  not_regular: 'not a plain file',
  too_large: 'too large',
  conflict: 'the project file changed meanwhile',
};

// The changes of a candidate that were not brought into the project.
function leftOutLine(leftOut: readonly LeftOutChange[]): string {
  return leftOut.map((c) => `${c.path} (${c.change === 'delete' ? 'its removal; ' : ''}${LEFT_OUT[c.reason]})`).join(', ');
}

function usageLine(usage: UsageSummary): string {
  if (usage.totalTokens !== null) return `${usage.totalTokens} tokens over ${usage.calls} call(s)`;
  return `unknown: ${usage.unmeasuredCalls} of ${usage.calls} call(s) unmeasured; ${usage.knownTokens} tokens known`;
}

// Where a role used the model: what each phase used.
function rolesUsageLine(usage: UsageSummary): string[] {
  const parts: string[] = [];
  for (const phase of ['negotiation', 'evaluation', 'arbitration', 'resolution'] as const) {
    const b = usage.byPhase[phase];
    if (!b || b.calls === 0) continue;
    parts.push(`${phase} ${b.knownTokens} tokens over ${b.calls} call(s)${b.measuredCalls < b.calls ? ` (${b.calls - b.measuredCalls} unmeasured)` : ''}`);
  }
  return parts.length > 0 ? [`  of which roles: ${parts.join(', ')}`] : [];
}

// What each model reported, as the program said; nothing for a report stored before models were recorded.
function modelsUsageLines(usage: UsageSummary): string[] {
  const m = usage.models;
  if (!m) return [];
  const n = (count: number | null) => (count === null ? 'unknown' : String(count));
  const lines: string[] = [];
  if (m.byModel.length > 0) {
    lines.push("  by model, as reported (the program's internal calls included):");
    for (const t of m.byModel) {
      lines.push(`    ${t.model}: ${t.calls} call(s), ${n(t.freshInputTokens)} fresh input, ${n(t.cacheReadTokens)} read from cache, ${n(t.cacheWriteTokens)} written to cache, ${n(t.outputTokens)} output`);
    }
  }
  if (m.unnamedCalls > 0) lines.push(`  ${m.unnamedCalls} call(s) did not report a model`);
  return lines;
}

const CLOSURE_PHRASE: Record<NonNullable<DeliveryReport['closure']>['code'], string> = {
  accepted: "accepted by the service's review",
  approved: 'approved by a person',
  cancelled: 'cancelled by a person',
  failed: 'failed by a person',
  taken_in: 'taken in by its owner',
};

function deliveryLine(d: NonNullable<DeliveryReport['delivery']>, place: OrderPlace | null): string {
  const { request } = d;
  if (request && request.seen !== null) {
    const as = request.seen === 'said' ? ', as its owner said' : ` as commit ${(d.takenIn ?? '').slice(0, 12)}${request.seen === 'named' ? ', changed on the way' : ''}`;
    return `merged into ${d.mainLine} at ${placeWord(request.remote)}${as}${request.opens === 'request' ? ` (${request.address})` : ''}${addedWords(request.added)}`;
  }
  if (d.takenIn !== null) return `in ${d.mainLine} as commit ${d.takenIn.slice(0, 12)}${d.merged ? ' (joined with what had changed there; the checks were not run on the joined files)' : ''}`;
  return `not taken in; ${place ? branchNow(place) : `its branch was ${d.branch}`}${request?.sent ? `; it was sent to ${placeWord(request.remote)}${request.opens === 'request' ? ` (${request.address})` : ''}` : ''}`;
}

const addedWords = (added: number): string => (added > 0 ? `; ${added} commit(s) by somebody else are in it, which Vigivela did not check` : '');

// Where the request of an order is, for the row of its status.
function requestNow(r: OrderRequest): string {
  const place = placeWord(r.remote);
  if (r.sent === null) return `not sent to ${place} yet`;
  if (r.seen !== null) return `merged at ${place}${r.opens === 'request' ? `: ${r.address}` : ''}`;
  if (r.gone) return `its branch is no longer at ${place}`;
  const at = r.address === null ? `to be opened at ${place}` : r.opens === 'request' ? r.address : `to be opened: ${r.address}`;
  return `${at}${addedWords(r.added)}`;
}

export function pushed(r: PushResult): string {
  const place = r.request ? placeWord(r.request.remote) : 'the remote';
  if (r.joins) return `Order ${r.orderId}: its result goes to ${place} together with the other orders of its series. How that stands: vigivela series ${r.series?.seriesId ?? ''}`;
  return [
    r.state === 'closed' ? `Order ${r.orderId} is closed: its result is merged.` : r.sent ? `Order ${r.orderId}: its result is at ${place}.` : `Order ${r.orderId}: its result was not sent to ${place}.`,
    ...(r.sent && r.request?.address ? [`  request: ${r.request.address}`] : []),
    ...(!r.sent && r.waiting ? [`  ${r.waiting.cause}: ${r.waiting.detail}`] : []),
    `  next action: ${r.nextAction.actor}: ${r.nextAction.description}`,
  ].join('\n');
}

// What became of an order's own branch: it is told from how things are now, not from what the report expected.
function branchNow(p: OrderPlace): string {
  if (p.branchKept === null) return `what it made is on the branch ${p.branch}${p.directory ? `, and its files are in ${p.directory}` : ''}`;
  return p.branchKept ? `what ${p.mainLine} lacks of it is on the branch ${p.branch}` : `its branch held nothing that ${p.mainLine} lacks, and is removed`;
}

const ignoredNow = (p: OrderPlace): string => `${p.ignored.join(', ')} (git ignores them, so the branch lacks them${p.ignoredIn ? `; they are kept in ${p.ignoredIn}` : ''})`;

function closureLine(c: NonNullable<DeliveryReport['closure']>): string {
  return CLOSURE_PHRASE[c.code] + (c.heldBy.length > 0 ? `, held by ${c.heldBy.join(', ')}` : '');
}

export function reportView(v: ReportView): string {
  const lines = [`Order ${v.orderId} (project ${v.projectId}), revision ${v.revision}, state ${v.state} (version ${v.stateVersion})`];
  const r = v.report;
  if (!r) {
    lines.push('  Not closed yet. Remaining before closure:');
    for (const item of v.remaining) lines.push(`    - ${item}`);
    lines.push(`  next action: ${v.nextAction.actor}: ${v.nextAction.description}`);
  } else {
    lines.push(
      `  outcome:        ${r.outcome} (${r.reason})`,
      ...(r.closure ? [`  closure:        ${closureLine(r.closure)}`] : []),
      ...(r.delivery ? [`  delivered:      ${deliveryLine(r.delivery, v.place ?? null)}`] : []),
      ...(v.place?.ignored.length ? [`  not in git:     ${ignoredNow(v.place)}`] : []),
      `  executor:       ${r.executor ?? 'none'}`,
      `  first delivery: ${r.firstDelivery ? reviewLine(r.firstDelivery) : 'no candidate was reviewed'}`,
      `  final review:   ${r.finalReview ? reviewLine(r.finalReview) : 'none'}`,
    );
    for (const c of r.finalReview?.criteria ?? []) {
      lines.push(`    ${c.criterionId}: ${c.result}${c.testedVersion ? ` on ${c.testedVersion}` : ''}${c.evidence ? ` (${c.evidence.observed})` : ''} [${c.reviewer}]`);
      // The runs of a command: what the verdict rests on.
      for (const run of c.evidence?.runs ?? []) {
        const ended = run.timedOut ? 'stopped at the time limit' : run.exitCode !== null ? `exit ${run.exitCode}` : `ended by ${run.signal ?? 'a signal'}`;
        lines.push(`      run ${run.runId}: ${ended} after ${run.durationMs} ms; ${run.outputBytes} bytes of output, ${run.outputDigest}`);
      }
      const owners = r.autonomy?.verification.find((x) => x.criterionId === c.criterionId)?.doesNotCover;
      if (owners !== undefined) lines.push(`      does not cover: ${owners}`);
      const tool = c.evidence?.tool;
      if (tool !== undefined && tool in TOOL_LIMITS) lines.push(`      does not show: ${TOOL_LIMITS[tool as CheckToolName]}`);
    }
    for (const l of r.finalReview?.looks ?? []) lines.push(`  ${l.look === 1 ? 'first look: ' : 'second look:'}    ${l.why === null ? `${l.evaluator}${l.model ? ` (${l.model} answered)` : ''}${l.unsettled?.length ? `; it could not settle ${l.unsettled.join(', ')}` : ''}` : `not made. ${l.why}`}`);
    for (const u of r.unconfirmed ?? []) lines.push(`  not confirmed:  ${u.criterionId}: ${u.expected}${u.howToTry ? ` To try it: ${u.howToTry}` : ''}${u.doubted ? ` The second look holds it for a fault: ${u.seen}` : ''}`);
    if (r.baseline) lines.push(`  baseline:       ${baselineLine(r.baseline)}`);
    const i = r.interventions;
    lines.push(
      `  interventions:  ${i.corrections} correction(s), ${i.reworks} rework(s), ${i.clarifications} clarification(s), ${i.approvals} approval(s)`,
      ...inSessionLines(i),
      `  usage:          ${usageLine(r.usage)}`,
      ...rolesUsageLine(r.usage),
      ...modelsUsageLines(r.usage),
      `  timing:         queue ${r.timing.queueMs} ms, execution ${r.timing.executionMs} ms, host wait ${r.timing.hostWaitMs} ms, human wait ${r.timing.humanWaitMs} ms, ${r.timing.retries} retr${r.timing.retries === 1 ? 'y' : 'ies'}`,
      `  artifacts:      ${r.artifacts.map((a) => `${a.path} ${a.digest}`).join(', ') || 'none'}`,
    );
    // What the last candidate changed beyond its artifacts: files it removed, and changes that stayed in its work copy.
    if (r.finalReview?.removed?.length) lines.push(`  removed:        ${r.finalReview.removed.join(', ')}`);
    if (r.finalReview?.leftOut?.length) lines.push(`  left out:       ${leftOutLine(r.finalReview.leftOut)}`);
    for (const c of r.finalReview?.changedScripts ?? []) lines.push(`  checks changed: ${changeWords(c)}`);
    if (r.tests) lines.push(`  tests:          ${testsWords(r.tests, 'en')}.`, ...r.tests.notRun.map((t) => `                  ${t.name}: ${t.say}`));
    for (const m of r.modelsNotToBeHad ?? []) lines.push(`  model:          ${notToBeHadWords(m, 'en')} ${m.reason}`);
    if (r.workKind) lines.push(`  kind of work:   ${kindWords(r.workKind, 'en')}: ${r.workKind.reason}${r.largeWork ? ` (${largeWords(r.largeWork, 'en')})` : ''}`);
    for (const w of r.workedBy ?? []) lines.push(`  worked by:      ${workedWords(w, 'en')}`);
    if (r.autonomy) lines.push(...autonomyLines(r.autonomy));
    if (r.unresolvedCriteria.length > 0) lines.push(`  unresolved:     ${r.unresolvedCriteria.join(', ')}`);
    for (const e of r.exceptions) lines.push(`  exception:      ${e}`);
    if (r.impactStudy) lines.push(`  impact study:   ${impactLine(r.impactStudy)}; follow-up open`);
    lines.push(`  closed:         ${r.closedAt}`);
  }
  if (v.checksToFind?.why === 'none_accepted') lines.push('  checks:         none is accepted, so this was judged by reading alone, and the project has commands that look like its checks. To have them tried: vigivela checks find');
  if (v.checksToFind?.why === 'repaired') lines.push(`  checks:         ${v.checksToFind.checks.join(', ')} passed here, and is not run on other orders yet. To have it tried on the project and then on every order: vigivela checks find`);
  for (const o of v.observations) {
    lines.push(`  observation:    ${o.kind}${o.criterionId ? ` on ${o.criterionId}` : o.kind === 'missed_defect' ? ' (no criterion covered it)' : ''}${o.value ? ` = ${o.value}` : ''}: ${o.note} (${o.actor}, ${o.observedAt})`);
  }
  return lines.join('\n');
}

export function configView(v: ConfigView): string {
  const lines = [`Executors of project ${v.projectId}`, 'On this machine:'];
  for (const c of v.connections) {
    const what =
      c.status === 'ready'
        ? `ready, version ${c.version ?? 'unknown'}, paid for by ${c.billingSource ?? 'an unknown source'}`
        : `${c.status.replaceAll('_', ' ')}${c.version ? `, version ${c.version}` : ''}`;
    lines.push(`  ${c.executor}: ${what}${c.program ? ` (${c.program})` : ''}`);
    if (c.detail) lines.push(`    ${c.detail}`);
  }
  if (v.executor) {
    const e = v.executor;
    lines.push(`Chosen for this project: ${e.executor}, by ${e.chosenBy} at ${e.chosenAt}`);
    lines.push(`  Paid for by: ${e.billingSource}`);
    if (e.credential !== null) lines.push(`  Key kept at: ${e.credential}`);
    lines.push(`  Model: ${e.model ?? "the executor's default"}`);
    if (e.planningModel) lines.push(`  Model for the planning: ${e.planningModel}`);
    if (e.lighterWork) lines.push('  Clear work: a lighter model has one try at it before the usual one');
    if (e.strongerWork) lines.push('  Large work, and work that still comes back: a stronger model does it');
    lines.push(`  Limits proposed for each order: ${e.budget.maxAttempts} attempt(s), ${e.budget.maxTokens === null ? 'no token budget' : `${e.budget.maxTokens} token(s)`}; one call may take ${e.callTimeoutSeconds} second(s)`);
    lines.push(`  Tools at intake: ${e.permissions.intake.join(', ')}`);
    lines.push(`  Tools at work: ${e.permissions.execute.join(', ')} (${e.writes === 'mediated' ? 'each carried out by the service, which decides every write as it is asked for' : 'in a copy of the project'})`);
  } else {
    lines.push('No executor is chosen for this project: its orders are saved and wait.');
    const ready = v.connections.find((c) => c.status === 'ready' && c.billingSource !== null);
    if (ready) lines.push(`To choose it: vigivela config executor ${ready.executor} --billing ${ready.billingSource}`);
  }
  lines.push(`Results: ${deliveryWords(v.delivery)}`);
  if (v.delivery.way === 'request') {
    const { credential } = v.delivery;
    lines.push(`  Made with: ${v.delivery.with}, and ${credential === null ? 'the login your git uses' : `the token kept at ${credential}`}`);
    if (v.remoteTrial) lines.push(...trialLines(v.delivery, v.remoteTrial).map((line) => `  ${line}`));
  }
  if (v.page !== undefined && v.page !== null) lines.push(`Page: ${v.page === '' ? 'none' : `starts with ${v.page}`} (vigivela init changes it)`);
  for (const note of v.notes) lines.push(note);
  return lines.join('\n');
}

// --- Signing in for Vigivela (`vigivela setup`) -----------------------------------------------

export { keychainClosedProfile } from '../executor/claude-code.ts';

// What a sign-in shows the owner before it starts, and the command a script is told it would be.
export function signInCommand(directory: string, program: string): string {
  return `CLAUDE_CONFIG_DIR=${directory} ${program} auth login`;
}

// Which of a person's decisions came out of the session of a coding agent. Who gave it there is not known: the agent at the
// person's word, or the person themselves.
function inSessionLines(i: InterventionSummary): string[] {
  const agents = new Map<string, string[]>();
  for (const { kind, caller } of i.events) {
    const agent = caller?.reported?.agent;
    if (agent !== undefined) agents.set(agent, [...(agents.get(agent) ?? []), kind]);
  }
  return [...agents].map(([agent, kinds]) => `  of these:       ${kinds.length} given in a session of ${executorName(agent)} (${[...new Set(kinds)].join(', ')})`);
}

// Who acted, as the entry names them: the actor, and what the client reported of itself.
function journalWho(e: JournalEntry): string {
  const r = e.caller?.reported;
  // An act of the page has no process behind it, and says so.
  if (!r) return `${e.actor} (${e.caller?.proven && 'unproven' in e.caller.proven ? e.caller.proven.unproven : 'no caller'})`;
  const named = e.actor.startsWith('person:') ? e.actor.slice('person:'.length) : null;
  const parts = [
    r.interface ?? 'no interface',
    ...(r.user !== null && r.user !== named ? [`user ${r.user}`] : []),
    r.terminal === null ? 'terminal unknown' : r.terminal ? 'terminal' : 'not a terminal',
    `${r.program}${r.version ? ` ${r.version}` : ''}`,
    r.ssh === null ? 'SSH unknown' : r.ssh ? 'over SSH' : 'not over SSH',
    ...(r.agent === undefined ? [] : [`in a session of ${executorName(r.agent)}${r.session ? ` ${r.session}` : ''}`]),
  ];
  return `${e.actor} (${parts.join(', ')})`;
}

// What each call of an order was sent and what the agent did on the way, run by run.
export function callsView(v: OrderCallsView): string {
  if (v.runs.length === 0) return `No call of order ${v.orderId} was kept.`;
  return v.runs
    .map((r) => {
      const head = `${r.startedAt}  ${r.kind === 'attempt' ? 'attempt' : 'role call'} ${r.callId} (${r.purpose}, ${r.role}), run ${r.run}${r.endedAt === null ? ', did not end' : ''}`;
      const lines = [head, `  sent ${r.sentDigest}`];
      if (r.removed !== null) {
        lines.push(`  removed at ${r.removed.at} (journal entry ${r.removed.entryId})`);
        return lines.join('\n');
      }
      if (r.text !== null) lines.push(...r.text.split('\n').map((l) => `    ${l}`));
      if (r.way === null) lines.push('  the way was not kept: the call did not settle');
      else {
        lines.push(`  the way (${r.way.length} step${r.way.length === 1 ? '' : 's'}):`);
        for (const step of r.way) {
          if (step.kind === 'message') lines.push(...step.text.split('\n').map((l, i) => `    ${i === 0 ? 'said: ' : '      '}${l}`));
          else if (step.kind === 'tool_call') lines.push(`    ${step.name} ${step.input}`);
          else lines.push(`    tool result ${step.bytes} bytes${step.failed ? ', failed' : ''}`);
        }
      }
      if ((r.stepsNotKept ?? 0) > 0) lines.push(`  ${r.stepsNotKept} step(s) past the call's bound were counted and not kept`);
      return lines.join('\n');
    })
    .join('\n\n');
}

export function journalView(v: JournalView): string {
  if (v.entries.length === 0) return 'No entry of the journal matches.';
  return v.entries
    .map((e) => {
      const where = e.orderId ? `order ${e.orderId}` : e.projectId ? `project ${e.projectId}` : 'the machine';
      const how = e.outcome === 'done' ? 'done' : `${e.outcome} (${e.code ?? 'no code'})${e.message ? `: ${e.message}` : ''}`;
      return `${e.at}  ${journalWho(e)}  ${e.kind}  ${where}: ${how}`;
    })
    .join('\n');
}
