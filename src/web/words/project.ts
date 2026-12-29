// The words of the page of one project, and of the open orders on a project's card. Stages and causes: standing.ts.
import type { Language } from '../words.ts';

const en = {
  orders: 'Orders',
  search: 'Search orders',
  filter: 'Filter by state',
  all: 'all',
  noHit: 'No order matches.',
  clear: 'Clear filter and search',
  series: (title: string, place: number, of: number) => `${title}, ${place} of ${of}`,
  after: (titles: string[]) => `begins after ${titles.map((title) => `“${title}”`).join(', ')}`,
  goesOn: (when: string) => `goes on by itself at ${when}`,
  reviewed: (passed: number, total: number) => `reviewed ${passed} of ${total}`,
  tokens: (said: string) => `${said} tokens`,
  stages: 'Stages',
  noOrders: 'This project has no order yet',
  steps: (folder: string) => [`Open Claude Code or Codex CLI in ${folder}`, 'Say what you want done', 'Ask it to place the order with Vigivela'],
  removed: 'This project was removed, or was never registered here.',
  toAll: 'Go to all projects',
  openOrders: 'Open orders',
  moreOpen: (n: number) => `${n} more open`,
  waited: (time: string) => `waiting for ${time}`,
  atStep: (time: string) => `${time} at this step`,
  onHold: (why: string, time: string) => `${why}, ${time}`,
};

const zh: typeof en = {
  orders: '訂單',
  search: '搜尋訂單',
  filter: '依狀態篩選',
  all: '全部',
  noHit: '沒有符合的訂單。',
  clear: '清除篩選和搜尋',
  series: (title, place, of) => `${title}，第 ${place} 張，共 ${of} 張`,
  after: (titles) => `排在${titles.map((title) => `「${title}」`).join('')}之後`,
  goesOn: (when) => `${when} 會自己繼續`,
  reviewed: (passed, total) => `驗收 ${passed}/${total}`,
  tokens: (said) => `${said} token`,
  stages: '步驟',
  noOrders: '這個專案還沒有訂單',
  steps: (folder) => [`在 ${folder} 打開 Claude Code 或 Codex CLI`, '說出你要做的事', '請它用 Vigivela 下單'],
  removed: '這個專案已經移除，或從來沒有在這裡登記過。',
  toAll: '回到所有專案',
  openOrders: '還沒完成的訂單',
  moreOpen: (n) => `還有 ${n} 張沒結束`,
  waited: (time) => `等了 ${time}`,
  atStep: (time) => `這一步做了 ${time}`,
  onHold: (why, time) => `${why}，已經 ${time}`,
};

export const PROJECT_WORDS: Record<Language, typeof en> = { en, zh };
