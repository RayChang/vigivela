// Commands that run something of the project by its name: a script of `package.json`, a target of make or just. The name is
// no path, and what it stands for is a text in a file of the project.

export interface ScriptCall {
  manager: 'npm' | 'pnpm' | 'yarn' | 'bun';
  name: string;
  // The line says nothing else: no option, no argument.
  plain: boolean;
}

const WITH_VALUE = new Set(['--filter', '-F', '--workspace', '-w', '-C', '--cwd', '--dir', '--prefix']);

// Which of `words` names what is run, after the program; null where none does.
function nameAt(words: readonly string[]): { at: number; ran: boolean } | null {
  let ran = false;
  for (let i = 0; i < words.length; i++) {
    const word = words[i] as string;
    if (word === 'run' && !ran) ran = true;
    else if (word.startsWith('-')) i += WITH_VALUE.has(word) ? 1 : 0;
    else return { at: i, ran };
  }
  return null;
}

const isManager = (program: string | undefined): program is ScriptCall['manager'] => program === 'npm' || program === 'pnpm' || program === 'yarn' || program === 'bun';

// The script of `package.json` that a command runs, or null.
export function scriptOf(run: readonly string[]): ScriptCall | null {
  const [manager, ...words] = run;
  if (!isManager(manager)) return null;
  const found = nameAt(words);
  const word = found === null ? undefined : words[found.at];
  if (found === null || word === undefined || !/^[\w:.-]+$/.test(word)) return null;
  const name = manager === 'npm' && !found.ran && word === 't' ? 'test' : word;
  // Without `run`, npm knows only a few scripts by name, and `bun test` is Bun's own.
  if (!found.ran && ((manager === 'npm' && name !== 'test') || (manager === 'bun' && (name === 'test' || name === 'build')))) return null;
  return { manager, name, plain: words.length === (found.ran ? 2 : 1) };
}

// The words of a command that are names of scripts, targets or subcommands, by their place in it. One with a slash or a
// dot may be a file all the same (`bun run tools/check.ts`), and is not among them.
export function nameWords(run: readonly string[]): ReadonlySet<number> {
  const [program, ...words] = run;
  const isName = (word: string | undefined): boolean => word !== undefined && /^[\w:-]+$/.test(word);
  if (isManager(program)) {
    const found = nameAt(words);
    return new Set(found !== null && isName(words[found.at]) ? [found.at + 1] : []);
  }
  if (program === 'make' || program === 'just') return new Set(words.flatMap((word, i) => (isName(word) && !word.startsWith('-') ? [i + 1] : [])));
  return new Set();
}
