// The names of an order's six stages, and in a few words what an order waits for. The whole sentence, and what to do about
// it, belong to the panel of the next step.
import type { WaitingCause } from '../../core/causes.ts';
import type { OrderRowView, Stage, StageState } from '../../core/page-views.ts';
import type { Language } from '../words.ts';

type Both = Record<Language, string>;

export const STAGE_NAMES: Record<Stage, Both> = {
  draft: { en: 'Draft', zh: '擬訂單' },
  check: { en: 'Cross-check', zh: '核對' },
  work: { en: 'Work', zh: '執行' },
  review: { en: 'Review', zh: '驗收' },
  delivery: { en: 'Delivery', zh: '交付' },
  merge: { en: 'Merge', zh: '合併' },
};

export const STAGE_STATE_NAMES: Record<StageState, Both> = {
  done: { en: 'done', zh: '已完成' },
  working: { en: 'at work', zh: '進行中' },
  waiting: { en: 'needs you', zh: '等你處理' },
  paused: { en: 'on hold', zh: '暫停' },
  stopped: { en: 'ended here', zh: '停在這裡' },
  skipped: { en: 'not needed', zh: '不需要' },
  next: { en: 'to come', zh: '還沒到' },
};

// By the service's name for it (`waiting.cause` of an order). Null for one that has only not begun.
const WAITS: Record<WaitingCause, Both | null> = {
  intake_not_started: null,
  approval_pending: { en: 'your approval to start', zh: '等你同意開工' },
  change_pending: { en: 'your word on a change', zh: '等你決定要不要改約定' },
  question_pending: { en: 'your answer', zh: '等你回答' },
  judgment_pending: { en: 'you to try the result', zh: '等你試用後判斷' },
  not_taken_in: { en: 'you to take the result in', zh: '等你收下成果' },
  request_open: { en: 'you to merge it', zh: '等你合併' },
  request_to_open: { en: 'you to open the request', zh: '等你開合併請求' },
  request_clash: { en: 'a clash with the main line', zh: '和主線有衝突' },
  request_gone: { en: 'its branch is gone at the remote', zh: '遠端的分支不見了' },
  push_needs_login: { en: 'a login at the remote', zh: '要先登入遠端' },
  push_refused: { en: 'the remote refused the branch', zh: '遠端不收這個分支' },
  push_waits: { en: 'the remote does not answer', zh: '遠端沒有回應，等一下再試' },
  secret_found: { en: 'it may hold a secret', zh: '成果裡可能有密碼或金鑰' },
  in_series: { en: 'the rest of its series', zh: '等同一系列的其他訂單' },
  series_turn: { en: 'an order before it', zh: '等前面的訂單' },
  series_look: { en: 'your look at the series', zh: '等你看過這個系列' },
  series_held: { en: 'an order before it ended without a result', zh: '前面的訂單沒有做成' },
  executor_not_chosen: { en: 'you to choose an AI', zh: '等你選 AI' },
  executor_not_authorized: { en: 'you to agree to another AI', zh: '等你同意換 AI' },
  executor_quota: { en: 'the end of a usage limit', zh: '等用量額度恢復' },
  executor_login: { en: 'a new login', zh: '要重新登入' },
  executor_not_installed: { en: 'the AI is not installed', zh: '這台機器沒裝 AI' },
  executor_billing: { en: 'who pays has changed', zh: '付費方式變了' },
  executor_confinement: { en: 'the wall does not hold the AI', zh: '隔離環境用不了' },
  executor_other: { en: 'the AI to be back', zh: '等 AI 恢復' },
  temporary_failure: { en: 'another try', zh: '等一下再試' },
  limit_reached: { en: 'the attempts are used up', zh: '次數用完了' },
  no_progress: { en: 'it did not get further', zh: '卡住了，沒有進展' },
  unverified: { en: 'something could not be checked', zh: '有一點沒辦法檢查' },
  delivery_failed: { en: 'the delivery failed', zh: '交付失敗' },
  executor_error: { en: 'the AI ended with an error', zh: 'AI 出錯了' },
  blocked: { en: 'a way past what blocks it', zh: '卡住了，等你決定' },
  rounds: { en: 'the rounds of review are used up', zh: '驗收次數用完了' },
  out_of_scope: { en: 'it went beyond the order', zh: '做到訂單以外的地方了' },
  protected: { en: 'it touched what is protected', zh: '動到受保護的檔案' },
  unverifiable_criteria: { en: 'a point cannot be checked', zh: '有驗收項目沒辦法檢查' },
  check_changed: { en: 'it changed a check that runs outside the wall', zh: '它改了會在圍牆外執行的檢查' },
  ambiguous_effect: { en: 'not known whether a step took effect', zh: '不確定某個步驟有沒有生效' },
  stop_condition: { en: 'a condition to stop at was met', zh: '碰到要停下來的條件' },
  not_authorized: { en: 'the permission does not cover it', zh: '授權不包含這件事' },
  authorization_revoked: { en: 'the permission was taken back', zh: '授權收回了' },
  capability_unavailable: { en: 'the AI may not do what it needs', zh: 'AI 缺少需要的能力' },
  review_failed: { en: 'the review could not be done', zh: '沒辦法驗收' },
  service_error: { en: 'the service itself failed', zh: '服務本身出錯' },
};

// Null for a cause that is none of those, such as an order that is only about to begin.
export const waitsFor = (cause: string | null, language: Language): string | null => (cause !== null && Object.hasOwn(WAITS, cause) ? (WAITS[cause as WaitingCause]?.[language] ?? null) : null);

// Beside the label of a row's state: why it stands still, or the stage it is at.
export function standing(row: Pick<OrderRowView, 'stands' | 'cause' | 'at' | 'state'>, language: Language): string | null {
  if (row.stands !== 'waiting' && row.stands !== 'working') return null;
  const known = waitsFor(row.cause, language);
  if (known !== null) return known;
  if (row.stands === 'waiting') return language === 'zh' ? '等你處理' : 'a decision of yours';
  return row.at === null ? null : STAGE_NAMES[row.at][language];
}

// 1.234 M, 56 k.
export function tokensSaid(tokens: number, language: Language): string {
  if (language === 'zh') return tokens >= 1e8 ? `${(tokens / 1e8).toFixed(2)} 億` : tokens >= 1e4 ? `${Math.round(tokens / 1e4).toLocaleString('en')} 萬` : tokens.toLocaleString('en');
  return tokens >= 1e6 ? `${(tokens / 1e6).toFixed(2)} M` : tokens >= 1e3 ? `${Math.round(tokens / 1e3)} k` : String(tokens);
}

// With the seconds as long as they matter.
export function durationSaid(ms: number, language: Language): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 600) {
    const [m, s] = [Math.floor(seconds / 60), seconds % 60];
    if (language === 'zh') return m === 0 ? `${s} 秒` : s === 0 ? `${m} 分鐘` : `${m} 分 ${s} 秒`;
    return m === 0 ? `${s} s` : s === 0 ? `${m} min` : `${m} min ${s} s`;
  }
  const minutes = Math.round(seconds / 60);
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  const hours = h === 0 ? '' : language === 'zh' ? `${h} 小時` : `${h} h`;
  const rest = m === 0 ? '' : language === 'zh' ? `${m} 分鐘` : `${m} min`;
  return [hours, rest].filter((part) => part !== '').join(' ');
}

// The time of day, with the date where it is another day's.
export function clock(at: string, language: Language, now = new Date()): string {
  const when = new Date(at);
  const sameDay = when.toDateString() === now.toDateString();
  return new Intl.DateTimeFormat(language === 'zh' ? 'zh-Hant-TW' : 'en-GB', { ...(sameDay ? {} : { month: 'numeric', day: 'numeric' }), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(when);
}
