import { join } from 'node:path';
import { createInterface, type Interface } from 'node:readline';
import type { InitPreview } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { numberedSources, plain, preview as formatPreview } from './format.ts';

export interface InitChoices {
  exclude: string[];
  add: string[];
}

// readline emits every buffered line at once and drops lines that arrive while
// no question is pending, so typed-ahead or pasted answers would be lost. Queue
// them instead. Resolves null once input ends (Ctrl+D).
function lineReader(rl: Interface): (prompt: string) => Promise<string | null> {
  const queue: string[] = [];
  let pending: ((line: string | null) => void) | undefined;
  let closed = false;
  rl.on('line', (line) => {
    if (pending) {
      const resolve = pending;
      pending = undefined;
      resolve(line);
    } else {
      queue.push(line);
    }
  });
  rl.on('close', () => {
    closed = true;
    pending?.(null);
    pending = undefined;
  });
  return (prompt) => {
    rl.setPrompt(plain(prompt));
    rl.prompt();
    const next = queue.shift();
    if (next !== undefined) return Promise.resolve(next);
    if (closed) return Promise.resolve(null);
    return new Promise((resolve) => {
      pending = resolve;
    });
  };
}

// The numbers of a list of `count` that are left out by an answer: single ones and ranges (2 5-9), or with "only" in front
// all but those.
export function numbersLeftOut(answer: string, count: number): number[] {
  const words = answer.split(/[\s,]+/).filter(Boolean);
  const only = /^only$/i.test(words[0] ?? '');
  if (only) words.shift();
  if (only && words.length === 0) throw new VigivelaError('usage', '"only" needs the numbers to keep.');
  const named = new Set<number>();
  for (const word of words) {
    const [, first = '', last = first] = /^(\d+)(?:-(\d+))?$/.exec(word) ?? [];
    const [from, to] = [Number(first), Number(last)];
    if (first === '' || from < 1 || to > count || from > to) throw new VigivelaError('usage', `"${word}" is not a number from the list.`);
    for (let n = from; n <= to; n += 1) named.add(n);
  }
  return Array.from({ length: count }, (_, i) => i + 1).filter((n) => named.has(n) !== only);
}

// Let a person review what init found: leave sources out by number, add paths,
// then confirm. Returns null when they decline or end the input.
export async function reviewSources(preview: InitPreview): Promise<InitChoices | null> {
  process.stdout.write(`${plain(formatPreview(preview))}\n\n`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = lineReader(rl);
  try {
    const sources = numberedSources(preview.toSave);
    const exclude: string[] = [];
    if (sources.length > 0) {
      const answer = await ask('Numbers to leave out, such as 2 5-9, or "only 3 7" to keep just those (Enter keeps all): ');
      if (answer === null) return null;
      const out = new Set(numbersLeftOut(answer, sources.length));
      // Absolute, so the service resolves it the same way from any subdirectory.
      exclude.push(...sources.filter((_, i) => out.has(i + 1)).map((source) => join(preview.root, source.path)));
    }

    const add: string[] = [];
    for (;;) {
      const line = await ask('Path of a source to add (Enter to finish): ');
      if (line === null) return null;
      if (line.trim() === '') break;
      add.push(line.trim());
    }

    const confirm = await ask(`Use these sources for the project ${preview.root}? [Y/n] `);
    if (confirm === null) return null;
    const answer = confirm.trim().toLowerCase();
    if (answer !== '' && answer !== 'y' && answer !== 'yes') return null;
    return { exclude, add };
  } finally {
    rl.close();
  }
}

// Show the decision a person is about to make on an order and ask once.
// Returns true only on an explicit yes.
export async function confirmDecision(summary: string, question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  try {
    process.stdout.write(`${plain(summary)}\n`);
    const answer = await lineReader(rl)(`${question} [y/N] `);
    return answer !== null && /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

// One line from the terminal after a question; null when the person ends the input (Ctrl+D) or interrupts (Ctrl+C).
// Each question has a reader of its own: what is typed ahead stays in the terminal until the next question reads it.
export async function ask(question: string): Promise<string | null> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl.on('SIGINT', () => rl.close());
  try {
    return await lineReader(rl)(question);
  } finally {
    rl.close();
  }
}

// Several lines after a question, ended by an empty one, so that an answer to more than one point fits. An answer that is
// empty is asked for again; null when the input ends before there is one.
export async function askLines(question: string): Promise<string | null> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl.on('SIGINT', () => rl.close());
  const next = lineReader(rl);
  const lines: string[] = [];
  try {
    for (;;) {
      const line = await next(lines.length === 0 ? question : '');
      const text = lines.join('\n').trim();
      if (line === null) return text === '' ? null : text;
      if (line.trim() === '' && text !== '') return text;
      if (line.trim() !== '') lines.push(line);
    }
  } finally {
    rl.close();
  }
}

// A question with a yes or a no for an answer; Enter takes the default. Null when the input ends.
export async function yesNo(question: string, defaultYes: boolean): Promise<boolean | null> {
  for (;;) {
    const answer = await ask(question);
    if (answer === null) return null;
    const word = answer.trim().toLowerCase();
    if (word === '') return defaultYes;
    if (word === 'y' || word === 'yes') return true;
    if (word === 'n' || word === 'no') return false;
    process.stdout.write('Answer y or n.\n');
  }
}
