// Whether a command that the evaluator ran started something of the work, or only printed files. The evaluator says of each
// pass which it was; the service takes "ran" only where a run bears it out (src/engine/judging.ts). It reads the words of
// the command and no more, so it errs: a program it does not know counts as started, and the evaluator's word stands.
import { basename } from 'node:path';

// Programs that show what is there, and what a shell does around them. Git shows history and runs nothing of the project.
const READERS = new Set(
  [
    'cat tac nl head tail less more bat sed awk gawk mawk cut tr sort uniq comm paste fold column jq yq',
    'grep egrep fgrep rg ag ls tree find fd stat file wc diff cmp od xxd hexdump strings',
    'sha256sum sha1sum md5sum shasum basename dirname realpath readlink pwd which type date git',
    'echo printf test [ [[ true false : cd set unset export read local return exit shift sleep tee',
  ].flatMap((words) => words.split(' ')),
);
// Words before the program itself.
const AROUND = new Set(['if', 'then', 'else', 'elif', 'fi', 'while', 'until', 'do', 'done', 'case', 'esac', '{', '}', '!', 'env', 'command', 'exec', 'time', 'nice', 'timeout', 'xargs']);
const SHELLS = new Set(['sh', 'bash', 'dash', 'zsh', 'ksh']);

function startsSomething(words: readonly string[]): boolean {
  // `for f in a b c`: names, and no program.
  if (words[0] === 'for') return false;
  const at = words.findIndex((word) => !AROUND.has(basename(word)) && !/^\w+=/.test(word) && !word.startsWith('-') && !/^\d+[smh]?$/.test(word));
  const program = words[at];
  if (program === undefined) return false;
  const name = basename(program);
  if (!SHELLS.has(name)) return !READERS.has(name);
  const rest = words.slice(at + 1);
  const script = rest.findIndex((word) => /^-[a-z]*c[a-z]*$/.test(word));
  // A shell with a file to run runs that file.
  return script === -1 ? rest.some((word) => !word.startsWith('-')) : scriptStarts(rest[script + 1] ?? '');
}

// What is quoted is an argument, whatever it holds.
const scriptStarts = (script: string): boolean =>
  script
    .replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, ' quoted ')
    .replace(/\d?>&\d|&>/g, ' ')
    .split(/&&|\|\||[;|&\n()]/)
    .some((part) => startsSomething(part.trim().split(/\s+/).filter((word) => word !== '')));

export const startsWork = (argv: readonly string[]): boolean => startsSomething(argv);
