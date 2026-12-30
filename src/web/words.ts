// Every word of the page, in English and in Traditional Chinese as it is written in Taiwan.
//
// What the service says of the machine comes from it in English, with the name of each finding (MACHINE_FINDINGS in
// src/core/contracts.ts). In Chinese the page says it in a sentence of its own, and the service's is one click away.
import type { MachineFinding } from '../core/contracts.ts';

export type Language = 'en' | 'zh';
// As the machine's setting names them (`vigivela config language`).
export const TAGS: Record<Language, string> = { en: 'en', zh: 'zh-TW' };

const en = {
  menu: 'Menu',
  openMenu: 'Open the menu',
  closeMenu: 'Close the menu',
  narrow: 'Narrow the menu',
  widen: 'Widen the menu',
  allProjects: 'All projects',
  whereYouAre: 'Where you are',
  project: 'Project',
  settings: 'Settings',
  order: 'Order',
  notThere: 'Not here any more',
  add: 'Add a project',
  notRead: 'This could not be read',
  stale: 'This is from before. The latest could not be read:',
  broke: 'This page has a fault and cannot be shown',
  brokeHow: 'Your orders are not touched by it. Load the page again, or look at them in a terminal:',
  inLanguage: 'Shall the AI give the titles of orders and its questions in your language as well?',
  inLanguageYes: 'Yes',
  inLanguageNo: 'No',
  projects: 'Projects',
  dark: 'Dark mode',
  language: '繁體中文',
  machine: 'This machine',
  running: 'Service running',
  lost: 'Service not answering',
  toFix: (n: number) => `${n} ${n === 1 ? 'thing' : 'things'} to put right`,
  synced: 'Up to date',
  loading: 'Reading…',
  count: (n: number) => `${n} ${n === 1 ? 'project' : 'projects'}`,
  sum: (orders: number, working: number, waiting: number) =>
    `${orders} ${orders === 1 ? 'order' : 'orders'}, ${working} under way, ${waiting === 0 ? 'none waits for you' : `${waiting} ${waiting === 1 ? 'waits' : 'wait'} for you`}`,
  stands: { waiting: 'needs you', working: 'under way', succeeded: 'done', failed: 'failed', cancelled: 'cancelled' },
  gone: 'Folder not there',
  goneWhy: 'The folder of this project was moved, renamed or deleted. Its orders are still here.',
  noAgent: 'No AI chosen',
  request: (place: string) => (place === 'GitLab' ? 'Merge request at GitLab' : place === '' ? 'Branch at the remote' : `${place === 'Bitbucket' ? 'Branch' : 'Pull request'} at ${place}`),
  branch: 'A branch here',
  directory: 'Into the folder',
  last: (when: string) => `Last order, ${when}`,
  of: (n: number) => `${n} ${n === 1 ? 'order' : 'orders'} in all`,
  none: 'No orders yet',
  first: 'Open Claude Code or Codex CLI in this folder, say what you want done, and ask it to place an order with Vigivela.',
  noProject: 'No project yet',
  noProjectHow: 'Go into the folder of a project in a terminal and run this. It asks what it needs to know, and proposes an answer to each.',
  setup: 'This machine is not set up yet',
  setupHow: 'Run this once in a terminal. It asks which AI does the work and helps you log in.',
  copy: 'Copy',
  copied: 'Copied',
  locked: 'Open this page from a terminal',
  lockedHow: 'Only a browser you let in yourself may see your projects. This command lets this one in. After the service has started again, run it once more.',
  used: 'The address you opened was used already, or is older than ten minutes.',
  lostHow: 'The service is not running. What you see is from before. Any command starts it again:',
  machineHow: 'What orders need to run here. The page only looks: what has to be put right is done in a terminal.',
  ready: 'Orders can run',
  notReady: 'Orders cannot run yet',
  again: 'Look again',
  looking: 'Looking…',
  said: 'What the service says',
  groups: { wall: 'The wall', agents: 'AI', notice: 'Telling you', service: 'Service and page' },
  chosen: (agent: string, model: string | null) => `New projects are worked by ${agent}${model === null ? '' : ` (${model})`}.`,
  chosenNone: 'No AI is chosen for new projects.',
  tried: (when: string) => `Tried out ${when}, and it answered.`,
  untried: 'Not tried out.',
};

const zh: typeof en = {
  menu: '選單',
  openMenu: '打開選單',
  closeMenu: '關上選單',
  narrow: '收合選單',
  widen: '展開選單',
  allProjects: '所有專案',
  whereYouAre: '目前位置',
  project: '專案',
  settings: '設定',
  order: '訂單',
  notThere: '這裡已經沒有它了',
  add: '新增專案',
  notRead: '讀不到這一頁的內容',
  stale: '畫面上是之前的內容，最新的讀不到：',
  broke: '這一頁出錯了，顯示不出來',
  brokeHow: '你的訂單沒有受影響。重新整理這一頁，或在終端機裡看：',
  inLanguage: '訂單標題和 AI 的問題現在只有英文。要讓 AI 以後一起附上中文嗎？隨時可以看原文。',
  inLanguageYes: '附上中文',
  inLanguageNo: '不用',
  projects: '專案',
  dark: '深色模式',
  language: 'English',
  machine: '這台機器',
  running: '服務執行中',
  lost: '連不上服務',
  toFix: (n) => `有 ${n} 件事要處理`,
  synced: '已同步',
  loading: '讀取中…',
  count: (n) => `${n} 個專案`,
  sum: (orders, working, waiting) => `共 ${orders} 張訂單，${working} 張進行中，${waiting === 0 ? '沒有一張在等你' : `${waiting} 張等你`}`,
  stands: { waiting: '等你處理', working: '進行中', succeeded: '已完成', failed: '失敗', cancelled: '已取消' },
  gone: '資料夾不見了',
  goneWhy: '這個專案的資料夾被移走、改名或刪掉了，訂單還留著。',
  noAgent: '還沒選 AI',
  request: (place) => (place === '' ? '推到遠端的分支' : place === 'Bitbucket' ? '推分支到 Bitbucket' : `在 ${place} 開合併請求`),
  branch: '放在這裡的分支',
  directory: '直接寫進資料夾',
  last: (when) => `最近一張訂單，${when}`,
  of: (n) => `共 ${n} 張`,
  none: '還沒有訂單',
  first: '在這個資料夾打開 Claude Code 或 Codex CLI，說出你要做的事，並請它用 Vigivela 下單。',
  noProject: '還沒有專案',
  noProjectHow: '在終端機進到專案的資料夾，執行這個指令。它會問幾個問題，每一題都有建議的答案。',
  setup: '這台機器還沒設定過',
  setupHow: '在終端機執行一次就好。它會問要用哪個 AI，並帶你登入。',
  copy: '複製',
  copied: '已複製',
  locked: '請從終端機打開這一頁',
  lockedHow: '只有你自己放行的瀏覽器才看得到你的專案。執行這個指令就會放行。服務重新啟動之後，要再執行一次。',
  used: '你打開的網址已經用過，或超過十分鐘了。',
  lostHow: '服務沒有在執行，畫面上是之前的內容。執行任何一個指令都會再啟動它：',
  machineHow: '訂單要在這台機器上執行，需要下面這些。這一頁只負責看，要處理的事在終端機做。',
  ready: '訂單可以執行',
  notReady: '訂單還不能執行',
  again: '再檢查一次',
  looking: '檢查中…',
  said: '服務的原文',
  groups: { wall: '隔離', agents: 'AI', notice: '通知你', service: '服務和這一頁' },
  chosen: (agent, model) => `新專案由 ${agent}${model === null ? ' ' : `（${model}）`}來做。`,
  chosenNone: '還沒選新專案要用哪個 AI。',
  tried: (when) => `${when}試跑過，有正常回答。`,
  untried: '還沒試跑過。',
};

export type Words = typeof en;
export const WORDS: Record<Language, Words> = { en, zh };

// Who pays, as the service names it (`subscription:max`, `api_key:NAME`).
function payer(source: string): string {
  const [kind, name = ''] = [source.split(':', 1)[0] ?? '', source.slice(source.indexOf(':') + 1)];
  if (kind === 'subscription') return `你的 ${name.charAt(0).toUpperCase()}${name.slice(1)} 訂閱`;
  return kind === 'api_key' ? `API 金鑰（${name}）` : '還不知道由誰';
}

// The same as a part of a sentence in either language.
export function payerSaid(source: string, language: Language): string {
  if (language === 'zh') return payer(source);
  const [kind, name = ''] = [source.split(':', 1)[0] ?? '', source.slice(source.indexOf(':') + 1)];
  return kind === 'subscription' ? `your ${name.charAt(0).toUpperCase()}${name.slice(1)} plan` : kind === 'api_key' ? `an API key (${name})` : source;
}

type Facts = Record<string, string>;
// The time of a fact, said the page's way.
type When = (at: string) => string;

export const FINDINGS_ZH: Record<MachineFinding, (f: Facts, when: When) => string> = {
  service_runs: (f) => `服務正在執行（${f.version} 版）。`,
  wall_on: () => 'AI 做事時被關在隔離的環境裡，只碰得到它該碰的檔案。',
  wall_off: () => '隔離被關掉了，所以每張訂單的每個決定都要你自己來。要打開它，啟動服務時就不要設 VIGIVELA_WALL=off。',
  wall_missing: () => '建不起隔離的環境，所以服務不會啟動任何 AI，也不會執行檢查。先照下面的原文把缺的裝好，再執行這個指令。',
  ant_sign_in: () => '隔離關掉時，Claude Code 自己的登入失效後會改用 ant 的登入，費用算在那個組織上。',
  test_executor: () => '服務用的是測試用的 AI，不會做真的工作。',
  agent_ready: (f) => `${f.agent} ${f.version} 可以用，費用由${payer(f.payer ?? '')}付。`,
  agent_missing: (f) => `這台機器上找不到 ${f.agent}。要用它的話，先把它裝起來。`,
  agent_login: (f) => `${f.agent} 還沒登入。`,
  agent_unusable: (f) => `${f.agent} 現在不能用。`,
  agent_walled_out: (f) => `${f.agent} 在隔離的環境裡不能用。`,
  login_place: () => 'Vigivela 放 Claude Code 登入資料的地方不能用。',
  login_missing: () => 'Vigivela 還沒有自己的 Claude Code 登入。',
  login_held: () => 'Claude Code 的登入更新時出了狀況，用訂閱的工作先停著，等你決定。',
  credits: () => '用訂閱付費時，超過額度後可能會改扣你帳號裡的加購額度。不想這樣，就在 Claude 的設定裡關掉。',
  checks_not_given: () => '上一張訂單裡，AI 沒辦法自己先試做出來的東西。服務還是會檢查，只是有問題會晚一點才發現。',
  model_api_ready: (f) => `直接呼叫模型的方式可以用，費用由${payer(f.payer ?? '')}付。`,
  model_api_no_key: () => '直接呼叫模型的方式還沒有金鑰。只用 Claude Code 或 Codex CLI 的話，不用理它。',
  model_api_key_lost: () => '直接呼叫模型要用的金鑰讀不到。',
  model_api_unusable: () => '直接呼叫模型的方式現在不能用。',
  notify_none: () => '訂單等你的時候，不會有任何東西通知你。這一頁開著就看得到。想收到通知，要先準備一個通知程式，做法在 README。',
  notify_gone: (f) => `找不到通知程式 ${f.program}，所以訂單等你時不會通知。把它放回去，或改用另一個。`,
  notify_tried: (f, when) => `訂單等你時由 ${f.program} 通知。設定時（${when(f.at ?? '')}）試過，之後還沒有訂單等過你。`,
  notify_sent: (f, when) => `訂單等你時由 ${f.program} 通知。最近一次：${when(f.at ?? '')}。`,
  notify_failed: (f, when) => `${f.program} 上一次通知失敗了（${when(f.at ?? '')}）。`,
  page_open: (f) => `這一頁在 ${f.address}，只有這台機器打得開。`,
  page_off: () => '這一頁被關掉了。',
  page_closed: (f) => `這一頁打不開。${f.port ? `連接埠 ${f.port} 有問題。` : '啟動服務時設定的連接埠不對。'}`,
};

// The command that puts a finding right, where one does. Not for a page that is closed: nobody reads this then.
export const COMMANDS: Partial<Record<MachineFinding, (f: Facts) => string>> = {
  wall_missing: () => 'vigivela setup',
  agent_login: () => 'vigivela login',
  login_missing: () => 'vigivela login',
  login_place: () => 'vigivela login',
  login_held: () => 'vigivela setup',
  notify_failed: (f) => `vigivela setup --notify ${f.program?.replace(/^vigivela-notify-/, '')}`,
};

// How long ago, in the words of the language.
export function since(at: string, language: Language, now = Date.now()): string {
  const seconds = (Date.parse(at) - now) / 1000;
  if (!Number.isFinite(seconds)) return at;
  const said = new Intl.RelativeTimeFormat(language === 'zh' ? 'zh-Hant-TW' : 'en', { numeric: 'auto' });
  for (const [unit, size] of [['year', 31_536_000], ['month', 2_592_000], ['week', 604_800], ['day', 86_400], ['hour', 3_600], ['minute', 60]] as const) {
    if (Math.abs(seconds) >= size) return said.format(Math.round(seconds / size), unit);
  }
  return language === 'zh' ? '剛剛' : 'just now';
}

// The AIs by the names their makers give them.
export const AGENTS: Record<string, string> = { 'claude-code': 'Claude Code', 'codex-cli': 'Codex CLI', 'model-api': 'Model API' };
