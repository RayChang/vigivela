// The text of a request: what the owner reads at the hosting service before they
// merge. It is drawn from the report of the order (engine/report.ts), of which it
// is the draft, and holds what it does, what could not be confirmed and how to
// try it, what was only read, what was confirmed and by what, how to have a look,
// and the order's ID. A point stands in one of these groups, with what its check does not show.
// No path of the machine, no usage and no account is in it.
import type { ChangedScript, Criterion, DeliveryReport, FaultShare, TextIn, VerifiedBy, WorkOrder } from '../core/contracts.ts';
import { testsWords } from '../core/words.ts';
import { EARLIER_PREFIX, earlierId, notSeenSince, passedIn } from './earlier.ts';
import { halfSettled } from './judging.ts';

export interface RequestText {
  title: string;
  parts: TextPart[];
  // The line that names the order, in the form its commits have it.
  trailer: string;
}

export interface TextPart {
  about: 'note' | 'does' | 'unconfirmed' | 'read' | 'person' | 'ran' | 'look';
  heading: string;
  lines: string[];
}

const WORDS = {
  en: {
    stop: '.',
    note: 'Please note',
    oneLook: 'Only one AI looked at this result; the second look could not be made.',
    unsettled: (points: string[]): string => `One AI that looked at this result could not settle: ${points.join('; ')}`,
    scripts: (changed: string[]): string => `This changes what the project's own checks run: ${changed.join('; ')}`,
    script: ({ path, name, before, after }: ChangedScript): string => (name === null ? `\`${path}\`` : `\`${path}\`, ${name}: ${before === null ? 'new' : `\`${before}\``} → ${after === null ? 'gone' : `\`${after}\``}`),
    faults: ({ faults, orders }: FaultShare): string => (orders === 1 ? 'The last result taken in here had a fault.' : `Of the last ${orders} results taken in here, ${faults} had a fault: more than 1 in 10.`),
    try: (how: string): string => `To try it: ${how}`,
    doubt: (seen: string): string => `The second AI that looked holds it for a fault, the first does not: ${seen}`,
    does: 'What this does',
    undone: (expected: string, reason: string): string => `No longer so, on purpose: ${expected} (${reason})`,
    unconfirmed: 'Not confirmed',
    since: 'it held when its order was done. Later orders may have changed it, and it was not looked at again.',
    read: 'Only read, nothing was run',
    person: 'Judged by a person',
    ran: 'Confirmed by running it',
    look: 'How to have a look',
    all: 'Nothing that was agreed on is left open. The checks show no more than what they look at, and nobody has opened the result in a browser or on a device.',
    limit: (expected: string, limit: string): string => `${expected}: ${limit}`,
    // What a check shows and does not, after the words for who made it.
    limits: {
      file_exists: 'only that the file is there, not what it holds',
      sha256: 'only that the file is exactly as expected, not what it does',
      text_contains: 'only that the text is in the file, not that it works',
      text_absent: 'only that the text is not in the file, not what became of what it stood for',
    } as Record<string, string>,
    notCovered: (what: string): string => `it does not cover ${what}`,
    settled: (expected: string, by: string, limit: string): string => `${expected} (${by}${limit === '' ? '' : `: ${limit}`})`,
    by: { tool: 'checked by the program', command: "checked by the project's own check", evaluator: 'judged by a second AI', person: 'judged by a person', none: 'not checked' } satisfies Record<VerifiedBy, string>,
    lookAt: (branch: string, orderId: string): string => `On the machine it was made on, \`vigivela open ${orderId}\` starts it. Elsewhere, get the branch \`${branch}\` and start the project as you always do.`,
  },
  zh: {
    stop: '。',
    note: '請注意',
    oneLook: '這份成果只有一個 AI 看過；第二次檢查沒有做成。',
    unsettled: (points: string[]): string => `有一個看過這份成果的 AI 無法判斷：${points.join('；')}`,
    scripts: (changed: string[]): string => `這次改動了專案自己的檢查所執行的內容：${changed.join('；')}`,
    script: ({ path, name, before, after }: ChangedScript): string => (name === null ? `\`${path}\`` : `\`${path}\` 的 ${name}：${before === null ? '新增' : `\`${before}\``} → ${after === null ? '已移除' : `\`${after}\``}`),
    faults: ({ faults, orders }: FaultShare): string => `這個專案最近收下的 ${orders} 份成果裡，有 ${faults} 份被發現有錯，超過十分之一。`,
    try: (how: string): string => `怎麼試：${how}`,
    doubt: (seen: string): string => `第二個看的 AI 認為這裡有問題，第一個認為沒有：${seen}`,
    does: '這次做了什麼',
    undone: (expected: string, reason: string): string => `刻意不再如此：${expected}（${reason}）`,
    unconfirmed: '還沒確認的',
    since: '做那張訂單時確認過，之後的訂單可能改到它，沒有再檢查一次。',
    read: '只讀過程式、沒有實際跑過的',
    person: '由人判斷的',
    ran: '實際跑過、確認沒問題的',
    look: '怎麼看成果',
    all: '說好的每一點都看過，沒有留下沒確認的。不過檢查只看得到它檢查的那一點，也還沒有人在瀏覽器或裝置上打開成果看過。',
    limit: (expected: string, limit: string): string => `${expected}：${limit}`,
    limits: {
      file_exists: '只檢查了檔案在不在，沒有檢查內容',
      sha256: '只檢查了檔案內容和預期完全一樣，沒有檢查它的作用',
      text_contains: '只檢查了檔案裡有這段文字，沒有檢查實際能不能用',
      text_absent: '只檢查了檔案裡已經沒有這段文字，沒有檢查它原本的作用後來怎樣了',
    } as Record<string, string>,
    notCovered: (what: string): string => `沒有涵蓋：${what}`,
    settled: (expected: string, by: string, limit: string): string => `${expected}（${by}${limit === '' ? '' : `；${limit}`}）`,
    by: { tool: '由程式檢查', command: '由專案自己的檢查確認', evaluator: '由另一個 AI 判斷', person: '由人判斷', none: '沒有檢查' } satisfies Record<VerifiedBy, string>,
    lookAt: (branch: string, orderId: string): string => `在產生這份成果的電腦上，用 \`vigivela open ${orderId}\` 就能打開。在別的電腦上，請取得分支 \`${branch}\`，照平常的方式啟動專案。`,
  },
};

// Chinese where the order is: Han characters, and no kana or hangul beside them.
export const languageOf = (text: string): 'en' | 'zh' => (/\p{Script=Han}/u.test(text) && !/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text) ? 'zh' : 'en');

const oneLine = (text: string): string => text.trim().replace(/\s+/g, ' ');

// Words that came from a model or the owner must not call a person or close an issue at the service: "@name", "#12" and the like are only shown.
const quiet = (text: string): string => oneLine(text).replace(/@(?=[\w-])/g, '@\u200b').replace(/([#!&%])(?=\d)/g, '$1\u200b');

export function titleOf(goal: string): string {
  const line = oneLine(goal.replace(/\p{Cc}/gu, ' ')).replace(/[.。]$/, '').trim();
  return line.length > 72 ? `${line.slice(0, 71).trimEnd()}…` : line;
}

// What an order is called wherever a line has to do: by its title, else by its goal, else by what was asked for.
export const nameOf = (workOrder: Pick<WorkOrder, 'title' | 'goal'> | undefined, asked: string): string => titleOf(workOrder?.title ?? workOrder?.goal ?? asked);

// The title of a draft as the agreement keeps it. One that says nothing is none.
export function titled(said: string | undefined): { title?: string } {
  const title = titleOf(said ?? '');
  return title === '' ? {} : { title };
}

// The same title in the owner's language, which is there to be read and names nothing.
export function titledIn(said: TextIn | undefined): { titleIn?: TextIn } {
  const text = titleOf(said?.text ?? '');
  return said === undefined || text === '' ? {} : { titleIn: { language: said.language, text } };
}

// What an order gave up of the earlier ones of its series.
const undoneLines = (workOrder: WorkOrder, words: (typeof WORDS)['en' | 'zh']): string[] => (workOrder.replaces ?? []).map((r) => words.undone(quiet(r.expected).replace(/[.。]$/, ''), quiet(r.reason).replace(/[.。]$/, '')));

// What an order was checked for again of the earlier ones is said with those, and here only where it could not be confirmed.
// `recent`: how the last orders of the project went. `undone`: the points of this order that a later one gave up, or says itself.
export function requestText(report: DeliveryReport, workOrder: WorkOrder, originalRequest: string, recent: FaultShare | null = null, undone: ReadonlySet<string> = new Set()): RequestText {
  const language = languageOf(`${workOrder.goal ?? ''} ${originalRequest}`);
  const words = WORDS[language];
  const goal = workOrder.goal ?? originalRequest;
  const again = (c: Criterion): boolean => c.from !== undefined && report.finalReview?.criteria.find((r) => r.criterionId === c.id)?.result === 'pass';
  const criteria = workOrder.criteria.filter((c) => !undone.has(c.id) && !again(c)).map((criterion) => {
    const checked = report.autonomy?.verification.find((v) => v.criterionId === criterion.id);
    const reviewed = report.finalReview?.criteria.find((c) => c.criterionId === criterion.id);
    const notCovered = criterion.check.kind === 'command' ? criterion.check.doesNotCover : undefined;
    const limit = criterion.check.kind === 'tool' ? (words.limits[criterion.check.tool] ?? '') : notCovered === undefined ? '' : words.notCovered(quiet(notCovered).replace(/[.。]$/, ''));
    const by = checked?.by ?? 'none';
    // The program's own checks look into a file and run nothing. What a report from before the evaluator was asked how it
    // knew leaves out is taken as read.
    const group = by === 'person' ? ('person' as const) : by === 'command' || checked?.how === 'ran' ? ('ran' as const) : ('read' as const);
    const point = report.unconfirmed?.find((u) => u.criterionId === criterion.id);
    const how = [point?.howToTry ? words.try(quiet(point.howToTry)) : '', point?.doubted && point.seen ? words.doubt(quiet(point.seen)) : ''].filter((line) => line !== '');
    return { how: how.map((line) => (/[.。!?！？]$/.test(line) ? line : line + words.stop)).join(words.stop === '.' ? ' ' : ''), expected: quiet(criterion.expected).replace(/[.。]$/, ''), result: reviewed?.result ?? null, by: words.by[by], limit, group };
  });
  const open = criteria.filter((c) => c.result !== 'pass').map((c) => (c.how === '' ? c.expected : words.limit(c.expected, c.how)));
  const settled = (group: 'read' | 'person' | 'ran'): TextPart => ({ about: group, heading: words[group], lines: criteria.filter((c) => c.result === 'pass' && c.group === group).map((c) => words.settled(c.expected, c.by, c.limit)) });
  const once = halfSettled(report.finalReview).flatMap((h) => h.points);
  const half = workOrder.criteria.filter((c) => once.includes(c.id)).map((c) => quiet(c.expected).replace(/[.。]$/, ''));
  const assumed = (report.autonomy?.assumptions ?? []).map(quiet);
  const code = (text: string | null): string | null => text && text.replace(/`/g, "'");
  const scripts = (report.finalReview?.changedScripts ?? []).map((c) => quiet(words.script({ ...c, before: code(c.before), after: code(c.after) })));
  return {
    title: quiet(nameOf(workOrder, originalRequest)),
    parts: [
      { about: 'note' as const, heading: words.note, lines: [...(report.tests ? [quiet(testsWords(report.tests, language)) + (report.tests.notRun.length > 0 ? '' : words.stop)] : []), ...(recent?.tooMany ? [words.faults(recent)] : []), ...(report.finalReview?.looks?.some((l) => l.why !== null) ? [words.oneLook] : []), ...(half.length > 0 ? [words.unsettled(half)] : []), ...(scripts.length > 0 ? [words.scripts(scripts)] : [])] },
      { about: 'does' as const, heading: words.does, lines: [quiet(goal), ...workOrder.deliverables.map((d) => `\`${d.path}\`${d.description && d.description !== d.path ? `: ${quiet(d.description)}` : ''}`), ...undoneLines(workOrder, words)] },
      { about: 'unconfirmed' as const, heading: words.unconfirmed, lines: open.length + assumed.length > 0 ? [...open, ...assumed] : [words.all] },
      settled('read'),
      settled('person'),
      settled('ran'),
      { about: 'look' as const, heading: words.look, lines: report.delivery ? [words.lookAt(report.delivery.branch, report.orderId)] : [] },
    ].filter((part) => part.lines.length > 0),
    trailer: `Vigivela-Order: ${report.orderId}`,
  };
}

// The text of the request of a series, whose last order is the last of `results`: what each did, and what is confirmed over all.
export function seriesText(title: string, branch: string, results: readonly { report: DeliveryReport; workOrder: WorkOrder; originalRequest: string; place: number }[], recent: FaultShare | null = null): RequestText {
  const last = results.at(-1);
  if (!last) throw new Error('A series without a result has no request.');
  const words = WORDS[languageOf(`${title} ${last.workOrder.goal ?? ''} ${last.originalRequest}`)];
  // What an order made, and a later one gave up or could not confirm again. One that was cancelled is not among the results.
  const undone = new Set(results.flatMap((r) => [
    ...(r.workOrder.replaces ?? []).map((g) => g.criterion),
    ...(r.report.finalReview?.criteria ?? []).filter((c) => c.result !== 'pass' && c.criterionId.startsWith(EARLIER_PREFIX)).map((c) => c.criterionId),
  ]));
  const stale = notSeenSince(results.map((r) => ({ orderId: r.report.orderId, place: r.place, workOrder: r.workOrder, passed: passedIn(r.report.finalReview?.criteria ?? []) })));
  const named = (r: { workOrder: WorkOrder; place: number }, among: ReadonlySet<string>): Criterion[] => r.workOrder.criteria.filter((c) => among.has(earlierId(r.place, c.id)));
  const each = results.map((r) => requestText(r.report, r.workOrder, r.originalRequest, null, new Set([...named(r, undone), ...named(r, stale)].map((c) => c.id))));
  const all = (about: TextPart['about']): string[] => [...new Set(each.flatMap((text) => text.parts.filter((p) => p.about === about).flatMap((p) => p.lines)))];
  // Said of one result, and true of all only where nothing else is open.
  const open = [
    ...all('unconfirmed').filter((line) => line !== WORDS.en.all && line !== WORDS.zh.all),
    ...results.flatMap((r) => named(r, stale).filter((c) => !undone.has(earlierId(r.place, c.id))).map((c) => words.limit(quiet(c.expected).replace(/[.。]$/, ''), words.since))),
  ];
  return {
    title: quiet(titleOf(title)),
    parts: [
      { about: 'note' as const, heading: words.note, lines: [...(recent?.tooMany ? [words.faults(recent)] : []), ...all('note')] },
      { about: 'does' as const, heading: words.does, lines: results.flatMap((r) => [quiet(r.workOrder.goal ?? r.originalRequest), ...undoneLines(r.workOrder, words)]) },
      { about: 'unconfirmed' as const, heading: words.unconfirmed, lines: open.length > 0 ? open : [words.all] },
      ...(['read', 'person', 'ran'] as const).map((about) => ({ about, heading: words[about], lines: all(about) })),
      { about: 'look' as const, heading: words.look, lines: [words.lookAt(branch, last.report.orderId)] },
    ].filter((part) => part.lines.length > 0),
    trailer: `Vigivela-Order: ${last.report.orderId}`,
  };
}

const markdownLine = (text: string): string => text.replace(/([<>])/g, '\\$1');

const markdownPart = ({ heading, lines }: TextPart): string => `## ${heading}\n\n${lines.length === 1 ? markdownLine(lines[0] ?? '') : lines.map((line) => `- ${markdownLine(line)}`).join('\n')}`;

export const asMarkdown = (text: RequestText): string => [...text.parts.map(markdownPart), text.trailer].join('\n\n');

// The same in one line, for a server that takes the text as the value of a push option: that can hold no line break.
export function asHtmlLine(text: RequestText): string {
  const escaped = (line: string): string => line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/`([^`]*)`/g, '<code>$1</code>');
  const part = ({ heading, lines }: TextPart): string => `<h2>${escaped(heading)}</h2>${lines.length === 1 ? `<p>${escaped(lines[0] ?? '')}</p>` : `<ul>${lines.map((line) => `<li>${escaped(line)}</li>`).join('')}</ul>`}`;
  return `${text.parts.map(part).join('')}<p>${escaped(text.trailer)}</p>`;
}

// GitHub's page for a new request, with everything filled in: the owner presses the button. A long text is cut, since the
// address itself has a limit there; the order's ID stays.
const MAX_ADDRESS = 7_000;

export function githubForm(web: string, path: string, mainLine: string, branch: string, text: RequestText): string {
  const ref = (name: string): string => name.split('/').map(encodeURIComponent).join('/');
  // A terminal ends an address at a bracket or a quote when it makes a link of it.
  const value = (words: string): string => encodeURIComponent(words).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const address = (body: string): string => `${web}/${ref(path)}/compare/${ref(mainLine)}...${ref(branch)}?quick_pull=1&title=${value(text.title)}&body=${value(body)}`;
  const whole = asMarkdown(text);
  if (address(whole).length <= MAX_ADDRESS) return address(whole);
  const end = `…\n\n${text.trailer}`;
  let kept = [...text.parts.map(markdownPart).join('\n\n')];
  while (kept.length > 0 && address(kept.join('') + end).length > MAX_ADDRESS) kept = kept.slice(0, Math.floor(kept.length * 0.9));
  return address(kept.join('') + end);
}

// What GitLab is asked for with the push.
export const gitlabOptions = (mainLine: string, text: RequestText): string[] => [
  'merge_request.create',
  `merge_request.target=${mainLine}`,
  `merge_request.title=${text.title}`,
  `merge_request.description=${asHtmlLine(text)}`,
];

// Whether an address is that of a request, or of the page that makes one.
export const opensRequest = (address: string): boolean => /\/(?:merge_requests|pulls?|pull-requests)\/\d+/.test(address);
