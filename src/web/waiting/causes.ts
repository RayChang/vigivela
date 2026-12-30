// What an order that waits says to its owner: the next step as a sentence, and why. Every cause the service has a name for
// (src/core/causes.ts) is here; one without a sentence does not compile. A name that is not here comes from a newer
// service: the page then says the service's own words.
import type { WaitingCause } from '../../core/causes.ts';
import type { But } from '../../core/page-views.ts';
import type { Language } from '../words.ts';

type Both = Record<Language, string>;
export interface Told {
  // Follows "Next:", so it begins with a small letter.
  next: Both;
  why: Both;
}

const CHOOSE_ENDING: Both = { en: 'close it, and place another if you still want it', zh: '結束這張訂單，還需要的話再下一張' };

export const CAUSES: Record<WaitingCause, Told> = {
  question_pending: {
    next: { en: "answer the AI's question", zh: '回答 AI 的問題' },
    why: { en: 'The AI has come to something that only you can decide.', zh: 'AI 做到一半，有一件事要你決定。' },
  },
  approval_pending: {
    next: { en: 'read the order and let it start', zh: '看過訂單，讓它開工' },
    why: { en: 'The AI has written your request down as an order. Nothing is made before you agree.', zh: 'AI 已經把你的需求寫成訂單，你同意之後才會動工。' },
  },
  change_pending: {
    next: { en: 'agree to the change, or keep what was agreed', zh: '決定要不要改約定' },
    why: { en: 'The AI wants to change what you agreed on, and needs your word for it.', zh: 'AI 想改原來說好的內容，要你同意才行。' },
  },
  judgment_pending: {
    next: { en: 'try it, and say whether it is right', zh: '試試看，說它對不對' },
    why: { en: 'What can be checked by a program is done. What is left needs a person.', zh: '能自動檢查的都檢查完了，剩下的要由你來判斷。' },
  },
  not_taken_in: {
    next: { en: 'take the result into your main line', zh: '把成果收進主線' },
    why: { en: 'It passed its review and lies on a branch of its own. Your main line is as it was.', zh: '成果通過驗收了，放在自己的分支上，你的主線還沒有變。' },
  },
  request_open: {
    next: { en: 'merge it', zh: '把它合併' },
    why: { en: 'It passed its review, and its request is open. The order closes once Vigivela sees the merge.', zh: '成果通過驗收，合併請求也開好了。Vigivela 看到它合併之後，訂單就結案。' },
  },
  request_to_open: {
    next: { en: 'open the request, then merge it', zh: '開合併請求，再合併' },
    why: { en: 'It passed its review and its branch is sent. The request itself is not open yet.', zh: '成果通過驗收，分支也送上去了，只差合併請求還沒開。' },
  },
  request_clash: {
    next: { en: 'settle a clash with the main line', zh: '處理和主線的衝突' },
    why: { en: 'The main line has moved on since, and changed the same place.', zh: '主線後來有別的改動，和這份成果改到了同一個地方。' },
  },
  request_gone: {
    next: { en: 'say whether it was merged', zh: '說它合併了沒有' },
    why: { en: 'Its branch is gone at the remote, and the main line there does not show the result.', zh: '遠端的分支不見了，那裡的主線上也看不到這份成果。' },
  },
  push_needs_login: {
    next: { en: 'log in at the remote and send it', zh: '登入遠端，把它送出去' },
    why: { en: 'It passed its review. Sending it needs a login that only you can give.', zh: '成果通過驗收了，但要送出去得由你登入。' },
  },
  push_refused: {
    next: { en: 'put it right at the remote, then send it again', zh: '排除遠端的問題，再送一次' },
    why: { en: 'It passed its review, but the remote did not take it.', zh: '成果通過驗收了，但遠端沒有收下。' },
  },
  push_waits: {
    next: { en: 'nothing, or send it now', zh: '不用做什麼，也可以現在就送' },
    why: { en: 'The remote cannot be reached. Vigivela tries again by itself.', zh: '遠端暫時連不上，Vigivela 會自己再試。' },
  },
  secret_found: {
    next: { en: 'look whether it holds a secret', zh: '看看裡面有沒有密碼' },
    why: { en: 'Something in the result looks like a password or a key, so nothing was sent.', zh: '成果裡有看起來像密碼或金鑰的東西，所以還沒有送出去。' },
  },
  in_series: {
    next: { en: 'nothing for now', zh: '現在不用做什麼' },
    why: { en: 'It is done, and goes in together with the other orders of its series.', zh: '它做好了，會和同一系列的訂單一起交付。' },
  },
  series_turn: {
    next: { en: 'nothing for now', zh: '現在不用做什麼' },
    why: { en: 'It begins once the orders before it are done.', zh: '前面的訂單做完，它就會開始。' },
  },
  series_look: {
    next: { en: 'look at the result, then let the rest go on', zh: '看過成果，再讓後面的繼續' },
    why: { en: 'You wanted to look at this one before what depends on it begins.', zh: '你說過這一張做完要先看一眼，後面的訂單在等你。' },
  },
  series_held: {
    next: { en: 'decide whether the rest goes on', zh: '決定後面的要不要繼續' },
    why: { en: 'An order before it ended without a result.', zh: '前面有一張訂單沒有做成，所以先停下來。' },
  },
  intake_not_started: {
    next: { en: 'choose who does the work', zh: '選由誰來做' },
    why: { en: 'Your request is saved. No AI is chosen for this project yet.', zh: '你的需求收到了，但這個專案還沒有選 AI。' },
  },
  executor_not_chosen: {
    next: { en: 'choose who does the work', zh: '選由誰來做' },
    why: { en: 'No AI is chosen for this project any more, so the order stands where it is.', zh: '這個專案現在沒有選 AI，所以訂單停在原地。' },
  },
  executor_not_authorized: {
    next: { en: 'choose the former AI again, or cancel', zh: '選回原來的 AI，或取消訂單' },
    why: { en: 'You agreed to have another AI do this one. Who pays may differ, so it does not change by itself.', zh: '這張訂單說好由另一個 AI 來做。換了 AI，付錢的方式可能不同，所以它不會自己換。' },
  },
  executor_login: {
    next: { en: 'log in again', zh: '重新登入' },
    why: { en: "The AI's login has ended. Logging in takes a terminal.", zh: 'AI 的登入失效了。登入要在終端機裡做。' },
  },
  executor_quota: {
    next: { en: 'let it go on once the limit is over', zh: '額度恢復後，讓它繼續' },
    why: { en: 'What the plan allows is used up for now.', zh: '訂閱的用量暫時用完了。' },
  },
  executor_not_installed: {
    next: { en: 'install the AI, then let it go on', zh: '把 AI 裝好，再讓它繼續' },
    why: { en: 'The AI that does this order is not found on this machine.', zh: '這台機器上找不到做這張訂單的 AI。' },
  },
  executor_billing: {
    next: { en: 'agree to who pays', zh: '確認由誰付費' },
    why: { en: 'Who pays is not what you agreed to any more, so it stopped.', zh: '付費的方式和你同意過的不一樣了，所以先停下來。' },
  },
  executor_confinement: {
    next: { en: 'put the wall right, then let it go on', zh: '修好隔離環境，再讓它繼續' },
    why: { en: 'The AI does not work behind the wall of this machine as it is.', zh: 'AI 在這台機器現在的隔離環境裡不能用。' },
  },
  executor_other: {
    next: { en: 'let it try again', zh: '讓它再試一次' },
    why: { en: 'The AI could not be used, and Vigivela does not try again by itself.', zh: 'AI 沒辦法用，Vigivela 也不會再自己重試了。' },
  },
  temporary_failure: {
    next: { en: 'let it try again', zh: '讓它再試一次' },
    why: { en: 'The AI ended with an error, and Vigivela does not try again by itself.', zh: 'AI 出了錯，Vigivela 也不會再自己重試了。' },
  },
  blocked: {
    next: { en: 'try again, or close it', zh: '再試一次，或結束它' },
    why: { en: 'The order cannot go on by itself.', zh: '訂單沒辦法自己往下走。' },
  },
  limit_reached: {
    next: { en: 'give it one more try, or close it', zh: '再給一次機會，或結束它' },
    why: { en: 'What was agreed on is used up, and not every point is passed.', zh: '說好的次數或用量用完了，還有項目沒通過。' },
  },
  no_progress: {
    next: { en: 'decide whether another round helps', zh: '決定要不要再試一輪' },
    why: { en: 'Two reviews in a row failed at the same place.', zh: '連續兩次驗收都卡在同一個地方。' },
  },
  rounds: {
    next: { en: 'decide whether another round helps', zh: '決定要不要再試一輪' },
    why: { en: 'It was reviewed as often as is allowed, and did not pass.', zh: '驗收的次數到了上限，還是沒通過。' },
  },
  out_of_scope: {
    next: { en: 'decide how it goes on', zh: '決定怎麼繼續' },
    why: { en: 'The AI kept changing files the order does not allow.', zh: 'AI 一直去改這張訂單沒有允許的檔案。' },
  },
  protected: {
    next: { en: 'decide how it goes on', zh: '決定怎麼繼續' },
    why: { en: 'The AI kept changing files that the checks rest on, which is not allowed.', zh: 'AI 一直去改檢查要用的檔案，這是不允許的。' },
  },
  unverified: {
    next: { en: 'put right what the check needs, then review again', zh: '把檢查需要的東西補好，再驗收一次' },
    why: { en: 'Something could not be checked, so nobody knows whether it is right.', zh: '有一項檢查跑不起來，所以還不知道成果對不對。' },
  },
  check_changed: {
    next: { en: 'look at what was changed, then let it run', zh: '看過改了什麼，再讓它跑' },
    why: { en: 'This order changed what a check runs outside the wall, with your own rights. It is not run before you have seen the change.', zh: '這張訂單改了某項檢查的內容，而那項檢查會在圍牆外、以你的權限執行。你看過改動之前，不會執行它。' },
  },
  unverifiable_criteria: {
    next: { en: 'put right what the check needs, then review again', zh: '把檢查需要的東西補好，再驗收一次' },
    why: { en: 'Something could not be checked, so nobody knows whether it is right.', zh: '有一項檢查跑不起來，所以還不知道成果對不對。' },
  },
  ambiguous_effect: {
    next: { en: 'look at the project, then decide', zh: '先看看專案，再決定' },
    why: { en: 'It was broken off while files were written, and Vigivela cannot tell which were.', zh: '寫檔案的時候中斷了，Vigivela 不確定哪些寫進去了。' },
  },
  stop_condition: {
    next: { en: 'decide whether it goes on', zh: '決定要不要繼續' },
    why: { en: 'Something came up at which the order says to stop.', zh: '遇到了訂單裡寫好「碰到就停」的情況。' },
  },
  not_authorized: {
    next: CHOOSE_ENDING,
    why: { en: 'What you had agreed to does not cover this work any more.', zh: '你原來的同意已經不包含這項工作。' },
  },
  authorization_revoked: {
    next: CHOOSE_ENDING,
    why: { en: 'You took back your agreement to this order.', zh: '你收回了對這張訂單的同意。' },
  },
  capability_unavailable: {
    next: CHOOSE_ENDING,
    why: { en: 'The AI that is chosen cannot do something this order needs.', zh: '選的 AI 做不到這張訂單需要的事。' },
  },
  executor_error: {
    next: { en: 'try again, or close it', zh: '再試一次，或結束它' },
    why: { en: 'The AI stopped with an error.', zh: 'AI 出錯，停下來了。' },
  },
  review_failed: {
    next: { en: 'try again, or close it', zh: '再試一次，或結束它' },
    why: { en: 'There is nothing that could be reviewed.', zh: '沒有可以驗收的成果。' },
  },
  delivery_failed: {
    next: { en: 'deliver it again, or close it', zh: '再交付一次，或結束它' },
    why: { en: 'It passed its review, but could not be put on its branch.', zh: '成果通過驗收了，但沒能存進它的分支。' },
  },
  service_error: {
    next: { en: 'try again, or close it', zh: '再試一次，或結束它' },
    why: { en: 'Vigivela itself failed twice. Its log has the particulars.', zh: 'Vigivela 自己出錯了兩次，細節在服務的記錄檔裡。' },
  },
};

// What takes the place of a part of it where the owner can do something else (`But` in core/page-views.ts).
const INSTEAD: Record<But, Partial<Told>> = {
  closes: { next: CHOOSE_ENDING },
  no_agreeing: {
    next: { en: 'keep what was agreed, or cancel', zh: '維持原來的約定，或取消訂單' },
    why: { en: 'The AI wants to change what you agreed on, but this change cannot be made. What stands in its way is below.', zh: 'AI 想改原來說好的內容，但這個改法行不通，原因寫在下面。' },
  },
  token: {
    next: { en: 'put the token for the remote right, then send it again', zh: '換一個能用的權杖，再送一次' },
    why: { en: 'It passed its review, but the remote does not take the token you set for this project.', zh: '成果通過驗收了，但遠端不接受你替這個專案設定的權杖。' },
  },
  last: {
    next: { en: 'look at the result, then have it delivered', zh: '看過成果，再讓它交付' },
    why: { en: 'You wanted to look at this one before the series is delivered.', zh: '你說過要先看一眼，這個系列才交付。' },
  },
};

export function toldOf(cause: string | null, but: But | null = null): Told | null {
  const told = cause !== null && Object.hasOwn(CAUSES, cause) ? CAUSES[cause as WaitingCause] : null;
  return told && but ? { ...told, ...INSTEAD[but] } : told;
}
