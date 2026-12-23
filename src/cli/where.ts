// The questions of `vigivela init` about where finished orders go and how the project's page starts. Each has an answer
// proposed, and Enter takes it. Nothing is saved here: the answers go to the service with the rest.
import type { HostingService, InitOffer } from '../core/contracts.ts';
import type { InitParams } from '../core/protocol.ts';
import { placeWord, requestWord } from '../core/words.ts';
import { plain } from './format.ts';
import { ask, yesNo } from './interactive.ts';

export type WhereAnswers = Pick<InitParams, 'deliver' | 'mainLine' | 'remote' | 'service' | 'makeRepository' | 'page'>;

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

export const guessedService = (host: string): HostingService => (/gitlab/i.test(host) ? 'gitlab' : /github|\bghe\b/i.test(host) ? 'github' : 'other');

// A number from a list; Enter takes the proposed one. Null when the input ends.
async function choose(options: readonly string[], proposed: number): Promise<number | null> {
  options.forEach((text, i) => out(`  ${i + 1}. ${text}`));
  for (;;) {
    const answer = await ask(`Number (Enter takes ${proposed + 1}): `);
    if (answer === null) return null;
    const word = answer.trim();
    if (word === '') return proposed;
    if (/^[1-9][0-9]?$/.test(word) && Number(word) <= options.length) return Number(word) - 1;
    out(`Type a number from 1 to ${options.length}.`);
  }
}

const SERVICES: [HostingService, string][] = [
  ['github', 'GitHub'],
  ['gitlab', 'GitLab'],
  ['other', 'another one'],
];

async function askWhere(offer: InitOffer): Promise<Omit<WhereAnswers, 'page'> | null> {
  const { repository } = offer;
  const answers: Omit<WhereAnswers, 'page'> = { deliver: null, mainLine: null, remote: null, service: null, makeRepository: false };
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
  return { ...answers, ...option.answers, service, mainLine: option.answers.deliver === 'directory' ? null : repository.mainLine };
}

async function askPage(offer: InitOffer): Promise<string | null | undefined> {
  const proposed = offer.page ?? offer.pageFound ?? '';
  out('\nWhich command starts the page of this project, so that you can look at a result?');
  const answer = await ask(proposed === '' ? '  Command (Enter: it has no page): ' : `  Command (Enter takes "${proposed}"; none: it has no page): `);
  if (answer === null) return undefined;
  const word = answer.trim();
  return word === '' ? proposed || 'none' : word;
}

// `given`: what the owner said in flags, which is not asked for again. Null when the input ends: nothing is to be saved.
export async function askInit(offer: InitOffer, given: WhereAnswers): Promise<WhereAnswers | null> {
  const where = given.deliver === null ? await askWhere(offer) : given;
  if (where === null) return null;
  // Without a branch of its own there is no result to look at beside the project itself.
  const ownBranch = (where.deliver ?? offer.delivery?.way ?? 'directory') !== 'directory';
  const page = given.page ?? (ownBranch ? await askPage(offer) : null);
  return page === undefined ? null : { ...where, page };
}

