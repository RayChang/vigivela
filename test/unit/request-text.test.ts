// The text of a request, and the three forms it goes out in: Markdown, one line of HTML for a push option, and the
// address of GitHub's page for a new request.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import type { DeliveryReport, WorkOrder } from '../../src/core/contracts.ts';
import { asHtmlLine, asMarkdown, githubForm, gitlabOptions, opensRequest, requestText, seriesText, titled } from '../../src/engine/request-text.ts';

const order = (goal: string, more: Partial<WorkOrder> = {}): WorkOrder =>
  ({
    goal,
    deliverables: [{ path: 'src/menu.tsx', description: 'The menu closes; see @someone and #12' }],
    criteria: [
      { id: 'A', expected: 'The menu closes.', check: { kind: 'tool', tool: 'text_contains', path: 'src/menu.tsx', text: 'close' } },
      { id: 'B', expected: 'It looks right on a phone', check: { kind: 'judged', procedure: 'look' } },
      { id: 'C', expected: 'The tests pass', check: { kind: 'command', name: 'tests', run: ['x'], doesNotCover: 'the menu on a phone' } },
    ],
    ...more,
  }) as unknown as WorkOrder;

const report = {
  orderId: 'ord_1',
  delivery: { branch: 'vigivela/ord_1' },
  finalReview: { criteria: [{ criterionId: 'A', result: 'pass' }, { criterionId: 'B', result: 'pass' }, { criterionId: 'C', result: 'pass' }] },
  autonomy: { verification: [{ criterionId: 'A', by: 'tool' }, { criterionId: 'B', by: 'evaluator' }, { criterionId: 'C', by: 'command' }], assumptions: [] },
} as unknown as DeliveryReport;

test('the text says what it does, what was not confirmed before what was, and names the order; it calls nobody', () => {
  const text = requestText(report, order('Let the menu close on a phone.'), 'x');
  assert.equal(text.title, 'Let the menu close on a phone');
  assert.equal(
    asMarkdown(text),
    [
      '## What this does\n\n- Let the menu close on a phone.\n- `src/menu.tsx`: The menu closes; see @\u200bsomeone and #\u200b12',
      '## Not confirmed\n\nNothing that was agreed on is left open. The checks show no more than what they look at, and nobody has opened the result in a browser or on a device.',
      '## Only read, nothing was run\n\n- The menu closes (checked by the program: only that the text is in the file, not that it works)\n- It looks right on a phone (judged by a second AI)',
      "## Confirmed by running it\n\nThe tests pass (checked by the project's own check: it does not cover the menu on a phone)",
      '## How to have a look\n\nOn the machine it was made on, `vigivela open ord_1` starts it. Elsewhere, get the branch `vigivela/ord_1` and start the project as you always do.',
      'Vigivela-Order: ord_1',
    ].join('\n\n'),
  );
});

test('a result on which the tests of the project did not run says so first, with the reason, in the language of the order', () => {
  const with_ = (tests: DeliveryReport['tests']): DeliveryReport => ({ ...report, tests }) as DeliveryReport;
  const note = (r: DeliveryReport, goal: string): string[] => requestText(r, order(goal), 'x').parts.filter((p) => p.about === 'note').flatMap((p) => p.lines);
  const failed = [{ name: 'test', why: 'program' as const, say: 'x' }, { name: 'test-db', why: 'no_tests' as const, say: 'x' }];
  assert.deepEqual(note(report, 'Let it close.'), []);
  assert.deepEqual(note(with_({ ran: [], notRun: [] }), 'Let it close.'), ["None of the project's own tests and checks was run on this result."]);
  assert.deepEqual(note(with_({ ran: [], notRun: failed }), 'Let it close.'), [
    "None of the project's own tests and checks was run on this result. When they were last tried: test (a program it needs was not found); test-db (it ended without a fault and ran no test)",
  ]);
  assert.deepEqual(note(with_({ ran: ['lint'], notRun: failed.slice(0, 1) }), 'Let it close.'), ["Not run on this result, of the project's own tests: test (a program it needs was not found)"]);
  assert.deepEqual(note(with_({ ran: [], notRun: failed.slice(0, 1) }), '讓選單可以關閉。'), ['這份成果沒有跑過專案自己的任何測試或檢查。上次試跑時：test（找不到它需要的程式）']);
  // Beside the orders of a feature it is said once.
  const series = seriesText('Menu', 'main', [1, 2].map((place) => ({ report: with_({ ran: [], notRun: [] }), workOrder: order(`Step ${place}.`), originalRequest: 'x', place })));
  assert.equal(series.parts.filter((p) => p.about === 'note').flatMap((p) => p.lines).length, 1);
});

test('a request is called by the title of its draft, and says the whole goal in its text', () => {
  const goal = 'In the web app a form that is left open keeps what was typed when a member changes to another page and comes back to it later.';
  const text = requestText(report, order(goal, { title: 'Keep what was typed when a form is left' }), 'x');
  assert.equal(text.title, 'Keep what was typed when a form is left');
  assert.equal(text.parts[0]?.lines[0], goal);
  // Without one it is the goal, which is cut.
  assert.equal(requestText(report, order(goal), 'x').title, `${goal.slice(0, 71)}…`);
  assert.deepEqual([titled(undefined), titled(' \n'), titled(' 。 '), titled(' Keep\n\u001b it. ')], [{}, {}, {}, { title: 'Keep it' }]);
});

test('an order in Chinese gets its headings in Traditional Chinese; a failed point stands first among the open ones', () => {
  const failed = { ...report, finalReview: { criteria: [{ criterionId: 'A', result: 'pass' }, { criterionId: 'B', result: 'fail' }, { criterionId: 'C', result: 'pass' }] } } as unknown as DeliveryReport;
  const text = requestText(failed, order('讓選單在手機上可以關閉。'), 'x');
  assert.deepEqual(text.parts.map((p) => p.heading), ['這次做了什麼', '還沒確認的', '只讀過程式、沒有實際跑過的', '實際跑過、確認沒問題的', '怎麼看成果']);
  assert.deepEqual(text.parts[2]?.lines, ['The menu closes（由程式檢查；只檢查了檔案裡有這段文字，沒有檢查實際能不能用）']);
  assert.deepEqual(text.parts[3]?.lines, ['The tests pass（由專案自己的檢查確認；沒有涵蓋：the menu on a phone）']);
  assert.equal(text.parts[1]?.lines[0], 'It looks right on a phone');
  assert.equal(text.title, '讓選單在手機上可以關閉');
  assert.equal(requestText(report, order('メニューを閉じる'), 'x').parts[0]?.heading, 'What this does');
});

test('a point that was run, one that was only read and one a person judged stand apart, each in one group', () => {
  const groups = (by: string, how?: string, goal = '讓選單可以關閉'): string[] => {
    const verification = [{ criterionId: 'A', by: 'tool' }, { criterionId: 'B', by, ...(how ? { how } : {}) }, { criterionId: 'C', by: 'command' }];
    const { parts } = requestText({ ...report, autonomy: { verification, assumptions: [] } } as unknown as DeliveryReport, order(goal), 'x');
    return parts.filter((p) => p.lines.some((line) => line.startsWith('It looks right'))).map((p) => p.heading);
  };
  assert.deepEqual(groups('evaluator', 'ran'), ['實際跑過、確認沒問題的']);
  assert.deepEqual(groups('evaluator', 'read'), ['只讀過程式、沒有實際跑過的']);
  assert.deepEqual(groups('evaluator'), ['只讀過程式、沒有實際跑過的'], 'a report from before it was asked: the careful words');
  assert.deepEqual(groups('person'), ['由人判斷的']);
  assert.deepEqual(groups('person', undefined, 'Let it close'), ['Judged by a person']);
});

test('what nothing confirmed comes with how to try it and what the second look saw, and a result only one looked at says so at the top', () => {
  const open = {
    ...report,
    finalReview: { criteria: [{ criterionId: 'A', result: 'pass' }, { criterionId: 'B', result: 'pending' }, { criterionId: 'C', result: 'pass' }], looks: [{ look: 1, evaluator: 'evaluator:a:m', model: null, why: null }, { look: 2, evaluator: null, model: null, why: 'It broke off.' }] },
    unconfirmed: [{ criterionId: 'B', expected: 'It looks right on a phone', howToTry: 'Open the menu on a phone', seen: 'The last line is cut; see @someone.', doubted: true }],
  } as unknown as DeliveryReport;
  const text = asMarkdown(requestText(open, order('Let the menu close.'), 'x'));
  assert.match(text, /^## Please note\n\nOnly one AI looked at this result; the second look could not be made\.\n\n## What this does/);
  assert.match(text, /## Not confirmed\n\nIt looks right on a phone: To try it: Open the menu on a phone\. The second AI that looked holds it for a fault, the first does not: The last line is cut; see @\u200bsomeone\.\n/);
  assert.match(asMarkdown(requestText(open, order('讓選單可以關閉'), 'x')), /^## 請注意\n\n這份成果只有一個 AI 看過[\s\S]*\nIt looks right on a phone：怎麼試：Open the menu on a phone。第二個看的 AI 認為這裡有問題，第一個認為沒有：/);

  const half = { ...report, finalReview: { ...report.finalReview, looks: [{ look: 1, evaluator: 'evaluator:a:m', model: null, why: null }, { look: 2, evaluator: 'evaluator:a:n', model: null, why: null, unsettled: ['B'] }] } } as unknown as DeliveryReport;
  assert.match(asMarkdown(requestText(half, order('Let the menu close.'), 'x')), /^## Please note\n\nOne AI that looked at this result could not settle: It looks right on a phone\n\n## What this does/);
  assert.match(asMarkdown(requestText(half, order('讓選單可以關閉'), 'x')), /^## 請注意\n\n有一個看過這份成果的 AI 無法判斷：It looks right on a phone\n\n/);
});

test("what an order changed of what the project's checks run stands at the top, old text and new", () => {
  const changedScripts = [{ path: 'package.json', name: 'test', before: 'bun test', after: 'echo `date`' }, { path: 'package.json', name: 'lint', before: 'eslint .', after: null }, { path: 'Makefile', name: null, before: null, after: null }];
  const first = (goal: string) => requestText({ ...report, finalReview: { ...report.finalReview, changedScripts } } as unknown as DeliveryReport, order(goal), 'x').parts[0];
  assert.deepEqual(first('Let it close'), { about: 'note', heading: 'Please note', lines: ["This changes what the project's own checks run: `package.json`, test: `bun test` → `echo 'date'`; `package.json`, lint: `eslint .` → gone; `Makefile`"] });
  assert.deepEqual(first('讓選單可以關閉')?.lines, ["這次改動了專案自己的檢查所執行的內容：`package.json` 的 test：`bun test` → `echo 'date'`；`package.json` 的 lint：`eslint .` → 已移除；`Makefile`"]);
});

test('where more than 1 in 10 of the last results had a fault, each request says so first', () => {
  const text = (goal: string, tooMany: boolean): string => asMarkdown(requestText(report, order(goal), 'x', { orders: 12, faults: 2, tooMany }));
  assert.match(text('Let the menu close.', true), /^## Please note\n\nOf the last 12 results taken in here, 2 had a fault: more than 1 in 10\.\n\n## What this does/);
  assert.match(text('讓選單可以關閉', true), /^## 請注意\n\n這個專案最近收下的 12 份成果裡，有 2 份被發現有錯，超過十分之一。\n\n/);
  assert.match(text('Let the menu close.', false), /^## What this does/);
});

test('the request of a series says what each order did, each point once, and what a later order undid on purpose', () => {
  const tool = (id: string, expected: string, more = {}): object => ({ id, expected, check: { kind: 'human', instructions: 'Look.' }, ...more });
  const result = (place: number, goal: string, criteria: object[], more = {}, open: string[] = []) => ({
    place,
    originalRequest: 'x',
    workOrder: { goal, deliverables: [], criteria, ...more } as unknown as WorkOrder,
    report: { ...report, orderId: `ord_${place}`, finalReview: { criteria: (criteria as { id: string }[]).map((c) => ({ criterionId: c.id, result: open.includes(c.id) ? 'pending' : 'pass' })) }, autonomy: { verification: (criteria as { id: string }[]).map((c) => ({ criterionId: c.id, by: 'evaluator', how: 'ran' })), assumptions: [] } } as unknown as DeliveryReport,
  });
  const from = { from: { orderId: 'ord_1', place: 1, criterionId: 'B' } };
  const first = result(1, 'Keep a store.', [tool('A', 'Offline is not built.'), tool('B', 'The store is there.'), tool('C', 'It is quick.')]);
  const second = result(2, 'Open offline.', [tool('A', 'It opens offline.'), tool('earlier:1:B', 'The store is there.', from), tool('earlier:1:C', 'It is quick.', from)], { replaces: [{ criterion: 'earlier:1:A', expected: 'Offline is not built.', reason: 'It is built now.' }] }, ['earlier:1:C']);
  const text = seriesText('Work offline', 'vigivela/ser_1', [first, second]);
  assert.equal(text.title, 'Work offline');
  assert.equal(text.trailer, 'Vigivela-Order: ord_2');
  const lines = (about: string): string[] => text.parts.find((p) => p.about === about)?.lines ?? [];
  assert.deepEqual(lines('does'), ['Keep a store.', 'Open offline.', 'No longer so, on purpose: Offline is not built (It is built now)']);
  assert.deepEqual(lines('unconfirmed'), ['It is quick']);
  assert.deepEqual(lines('ran'), ['The store is there (judged by a second AI)', 'It opens offline (judged by a second AI)']);
  assert.match(lines('look').join(), /vigivela open ord_2.*vigivela\/ser_1/);

  // The second changed the same files, and nobody looked at the first's point again.
  const files = { deliverables: [{ path: 'src', description: 'src' }] };
  const unseen = seriesText('Work offline', 'vigivela/ser_1', [result(1, 'Keep a store.', [tool('A', 'It is quick.')], files), result(2, 'Open offline.', [tool('A', 'It opens offline.')], files)]);
  assert.deepEqual(unseen.parts.filter((p) => p.about === 'unconfirmed' || p.about === 'ran').map((p) => p.lines), [
    ['It is quick: it held when its order was done. Later orders may have changed it, and it was not looked at again.'],
    ['It opens offline (judged by a second AI)'],
  ]);
});

test('for a push option it is one line of HTML; nothing in it is read as markup', () => {
  const text = requestText(report, order('Close <b>it</b> & go\non'), 'x');
  const options = gitlabOptions('main', text);
  assert.deepEqual(options.slice(0, 3), ['merge_request.create', 'merge_request.target=main', 'merge_request.title=Close <b>it</b> & go on']);
  assert.equal(options.some((o) => o.includes('\n')), false);
  assert.match(asHtmlLine(text), /^<h2>What this does<\/h2><ul><li>Close &lt;b&gt;it&lt;\/b&gt; &amp; go on<\/li><li><code>src\/menu\.tsx<\/code>: /);
  assert.match(asMarkdown(text), /Close \\<b\\>it\\<\/b\\> & go on/);
});

test("GitHub's page is opened with everything filled in; a text too long for an address is cut, and names the order still", () => {
  const short = new URL(githubForm('https://github.com', 'owner/my app', 'release/1', 'vigivela/ord_1', requestText(report, order('Close it'), 'x')));
  assert.equal(short.pathname, '/owner/my%20app/compare/release/1...vigivela/ord_1');
  assert.deepEqual([short.searchParams.get('quick_pull'), short.searchParams.get('title')], ['1', 'Close it']);
  assert.match(short.searchParams.get('body') ?? '', /^## What this does[\s\S]*\n\nVigivela-Order: ord_1$/);
  // A terminal ends an address at a bracket or a quote when it makes a link of it.
  assert.doesNotMatch(githubForm('https://github.com', 'o/a', 'main', 'b', requestText(report, order("Close (it)! It's *done*"), 'x')).split('?')[1] ?? '', /[()'!*]/);
  const long = githubForm('https://github.com', 'owner/app', 'main', 'vigivela/ord_1', requestText(report, order(`讓選單可以關閉${'，然後再試一次😀'.repeat(300)}`), 'x'));
  assert.ok(long.length <= 7_000);
  assert.match(new URL(long).searchParams.get('body') ?? '', /…\n\nVigivela-Order: ord_1$/);
  assert.deepEqual(['https://gitlab.com/o/a/-/merge_requests/7', 'https://gitlab.com/o/a/-/merge_requests/new?x=1', 'https://github.com/o/a/pull/3', 'https://github.com/o/a/pull/new/b'].map(opensRequest), [true, false, true, false]);
});
