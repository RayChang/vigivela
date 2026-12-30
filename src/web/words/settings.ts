import { WORK_EFFORTS, type HowFar } from '../../core/contracts.ts';
import { forMore } from '../../core/words.ts';
// The words of the page of a project's settings (src/web/settings/), and those of the page that adds one where they say
// something else here.
import type { Language } from '../words.ts';
import { ADDING_WORDS, type AddingWords } from './adding.ts';

const en = {
  reading: 'Reading the settings…',
  notRead: 'The settings cannot be read now, so nothing can be changed. The page tries again when you come back to it.',
  savedUnseen: 'What you changed last was saved.',
  partUnseen: 'Only a part of what you changed last was saved.',
  // The rows
  fresh: 'new',
  gone: (path: string) => `Not in the folder any more: ${path}`,
  lost: {
    remote: (name: string) => `Results went to the remote ${name}, and the folder has no such remote any more. Choose anew where they go.`,
    moved: (name: string) => `The remote ${name} leads to another place now than when it was chosen. Choose anew where results go.`,
    line: (name: string) => `Results go into ${name}, and there is no branch of that name here any more. Choose the main line.`,
    repository: 'Each result had a branch of its own, and the folder is no git repository any more. Choose anew where they go.',
  },
  token: (place: string) => `A token of this project’s own is used, kept at ${place}. Where it is kept is changed in a terminal:`,
  tokenDropped: (place: string) => `The token kept at ${place} is not used from then on.`,
  model: 'Model',
  modelHint: 'Empty: the AI’s own choice',
  planningModel: 'Model for planning',
  planningModelHint: 'Writes and looks over the order, and helps when the work is stuck. Empty: the same as above',
  beyondPlan: 'Fable can cost money beyond your plan. The AI does not ask first, and Vigivela cannot tell when it happens.',
  looks: 'Where results are handed over without asking you, each one is looked at twice: first by the model under “Model”, then by the one your rules name. If they name none, or one that is weaker than the model that did the work or cannot be used, a stronger one takes its place; where there is none stronger, the same one, thinking harder.',
  attempts: 'Attempts per order',
  attemptsHint: '1 to 100. Empty: 3, or 6 where your rules let an order go all the way',
  reach: (reach: HowFar) => {
    const { attempts, rounds, effort, mayStopEarlier } = reach;
    const level = { medium: 'stays at that level', high: 'gets to hard thinking', xhigh: 'gets to very hard thinking', max: 'gets to thinking as hard as it can' }[effort];
    const need = forMore(reach);
    const more = [...(need.rules ? ['accept rules that let it go all the way (in a terminal: vigivela policy)'] : []), ...(need.attempts ? [`allow at least ${WORK_EFFORTS.length} attempts`] : [])];
    return `With ${attempts} attempts${rounds === null ? '' : ` and ${rounds} rounds of review`}, the AI starts at a medium level and thinks harder each time the work comes back. That way it ${level}.${mayStopEarlier ? ' It can stop before that, when two reviews in a row find the same things wrong.' : ''}${more.length === 0 ? '' : ` To get further: ${more.join(', and ')}.`}`;
  },
  minutes: 'Minutes per call',
  minutesHint: 'Up to 1440. Empty: 30',
  wrong: { model: 'Letters, digits and . _ : - [ ] only', planningModel: 'Letters, digits and . _ : - [ ] only', attempts: 'A whole number from 1 to 100', minutes: 'A number up to 1440' },
  tokens: (n: string) => `Each order may use ${n} tokens at most. That limit is changed in a terminal, with vigivela config executor.`,
  payerNow: (now: string, was: string) => `You agreed to this AI paid by ${was}, and now it would be paid by ${now}. Orders wait until you agree.`,
  agree: (payer: string) => `Agree to ${payer}`,
  agreed: 'You agree. It counts once it is saved.',
  rulesOwn: 'The rules of this project are in a file of its own, .vigivela/policy.json. To change them, edit the file, then read and accept it in a terminal:',
  rulesChanged: 'The rules of this project are in a file of its own, .vigivela/policy.json, and it holds only once you accept it as it is now. Read and accept it in a terminal:',
  held: 'For now you decide on each result all the same: the AI that looks at results let a faulty one through. More about it in a terminal:',
  checksAsk: 'What runs on the result of every order?',
  checksNone: 'No checks are accepted, so results are judged by reading alone.',
  checksChanged: 'The file .vigivela/checks.json holds only once you accept it as it is now. Read and accept it in a terminal:',
  checksGone: 'The file .vigivela/checks.json is not there any more. The checks that were accepted run all the same. More about it in a terminal:',
  outsideWall: 'outside the wall',
  checksEdit: 'To change or remove one, edit .vigivela/checks.json, then read and accept it in a terminal:',
  look: 'Look for checks',
  lookMore: 'Look for more checks',
  // The side panel
  title: (name: string) => `Settings of ${name}`,
  unchanged: 'Nothing is changed',
  changed: (n: number) => `${n} ${n === 1 ? 'change' : 'changes'} not saved yet`,
  how: 'Change what you want. Nothing is saved before you press the button here.',
  labels: { payer: 'Who pays', model: 'Model', planningModel: 'Model for planning', attempts: 'Attempts', minutes: 'Minutes per call', tokens: 'Tokens per order' },
  from: 'before',
  itsOwn: 'the AI’s own choice',
  asWork: 'the same as for the work',
  usual: 'the usual',
  save: 'Save the changes',
  saving: 'Saving…',
  undo: 'Undo the changes',
  back: 'Back to the project',
  saved: 'Saved',
  notSaved: 'Not saved: ',
  needsLine: 'Choose the main line first.',
  needsRight: 'One field cannot be saved as it is.',
  onlyShows: 'No wall is in force, so this page only shows. Change the settings in a terminal:',
  effects: {
    docs: 'Open orders read these documents too, from the AI’s next step on.',
    results: 'Orders placed before keep the way they were placed with.',
    program: 'Open orders that go to this remote use it too.',
    plainThere: 'Those that go to the former remote are sent there with plain Git from then on.',
    who: 'An order you agreed to for the former AI waits until that one is chosen again. One you have not agreed to yet goes on with the new AI.',
    none: 'Open orders wait until an AI is chosen. The model and the limits set here are not kept.',
    some: 'Orders that wait for an AI go on, but for one you agreed to for another AI.',
    payer: 'Orders that waited for this go on.',
    calls: 'Open orders have it too, from the AI’s next call on.',
    attempts: 'An order you agreed to already keeps its number of attempts.',
    alone: 'It holds for open orders too, from their next step on.',
    aloneFolder: 'Those that write straight into the folder ask you all the same.',
  },
};

const zh: typeof en = {
  reading: '正在讀取設定…',
  notRead: '現在讀不到這個專案的設定，所以不能修改。你回到這一頁時會再試一次。',
  savedUnseen: '你剛才的改動已經儲存。',
  partUnseen: '你剛才的改動只儲存了一部分。',
  fresh: '新找到',
  gone: (path) => `資料夾裡已經沒有：${path}`,
  lost: {
    remote: (name) => `成果原本送到遠端 ${name}，但這個資料夾已經沒有這個遠端。請重新選擇送到哪裡。`,
    moved: (name) => `遠端 ${name} 現在指向的地方，和當初選的時候不一樣。請重新選擇送到哪裡。`,
    line: (name) => `成果原本要併進 ${name}，但這裡已經沒有這個分支。請選擇主線。`,
    repository: '每個成果原本有自己的分支，但這個資料夾已經不是 Git 儲存庫。請重新選擇送到哪裡。',
  },
  token: (place) => `這個專案用自己的權杖，存放在 ${place}。要換存放的地方，請在終端機執行：`,
  tokenDropped: (place) => `之後不再使用存放在 ${place} 的權杖。`,
  model: '模型',
  modelHint: '留空：由 AI 自己決定',
  planningModel: '規劃用的模型',
  planningModelHint: '負責寫訂單、檢查訂單內容，以及在做不下去時想辦法。留空：跟上面一樣',
  beyondPlan: 'Fable 可能在訂閱方案之外另外收費。AI 不會先問你，Vigivela 也無法知道什麼時候發生。',
  looks: '不必先問你就交付的時候，每個成果會審查兩次。第一次用「模型」那一格的模型，第二次用你的規則指定的模型。規則沒有指定，或指定的比做事的模型弱、用不了，就改用更強的；沒有更強的，就用同一個模型，讓它想得更仔細。',
  attempts: '每張訂單最多試幾次',
  attemptsHint: '1 到 100，留空是 3 次；規則讓訂單一路做到底時是 6 次',
  reach: (reach) => {
    const { attempts, rounds, effort, mayStopEarlier } = reach;
    const level = { medium: '中等', high: '高', xhigh: '超高', max: '最高' }[effort];
    const need = forMore(reach);
    const more = [...(need.rules ? ['接受能讓訂單一路做到底的規則（在終端機執行 vigivela policy）'] : []), ...(need.attempts ? [`讓每張訂單至少可以試 ${WORK_EFFORTS.length} 次`] : [])];
    return `每張訂單可以試 ${attempts} 次${rounds === null ? '' : `、審查 ${rounds} 次`}：AI 先用中等的力道做，每被退回一次就想得更深一層，最多到「${level}」。${mayStopEarlier ? '如果連續兩次審查都指出同樣的問題，也可能更早停下來。' : ''}${more.length === 0 ? '' : `想走得更遠：${more.join('，並')}。`}`;
  },
  minutes: 'AI 每次最多做幾分鐘',
  minutesHint: '最多 1440，留空是 30 分鐘',
  wrong: { model: '只能用英文字母、數字和 . _ : - [ ]', planningModel: '只能用英文字母、數字和 . _ : - [ ]', attempts: '請填 1 到 100 的整數', minutes: '請填 1440 以內的數字' },
  tokens: (n) => `每張訂單最多用 ${n} token。這個上限要在終端機用 vigivela config executor 修改。`,
  payerNow: (now, was) => `你當初同意由${was}付費，現在會變成由${now}付費。你同意之前，訂單會先等著。`,
  agree: (payer) => `同意由${payer}付費`,
  agreed: '已同意，儲存後生效。',
  rulesOwn: '這個專案的規則寫在自己的檔案 .vigivela/policy.json。要修改的話，先改檔案，再到終端機看過並同意：',
  rulesChanged: '這個專案的規則寫在自己的檔案 .vigivela/policy.json，但你還沒有同意現在的內容，所以還沒有生效。請在終端機看過並同意：',
  held: '目前每個成果還是由你決定：負責審查的 AI 曾經放行有問題的成果。詳情請在終端機查看：',
  checksAsk: '每張訂單的成果要跑哪些檢查？',
  checksNone: '還沒有採用任何檢查，成果只靠閱讀來審查。',
  checksChanged: '你還沒有同意檢查清單 .vigivela/checks.json 現在的內容，所以還沒有生效。請在終端機看過並同意：',
  checksGone: '檔案 .vigivela/checks.json 已經不見了，但之前同意的檢查照樣會跑。詳情請在終端機查看：',
  outsideWall: '在隔離環境外',
  checksEdit: '要修改或拿掉檢查，先改 .vigivela/checks.json，再到終端機看過並同意：',
  look: '尋找檢查',
  lookMore: '再找找其他檢查',
  title: (name) => `${name} 的設定`,
  unchanged: '沒有改動',
  changed: (n) => `有 ${n} 項改動還沒儲存`,
  how: '改好想改的項目，再按這裡的按鈕儲存。按下之前什麼都不會變。',
  labels: { payer: '誰付費', model: '模型', planningModel: '規劃用的模型', attempts: '最多試幾次', minutes: '每次最多幾分鐘', tokens: '每張訂單的 token 上限' },
  from: '原本',
  itsOwn: '由 AI 決定',
  asWork: '跟做事的一樣',
  usual: '預設值',
  save: '儲存改動',
  saving: '儲存中…',
  undo: '放棄改動',
  back: '回到這個專案',
  saved: '已儲存',
  notSaved: '沒有儲存：',
  needsLine: '請先選擇主線。',
  needsRight: '有一格的內容不能儲存，請先修正。',
  onlyShows: '目前沒有隔離環境，這一頁只能看。請在終端機修改設定：',
  effects: {
    docs: '進行中的訂單也會讀這些文件，從 AI 的下一步開始。',
    results: '已經下的訂單，照下單時的方式交付。',
    program: '進行中、送到同一個遠端的訂單也會改用。',
    plainThere: '其中送到原本遠端的訂單，之後只用 Git 送出。',
    who: '你已經同意交給原本 AI 做的訂單會停下來，等你換回原本的 AI；還沒同意的，改由新的 AI 接手。',
    none: '進行中的訂單會等到選好 AI 才繼續。這裡設定的模型和上限不會保留。',
    some: '正在等 AI 的訂單會繼續進行；你當初同意交給另一個 AI 的除外。',
    payer: '正在等這件事的訂單會繼續進行。',
    calls: '進行中的訂單也適用，從 AI 的下一步開始。',
    attempts: '你已經同意的訂單，次數不變。',
    alone: '進行中的訂單也適用，從下一步開始。',
    aloneFolder: '直接寫進資料夾的訂單還是會問你。',
  },
};

export const SETTINGS_WORDS: Record<Language, typeof en> = { en, zh };
export type SettingsWords = typeof en;

const SAID_ELSE: Record<Language, Partial<AddingWords>> = {
  en: {
    docsFound: 'Every order reads those that are checked. One that was found since is read only once you check it.',
    saysMakeNone: 'The folder is in no git repository. One is made here, with what is here now as its first commit, only when you save.',
    saysMakeEmpty: 'The repository here has no commit yet. The first one is made, with what is here now, only when you save.',
    usesWhy: (name) => `${name} is installed and logged in on this machine.`,
    noAgentReady: 'None is ready now. Orders wait until one is.',
    later: 'Nothing was changed.',
    nonePassed: 'None of them passed, so nothing was added.',
  },
  zh: {
    docsFound: '每張訂單都會讀打勾的文件。後來才找到的，要你打勾才會讀。',
    saysMakeNone: '這個資料夾不在任何 Git 儲存庫裡。按下儲存時，才會在這裡建立一個，並把現有內容當成第一個提交。',
    saysMakeEmpty: '這裡的儲存庫還沒有任何提交。按下儲存時，才會用現有內容建立第一個提交。',
    usesWhy: (name) => `這台機器已經安裝並登入 ${name}。`,
    noAgentReady: '目前沒有可用的 AI，訂單會等到有一個可用才繼續。',
    later: '沒有改動任何檢查。',
    nonePassed: '沒有任何一個通過，所以沒有加入新的檢查。',
  },
};
export const ROW_WORDS: Record<Language, AddingWords> = { en: { ...ADDING_WORDS.en, ...SAID_ELSE.en }, zh: { ...ADDING_WORDS.zh, ...SAID_ELSE.zh } };
