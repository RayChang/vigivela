// What an owner can do about an order that waits: from what the service lets them decide, without a rule of its own.
import type { DecisionCommand, OrderStatus } from '../../core/contracts.ts';
import type { OrderPage, OrderRowView } from '../../core/page-views.ts';
import type { PageAct } from '../../core/protocol.ts';
import type { Language } from '../words.ts';

export interface Move {
  method: PageAct;
  params: Record<string, unknown>;
  label: Record<Language, string>;
  // What is written with it: an answer, or the reason, which goes along to the AI or into the record.
  says: 'answer' | 'reason' | null;
  // main: the way on. side: another way on. quiet: gives something up.
  weight: 'main' | 'side' | 'quiet';
  // The same from a terminal.
  command: string;
}

type Facts = Pick<OrderPage, 'row' | 'status' | 'series'>;

const RETRY: Record<string, Move['label']> = {
  judgment_pending: { en: 'The files changed: review again', zh: '檔案改過了，重新驗收' },
  executor_login: { en: 'I have logged in, go on', zh: '登入好了，繼續' },
  executor_billing: { en: 'It is chosen, go on', zh: '選好了，繼續' },
  executor_quota: { en: 'Go on now', zh: '現在繼續' },
  executor_not_installed: { en: 'It is installed, go on', zh: '裝好了，繼續' },
  executor_confinement: { en: 'It is put right, go on', zh: '修好了，繼續' },
  limit_reached: { en: 'One more try', zh: '再給一次機會' },
  unverified: { en: 'Review again', zh: '再驗收一次' },
  unverifiable_criteria: { en: 'Review again', zh: '再驗收一次' },
  check_changed: { en: 'I have seen it, let it run', zh: '看過了，讓它跑' },
  stop_condition: { en: 'Go on all the same', zh: '照樣繼續' },
  delivery_failed: { en: 'Deliver again', zh: '再交付一次' },
};
const APPROVE: Record<string, Move['label']> = {
  approval_pending: { en: 'Agreed, start', zh: '同意，開始做' },
  change_pending: { en: 'Agree to the change', zh: '同意修改' },
  judgment_pending: { en: 'Yes, it is right', zh: '對，就是這樣' },
};
const RETURN: Record<string, Move['label']> = {
  change_pending: { en: 'Keep what was agreed', zh: '維持原來的約定' },
  judgment_pending: { en: 'No, it is not', zh: '不對，退回去改' },
};

// The way on first. An answer is not among them: it has a form of its own (`answerOf`).
export function movesOf({ row, status, series }: Facts): Move[] {
  const { orderId, projectId, stateVersion: at } = status;
  const cause = row.cause ?? '';
  const pending = status.pendingDecision;
  const commands: readonly DecisionCommand[] = pending?.commands ?? [];
  const order = { projectId, orderId };
  const decide = (command: Exclude<DecisionCommand, 'reply'>, label: Move['label'], weight: Move['weight'], says: Move['says'] = null, more: { merged?: true } = {}): Move => ({
    method: `order.${command}`,
    params: { ...order, at, ...more },
    label,
    says,
    weight,
    command: `vigivela ${command} ${orderId}${says === null ? '' : ' "<reason>"'}${more.merged ? ' --merged' : ''} --at ${at}`,
  });
  const push = (label: Move['label'], anyway: boolean): Move => ({ method: 'order.push', params: { ...order, anyway, at: anyway ? at : null }, label, says: null, weight: 'main', command: `vigivela push ${orderId}${anyway ? ` --anyway --at ${at}` : ''}` });
  const giveUp = (): Move[] => (series === null ? [] : [{ method: 'series.cancel', params: { projectId, seriesId: series.seriesId }, label: { en: 'Give the whole series up', zh: '放棄整個系列' }, says: 'reason', weight: 'quiet', command: `vigivela series cancel ${series.seriesId} "<reason>"` }]);
  const cancel = decide('cancel', { en: 'Cancel the order', zh: '取消這張訂單' }, 'quiet', 'reason');

  if (series?.stop) {
    const { stop, seriesId } = series;
    const onward: Move['label'] = stop.why === 'ended' ? { en: 'Go on without it', zh: '不管它，繼續下去' } : stop.holds.length === 0 ? { en: 'It is good, offer the result', zh: '可以，準備交付' } : { en: 'It is good, go on', zh: '可以，繼續後面的' };
    return [{ method: 'series.go-on', params: { projectId, seriesId, orderId: stop.orderId }, label: onward, says: null, weight: 'main', command: `vigivela series go-on ${seriesId} --order ${stop.orderId}` }, ...giveUp()];
  }
  // What is done in a series goes in with the others, or not at all.
  if (pending === null) return cause === 'in_series' ? giveUp() : [cancel];
  const moves: Move[] = [];
  const main = commands.includes('take') ? ({ en: 'Take it in on this machine', zh: '收進這台機器的主線' } as const) : null;
  if (pending.kind === 'take_in') {
    if (cause === 'not_taken_in' && main) moves.push(decide('take', { en: `Take it into ${pending.mainLine}`, zh: `收進 ${pending.mainLine}` }, 'main'));
    if (cause === 'request_gone' && main) moves.push(decide('take', { en: 'Yes, it was merged', zh: '已經合併了' }, 'main', null, { merged: true }));
    if (cause === 'push_needs_login') moves.push(push(row.but === 'token' ? { en: 'It is put right, send it again', zh: '換好了，再送一次' } : { en: 'I have logged in, send it', zh: '登入好了，再送一次' }, false));
    if (cause === 'push_refused') moves.push(push({ en: 'Send it again', zh: '再送一次' }, false));
    if (cause === 'push_waits') moves.push(push({ en: 'Send it now', zh: '現在就送' }, false));
    if (cause === 'secret_found') moves.push(push({ en: 'There is no secret in it, send it', zh: '裡面沒有密碼，送出去' }, true));
    if (main && ['push_needs_login', 'push_refused', 'push_waits'].includes(cause)) moves.push(decide('take', main, 'side'));
  }
  if (commands.includes('approve')) moves.push(decide('approve', APPROVE[cause] ?? { en: 'Agree', zh: '同意' }, 'main'));
  if (commands.includes('retry')) moves.push(decide('retry', RETRY[cause] ?? { en: 'Try again', zh: '再試一次' }, commands.includes('approve') ? 'side' : 'main'));
  if (commands.includes('return')) moves.push(decide('return', RETURN[cause] ?? { en: 'Send it back to be changed', zh: '退回去改' }, 'side', 'reason'));
  if (commands.includes('fail')) moves.push(decide('fail', { en: 'Close it as failed', zh: '結束，記為失敗' }, commands.includes('retry') ? 'quiet' : 'main', 'reason'));
  if (commands.includes('cancel')) moves.push(cancel);
  // A result that later orders stand on goes nowhere by itself.
  if (pending.kind === 'take_in' && !commands.includes('cancel')) moves.push(...giveUp());
  return moves;
}

// Whether what was sent did what it says. The service answers a push that the remote refused as well: it tried.
export const didIt = (method: PageAct, done: { sent?: boolean; joins?: true }): boolean => method !== 'order.push' || done.sent !== false || done.joins === true;

export interface Answer {
  // With an answer in the language of the page beside the original, where the AI gave it.
  choices: { answer: string; shown: string; recommended: boolean }[];
  move: Move;
}

// Whether what was written in `language` as well is shown before the original, on a page in this one. The page itself
// comes in two languages; an owner of a third reads theirs on either.
export const reads = (page: Language, language: string): boolean => {
  const theirs = language.split('-')[0]?.toLowerCase();
  return theirs === page || (theirs !== 'en' && theirs !== 'zh');
};

export function answerOf({ status }: Pick<Facts, 'status'>, language: Language): Answer | null {
  const { orderId, projectId, stateVersion: at, pendingQuestion: question } = status;
  if (status.pendingDecision?.kind !== 'answer_question' || question === null) return null;
  const translated = question.textIn !== undefined && reads(language, question.textIn.language);
  return {
    choices: (question.choices ?? []).map((c) => ({ answer: c.answer, shown: translated ? (c.answerIn ?? c.answer) : c.answer, recommended: c.recommended })),
    move: { method: 'order.reply', params: { projectId, orderId, at }, label: { en: 'Send the answer', zh: '送出答案' }, says: 'answer', weight: 'main', command: `vigivela reply ${orderId} "<answer>" --at ${at}` },
  };
}

// A text of the AI's as the page shows it, and the original where that is another one.
export function shownIn(text: string, textIn: { language: string; text: string } | null | undefined, language: Language): { shown: string; original: string | null } {
  return textIn && reads(language, textIn.language) ? { shown: textIn.text, original: text } : { shown: text, original: null };
}

export interface Waiting {
  projectId: string;
  // Said where the list is one of several projects.
  project: string | null;
  row: OrderRowView;
}

export const longestFirst = (all: readonly Waiting[]): Waiting[] => all.filter(({ row }) => row.stands === 'waiting').sort((a, b) => a.row.since.localeCompare(b.row.since));
