// Words a person reads for what the records hold: the service's sentences and the command line use the same ones.
import { WORK_EFFORTS, type HowFar, type WorkEffort } from './contracts.ts';
import type { Brief, ChangedScript, DashboardView, HostingService, OrderView, ProjectRemote, StalePackages, ModelNotToBeHad, TestsOfResult, WorkKind, WorkedBy, LargeWork, IdleSwitch } from './contracts.ts';

// An executor by the name a person knows it by. Where a person is to type the name, it stays as it is stored.
export const executorName = (executor: string): string => (executor === 'claude-code' ? 'Claude Code' : executor === 'model-api' ? 'the model API' : executor === 'codex-cli' ? 'Codex CLI' : executor);

// What a request is called at a service, and that place itself, by the name its owner knows it by.
export const requestWord = (service: HostingService): string => (service === 'github' ? 'pull request' : service === 'gitlab' ? 'merge request' : 'request');
// The line of vigivela status it stands on; "request" there is what the owner asked for.
export const requestLabel = (service: HostingService): string => (service === 'github' ? 'pull request' : 'merge request');
export const placeWord = (remote: Pick<ProjectRemote, 'name' | 'host' | 'service'>): string =>
  remote.service === 'github' ? 'GitHub' : remote.service === 'gitlab' ? 'GitLab' : (remote.host ?? remote.name);

export const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

// A language by its tag, as an English sentence names it: zh-TW is "Chinese (Taiwan)". The tag itself where it has no name.
export const languageName = (tag: string): string => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language', languageDisplay: 'standard' }).of(tag) ?? tag;
  } catch {
    return tag;
  }
};

// When something started, as the time of day in UTC (as every time of a status is) and how long ago that was.
export function startedWords(startedAt: string, now: string): string {
  const minutes = Math.floor((Date.parse(now) - Date.parse(startedAt)) / 60_000);
  const ago = minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)} h ${minutes % 60} min ago`;
  return `started ${new Date(startedAt).toISOString().slice(11, 16)} UTC, ${ago}`;
}

// Whether an order waits for its owner: it is open and the next step is theirs. A closed order names the person too
// (its report can be read), and nothing waits there.
export const waitsForOwner = (order: Pick<OrderView, 'state' | 'nextAction'>): boolean => order.state !== 'closed' && order.nextAction.actor === 'person';

// A result that passed and only waits to be merged or taken in: nothing stands still without its owner.
const READY: ReadonlySet<string> = new Set(['request_open', 'request_to_open', 'not_taken_in']);
export const isReady = (order: Pick<OrderView, 'state' | 'pendingDecision' | 'waiting'>): boolean =>
  order.state !== 'closed' && order.pendingDecision?.kind === 'take_in' && READY.has(order.waiting?.cause ?? '');

// A row of `status`: its name, padded, then its value.
export const statusRow = ([name, value]: [string, string]): string => `  ${`${name}:`.padEnd(15)}${value}`;

// The brief of a pending decision as rows of `status`: what was tried, each command, and the one the rules recommend.
// The journal keeps them as `status` prints them when a person decides (src/service/decisions.ts).
export function briefRows(brief: Brief | undefined): [string, string][] {
  if (!brief) return [];
  return [
    ...brief.tried.map((t): [string, string] => ['tried', `rung ${t.rung}: ${t.what}`]),
    ...brief.options.map((o): [string, string] => ['option', `${o.run}  (${o.does})`]),
    ['recommended', `${brief.recommended ?? 'none'}: ${brief.why}`],
  ];
}

// The program of the owner's that is told when an order waits for them, by the name they gave.
export const notifyProgram = (name: string): string => `vigivela-notify-${name}`;

// Why a test of the project is not among its checks, by what came of trying it.
const NOT_RUN: Record<'en' | 'zh', Record<TestsOfResult['notRun'][number]['why'], string>> = {
  en: {
    program: 'a program it needs was not found',
    version: 'a program it needs was there in another version',
    packages: 'the packages installed were not those of the lock file',
    time: 'it did not end in time',
    no_tests: 'it ended without a fault and ran no test',
    machine: 'something it needs was missing on the machine',
    project: 'it ran and did not pass',
  },
  zh: {
    program: '找不到它需要的程式',
    version: '它需要的程式版本不同',
    packages: '安裝的套件和鎖定檔不一致',
    time: '沒有在時限內跑完',
    no_tests: '順利結束，但一個測試都沒有執行',
    machine: '這台機器少了它需要的東西',
    project: '跑了，但沒有通過',
  },
};

export function notToBeHadWords({ use, model }: ModelNotToBeHad, language: 'en' | 'zh'): string {
  if (use === 'stronger') return language === 'zh' ? `較強的模型 ${model} 用不了，改由平常的模型做。` : `The stronger model ${model} was not to be had, so the usual model did the work.`;
  if (use === 'lighter') return language === 'zh' ? `較輕的模型 ${model} 用不了，改由平常的模型做。` : `The lighter model ${model} was not to be had, so the usual model did the work.`;
  return language === 'zh'
    ? `指定用來規劃的模型 ${model} 用不了，改用平常的模型。`
    : `The model ${model}, named for the planning, was not to be had, so the usual model was asked instead.`;
}

// Whether the project's own tests looked at a result: the same words in the report, the request and the page. Without a stop.
export function testsWords({ ran, notRun }: TestsOfResult, language: 'en' | 'zh'): string {
  const why = notRun.map((t) => (language === 'zh' ? `${t.name}（${NOT_RUN.zh[t.why]}）` : `${t.name} (${NOT_RUN.en[t.why]})`)).join(language === 'zh' ? '；' : '; ');
  if (language === 'zh') return ran.length > 0 ? `專案自己的測試裡，這些沒有在這份成果上跑過：${why}` : `這份成果沒有跑過專案自己的任何測試或檢查${why === '' ? '' : `。上次試跑時：${why}`}`;
  return ran.length > 0 ? `Not run on this result, of the project's own tests: ${why}` : `None of the project's own tests and checks was run on this result${why === '' ? '' : `. When they were last tried: ${why}`}`;
}

// Which installed packages are not as the lock file has them, without what to do about it.
export function staleWords({ lock, count, packages }: StalePackages): string {
  const each = packages.map((p) => `${p.name}${p.in === '' ? '' : ` for ${p.in}`} is ${p.installed ?? 'not installed'}${p.installed === null ? '' : ` and not ${p.wanted}`}`);
  const more = count - packages.length;
  return `the packages installed in the project are not the ones in ${lock}: ${each.join(', ')}${more > 0 ? `, and ${more} more` : ''}`;
}

// What an order changed of the scripts that the project's checks run, one line for each.
export function changeWords({ path, name, before, after }: ChangedScript): string {
  if (name === null) return `${path} was changed`;
  const now = after === null ? 'is gone' : `is now ${JSON.stringify(after)}`;
  return `${path}, script ${name}: ${before === null ? 'is new' : `was ${JSON.stringify(before)}`}, ${before === null ? `and ${now}` : now}`;
}

// What puts the page of the service right where it is not open, or opens it where it was turned off.
export const pageRemedy = ({ status, from }: Pick<DashboardView, 'status' | 'from'>): string =>
  from === 'environment'
    ? 'VIGIVELA_DASHBOARD in the environment the service was started with says so: change it there, then vigivela service stop; the next command starts it.'
    : `To ${status === 'off' ? 'turn it on' : 'give it another port'}: vigivela config dashboard port <number>.`;

const EFFORT_WORDS: Record<WorkEffort, string> = { medium: 'medium', high: 'high', xhigh: 'extra high', max: 'max' };
const EFFORT_ZH: Record<WorkEffort, string> = { medium: '中等', high: '高', xhigh: '超高', max: '最高' };

// Of what kind the work of an order is, and who did it: the same words in the status, the report and the page.
const KIND_WORDS: Record<'en' | 'zh', Record<WorkKind['kind'], string>> = {
  en: { clear: 'simple and clear', usual: 'usual', large: 'large' },
  zh: { clear: '簡單明確', usual: '一般', large: '大型' },
};
export const kindWords = ({ kind }: WorkKind, language: 'en' | 'zh'): string => KIND_WORDS[language][kind];

// Who works a large order, told with its kind.
export function largeWords({ by, why }: LargeWork, language: 'en' | 'zh'): string {
  if (why === 'if_offered') return language === 'zh' ? '由較強的模型做，如果你的帳號有的話' : 'a stronger model does it, where your account has one';
  if (by === 'stronger') return language === 'zh' ? '由較強的模型做' : 'a stronger model does it';
  if (why === 'not_to_be_had') return language === 'zh' ? '由平常的模型做，因為較強的模型用不了' : 'the usual model does it: the stronger one was not to be had';
  if (why === 'none_above') return language === 'zh' ? '由平常的模型做，沒有更強的可用' : 'the usual model does it: there is no stronger one';
  if (why === 'unnamed') return language === 'zh' ? '由平常的模型做，因為沒有指定它是哪一個（--model），看不出哪個模型比它強' : 'the usual model does it: which one that is was not named (--model), so nothing told which is above it';
  if (why === undefined) return language === 'zh' ? '由平常的模型做' : 'the usual model does it';
  return language === 'zh' ? '由平常的模型做；可以在專案設定開啟，改由較強的模型做（--stronger-work）' : 'the usual model does it; you can allow a stronger one (--stronger-work)';
}

// What is said of a switch for another model than the usual one that does nothing as the choice stands.
export function idleWords(which: 'lighter' | 'stronger', why: IdleSwitch, model: string | null): string {
  if (why === 'none_below') return `--lighter-work does nothing with the model ${model}: there is no model below it that may do the work.`;
  if (why === 'none_above') return `--stronger-work does nothing with the model ${model}: there is none above it.`;
  if (which === 'lighter') return '--lighter-work does nothing until the usual model is named (--model): the planning has a model of its own, so nothing tells which it is.';
  return '--stronger-work cannot act until it is known which model the usual one is, since the planning has a model of its own: name it with --model. Until a call of the work has shown it, the usual model does every order.';
}

export function workedWords({ model, whose, attempts, effort }: WorkedBy, language: 'en' | 'zh'): string {
  if (language === 'zh') return `${model ?? 'AI 自己選的模型'}${whose === 'lighter' ? '（較輕的模型）' : whose === 'stronger' ? '（較強的模型）' : ''}：做了 ${attempts} 次${effort === null ? '' : `，推理強度${attempts > 1 ? '最高到' : ''}「${EFFORT_ZH[effort]}」`}`;
  return `${model ?? "the agent's own choice of model"}${whose === 'usual' ? '' : ` (a ${whose} model)`}: ${attempts} attempt${attempts === 1 ? '' : 's'}${effort === null ? '' : `, ${attempts > 1 ? 'up to ' : 'at '}${EFFORT_WORDS[effort]} effort`}`;
}

// What an owner can do where an order does not get as far as it could: accept rules that give it the rounds and do not
// stop it early, name a higher number of attempts. Where a stronger model may take over, the whole way has one step more.
const wholeWay = ({ stronger }: HowFar): number => WORK_EFFORTS.length + (stronger === undefined ? 0 : 1);
export const forMore = (reach: HowFar): { rules: boolean; attempts: boolean; whole: number } => ({
  rules: (reach.rounds !== null && reach.rounds < wholeWay(reach)) || reach.mayStopEarlier,
  attempts: reach.attempts < wholeWay(reach),
  whole: wholeWay(reach),
});

// How far an order gets with the numbers in force, and what to do for more.
export function howFarWords(reach: HowFar): string {
  const { attempts, rounds, effort, mayStopEarlier, stronger } = reach;
  const counted = `${attempts} attempt(s)${rounds === null ? '' : ` and ${rounds} round(s) of review`}`;
  const early = mayStopEarlier ? ', and it can stop before that where two reviews in a row fail the same points' : '';
  const beyond = stronger === true ? ' and after that to a stronger model' : '';
  const not = stronger === false ? ' Only a large order gets to the stronger model.' : '';
  const need = forMore(reach);
  const more = [
    ...(need.rules ? ['accept rules that let it take every step (vigivela policy)'] : []),
    ...(need.attempts ? [`name a higher number of attempts (vigivela config executor <name> --max-attempts ${need.whole} or more)`] : []),
  ];
  return `With ${counted}, an order gets up to ${EFFORT_WORDS[effort]} effort${beyond}${early}.${not}${more.length === 0 ? '' : ` For more: ${more.join(', and ')}.`}`;
}
