// The questions of `vigivela init` about where finished orders go and how the project's page starts. Each has an answer
// proposed, and Enter takes it. Nothing is saved here: the answers go to the service with the rest.
import type { HostingService, InitOffer, ProgramFound } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { guessedService } from '../core/hosting.ts';
import type { InitParams } from '../core/protocol.ts';
import { placeWord, requestWord } from '../core/words.ts';
import { plain } from './format.ts';
import { ask, yesNo } from './interactive.ts';

export type WhereAnswers = Pick<InitParams, 'deliver' | 'mainLine' | 'remote' | 'service' | 'makeRepository' | 'page' | 'with'>;

export interface WhereOption {
  text: string;
  answers: Pick<WhereAnswers, 'deliver' | 'remote' | 'service'>;
  // The host of a service that has to be asked for.
  unknown?: string;
}

const out = (text = ''): void => void process.stdout.write(`${plain(text)}\n`);

// What can be chosen where the project lies in a repository, and which of it is proposed: what was chosen before, else
// the remote the main line follows, else this machine. Pure.
export function whereOptions(offer: InitOffer, mainLine: string): { options: WhereOption[]; proposed: number } {
  const { delivery } = offer;
  const options: WhereOption[] = offer.remotes.map((r) => {
    const former = delivery?.way === 'request' && delivery.remote.name === r.name && delivery.remote.host === r.host ? delivery.remote.service : null;
    const service = r.service ?? former;
    const place = service === null ? (r.host ?? r.name) : placeWord({ ...r, service });
    return {
      text: `${place}${r.path === null ? '' : `, ${r.path}`}: each order becomes a ${requestWord(service ?? 'other')} into ${mainLine}, which you merge there (${r.name})`,
      answers: { deliver: 'request', remote: r.name, service },
      ...(service === null ? { unknown: r.host ?? r.name } : {}),
    };
  });
  options.push(
    { text: `this machine: each order becomes a git branch, which you take into ${mainLine}`, answers: { deliver: 'branch', remote: null, service: null } },
    { text: 'straight into this directory while it is worked on, with no branch; you are asked before each order', answers: { deliver: 'directory', remote: null, service: null } },
  );
  const chosen = delivery === null ? -1 : options.findIndex((o) => o.answers.deliver === delivery.way && (delivery.way !== 'request' || o.answers.remote === delivery.remote.name));
  return { options, proposed: Math.max(chosen, 0) };
}

// The program that would make the requests of the place chosen, where `init` looked for one and nothing was chosen for that remote before.
export function programFor(offer: InitOffer, remote: string | null, service: HostingService | null): ProgramFound | null {
  if (service !== 'github' && service !== 'gitlab') return null;
  if (offer.delivery?.way === 'request' && offer.delivery.remote.name === remote) return null;
  return offer.programs?.find((p) => p.remote === remote && p.name === (service === 'github' ? 'gh' : 'glab')) ?? null;
}

// What a program adds to git alone, said before the choice.
const adds = (name: ProgramFound['name']): string =>
  name === 'gh'
    ? 'opens each pull request itself (with git alone you send it from a page that is filled in already), notices one that was closed there, and closes that of a cancelled order'
    : 'notices a merge request that was closed there, and closes that of a cancelled order (git alone opens them by the push)';

// What is said of a program that cannot be used now: what it would add, that git does without, and what puts it there.
export function programAdvice(found: ProgramFound): string[] {
  const { name } = found;
  return [
    `With ${name}, Vigivela ${adds(name)}. It works without: going on with git.`,
    found.state === 'login'
      ? `To use ${name}, log in (${found.login}), then: vigivela config delivery ${name}`
      : found.state === 'missing'
        ? `To install ${name}: ${found.install}, then: vigivela config delivery ${name}`
        : `${name} is here and did not do what is needed: ${found.detail ?? 'it gave no reason'}`,
  ];
}

// A number from a list; Enter takes the proposed one, where there is one. Null when the input ends.
async function choose(options: readonly string[], proposed: number | null): Promise<number | null> {
  options.forEach((text, i) => out(`  ${i + 1}. ${text}`));
  for (;;) {
    const answer = await ask(proposed === null ? 'Number: ' : `Number (Enter takes ${proposed + 1}): `);
    if (answer === null) return null;
    const word = answer.trim();
    if (word === '' && proposed !== null) return proposed;
    if (/^[1-9][0-9]?$/.test(word) && Number(word) <= options.length) return Number(word) - 1;
    out(`Type a number from 1 to ${options.length}.`);
  }
}

const SERVICES: [HostingService, string][] = [
  ['github', 'GitHub'],
  ['gitlab', 'GitLab'],
  ['other', 'another one'],
];

// What there is to choose from with another branch as the main line.
export type LookWith = (mainLine: string) => Promise<InitOffer | undefined>;

// Which branch is the main line, asked where the owner is on another one than was found: which of them is right cannot
// be known, so none is proposed until one was chosen. Returns what there is to choose from with it.
async function askMainLine(offer: InitOffer, lookWith: LookWith): Promise<InitOffer | null> {
  const { repository, delivery, otherBranch: on } = offer;
  if (repository.status !== 'ok' || !on) return offer;
  const { mainLine } = repository;
  const before = delivery !== null && delivery.way !== 'directory' && delivery.mainLine === mainLine;
  const more = on.commits === 0 ? 'nothing' : `${on.commits} commit${on.commits === 1 ? '' : 's'}`;
  for (;;) {
    out('\nWhich branch do orders start from, and go into?');
    const chosen = await choose([`${mainLine}${before ? ', as you chose before' : ''}`, `${on.name}, where you are now: ${more} that ${mainLine} does not have`, 'another one'], before ? 0 : null);
    if (chosen === null) return null;
    if (chosen === 0) return offer;
    const name = chosen === 1 ? on.name : (await ask('Its name: '))?.trim();
    if (name === undefined) return null;
    if (name === mainLine) return offer;
    try {
      const found = name === '' ? undefined : await lookWith(name);
      if (found?.repository.status === 'ok') return found;
      if (found?.repository.status === 'unusable') out(found.repository.reason);
    } catch (error) {
      // A text that can be no branch's name.
      if (!(error instanceof VigivelaError) || error.code !== 'invalid_request') throw error;
      out(error.message);
    }
  }
}

async function askWhere(first: InitOffer, lookWith: LookWith): Promise<Omit<WhereAnswers, 'page'> | null> {
  const offer = await askMainLine(first, lookWith);
  if (offer === null) return null;
  const { repository } = offer;
  const answers: Omit<WhereAnswers, 'page'> = { deliver: null, mainLine: null, remote: null, service: null, makeRepository: false, with: null };
  if (repository.status === 'unusable') {
    out(`\nOrders of this project cannot have a git branch of their own now: ${repository.reason}`);
    out(offer.delivery === null || offer.delivery.way === 'directory' ? 'So results go straight into this directory, and you are asked before each order. Run vigivela init again once that is put right.' : 'Where results go stays as you chose it; orders wait until that is put right.');
    return answers;
  }
  if (repository.status !== 'ok') {
    out(repository.status === 'none' ? '\nThis directory is not in a git repository.' : '\nThe git repository here has no commit yet.');
    out('With one, each order is worked on beside your files, and they stay as they are until you take the result in.');
    const yes = await yesNo(repository.status === 'none' ? 'Make one here, with what is here now as its first commit? [Y/n] ' : 'Make the first commit, with what is here now? [Y/n] ', offer.delivery?.way !== 'directory');
    if (yes === null) return null;
    return { ...answers, deliver: yes ? 'branch' : 'directory', makeRepository: yes };
  }
  out('\nWhere do finished orders go?');
  const { options, proposed } = whereOptions(offer, repository.mainLine);
  const chosen = await choose(options.map((o) => o.text), proposed);
  const option = chosen === null ? undefined : options[chosen];
  if (!option) return null;
  let { service } = option.answers;
  if (option.unknown !== undefined) {
    out(`\nWhich service is ${option.unknown}?`);
    const guess = guessedService(option.unknown);
    const at = await choose(SERVICES.map(([, name]) => name), SERVICES.findIndex(([name]) => name === guess));
    if (at === null) return null;
    service = SERVICES[at]?.[0] ?? 'other';
  }
  const found = option.answers.deliver === 'request' ? programFor(offer, option.answers.remote, service) : null;
  let program: WhereAnswers['with'] = null;
  if (found?.state === 'ready') {
    out(`\n${found.name} is installed and logged in here. With it, Vigivela ${adds(found.name)}.`);
    const yes = await yesNo(`Make the requests with ${found.name}? Without it, git alone does. [Y/n] `, true);
    if (yes === null) return null;
    program = yes ? found.name : 'git';
  } else if (found) {
    out();
    for (const line of programAdvice(found)) out(line);
  }
  return { ...answers, ...option.answers, service, mainLine: option.answers.deliver === 'directory' ? null : repository.mainLine, with: program };
}

async function askPage(offer: InitOffer): Promise<string | null | undefined> {
  const proposed = offer.page ?? offer.pageFound ?? '';
  out('\nWhich command starts the page of this project, so that you can look at a result?');
  const others = (offer.pagesFound ?? []).filter((command) => command !== proposed);
  if (others.length > 0) out(`  Found${proposed === '' ? '' : ' beside the one proposed'}: ${others.join('; ')}`);
  const answer = await ask(proposed === '' ? '  Command (Enter: it has no page): ' : `  Command (Enter takes "${proposed}"; none: it has no page): `);
  if (answer === null) return undefined;
  const word = answer.trim();
  return word === '' ? proposed || 'none' : word;
}

// `given`: what the owner said in flags, which is not asked for again. Null when the input ends: nothing is to be saved.
export async function askInit(offer: InitOffer, given: WhereAnswers, lookWith: LookWith): Promise<WhereAnswers | null> {
  const where = given.deliver === null ? await askWhere(offer, lookWith) : given;
  if (where === null) return null;
  // Without a branch of its own there is no result to look at beside the project itself.
  const ownBranch = (where.deliver ?? offer.delivery?.way ?? 'directory') !== 'directory';
  const page = given.page ?? (ownBranch ? await askPage(offer) : null);
  return page === undefined ? null : { ...where, page };
}

