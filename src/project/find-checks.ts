// Which commands of a project look like its checks (`vigivela init`, `vigivela checks find`): what its CI runs on a push or
// a pull request, its scripts and targets by name, and the usual command of a tool it configures. Found by reading files
// only: nothing here runs anything, no model is asked, and every command names the place in the project it comes from.
// Words inside a script prove nothing of what it does; what protects the owner when a command is tried is the wall.
import { posix } from 'node:path';
import type { CheckKind, FoundCheck, LeftOut } from '../core/contracts.ts';
import { amongE2e, e2eByName, e2eLine, lineOf, partsIn, runIn, usualRun, type E2e } from './find-e2e.ts';
import { scriptOf } from './run-by-name.ts';

// The files as an order would find them. Paths are from the top of the repository, or of the project where it is in none.
export interface FoundIn {
  names: (dir: string) => Promise<readonly string[]>;
  text: (path: string) => Promise<string | null>;
  // Every file of the project, from its own directory.
  all: () => Promise<readonly string[]>;
  // Where the project lies below that top: '' or a relative path.
  prefix: string;
  // The programs in the project's own Python environment (`.venv/bin`), which git does not keep.
  tools: ReadonlySet<string>;
}

export interface Findings {
  found: FoundCheck[];
  leftOut: LeftOut[];
}

const MAX_FOUND = 40;
// Of end-to-end tests, which take their time, those that wait for the others.
const MAX_E2E_PARTS = 3;
const MAX_LINE_CHARS = 2_000;

const NAMES: readonly (readonly [CheckKind, RegExp])[] = [
  ['format', /^(format|fmt|prettier)[:_-]check$|^check[:_-](format|fmt)$/],
  ['lint', /^(lint|eslint|check[:_-]lint|lint[:_-]check)$|^lint[:_-][\w:-]+$/],
  ['types', /^(type-?check|check-types|types?[:_-]check|check[:_-]types?|tsc)$|^type-?check[:_-][\w:-]+$/],
  ['test', /^tests?$|^tests?[:_-][\w:-]+$/],
  ['build', /^build$/],
  ['all', /^(check|verify|validate|ci)$/],
];
// A name that is one part of a kind: `test:unit` beside `test`.
const PART = /^(tests?|lint|type-?check)[:_-](?!check$)/;
const NOT_A_CHECK = /[:_-](watch|ui|coverage|e2e|browser|update|debug|open|headed|dev|fix|write)\b/;
const INSTALL = /^(npm|pnpm|yarn|bun) (ci|install|i)\b|^yarn$|^(python3? -m )?pip3? install\b|^uv sync\b|^poetry install\b|^bundle install\b|^corepack (enable|prepare)\b|^(?:(?:npx|bunx|yarn|pnpm exec|pnpm) )?(?:--?[\w-]+ )*(?:playwright|cypress) install\b/;
// Lines that change nothing of what the ones beside them show.
const NO_MATTER = /^set [-+][a-z]+( pipefail)?$|^echo [^>`$]*$/;
const CHANGES = /(^|\s)--(remote|watch|fix|write|apply|update\w*|snapshot-update|ui)\b|\|\|\s*(true|exit 0|:)(\s|$)/;
// A test that is told to take what it sees for what it expects, and `gofmt`, which lists what is wrong and ends well.
const AGREES = /\b(?:vitest|jest|ava|test)\b[^;&|]*\s-u(\s|$)|\bgo test\b[^;&|]*\s-update\b|(^|[;&]\s*)gofmt\b/;
const QUOTED = /"(?:\\.|[^"\\])*"|'[^']*'/g;
// `|| exit 1`, with or without a word before it: a failure stays one.
const FAILS_STILL = /\|\|\s*(?:[({]\s*)?(?:(?:echo|printf)\b[^;&|]*(?:;|&&)\s*)*(?:exit [1-9]\d*|false)\b\s*;?\s*[)}]?/g;
const ENDS_WELL = /(?:;\s*(?:true|:|exit(?: 0)?|(?:echo|printf)\b[^;&|]*)|[^&]&)\s*;?\s*$/;
const NO_TEST = /no test specified/;
// These rewrite files when they are given nothing else, or only print and never fail.
const FORMATTER = /\b(cargo fmt|go fmt|gofmt|ruff format|black|isort|prettier)\b/;
const TOLD_TO_CHECK = /\s(--check|--check-only|-c|--list-different|-l)\b/;
const CI_VALUE = /\$\{\{|\$\{?[A-Za-z_]/;
const TOOLS: Readonly<Record<string, CheckKind>> = {
  'ruff check': 'lint', 'ruff format': 'format', 'go test': 'test', 'go vet': 'lint', 'go fmt': 'format', 'cargo test': 'test', 'cargo clippy': 'lint', 'cargo fmt': 'format',
  'bun test': 'test', 'node --test': 'test', pytest: 'test', mypy: 'types', pyright: 'types', tsc: 'types', eslint: 'lint', biome: 'lint', vitest: 'test', jest: 'test', gofmt: 'format', black: 'format', isort: 'format', prettier: 'format',
};
const TOOL = new RegExp(`^(?:(?:bunx|bun x|npx|pnpm exec|yarn|uv run|poetry run|hatch run|python3? -m) (?:--?[\\w-]+ )*)?(${Object.keys(TOOLS).join('|')})(?=\\s|$)`);
// A script file of the project that is named for a test, lint or check.
const FILE = /^(?:(?:bash|sh) )?(\.?[\w./-]*(test|lint|check)[\w.-]*\.sh)$/;
const LOCKS = [['bun.lock', 'bun'], ['bun.lockb', 'bun'], ['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['package-lock.json', 'npm']] as const;

const WHY = {
  name: 'by its name it does not end by itself, or changes something',
  empty: 'an empty script',
  changes: 'it changes something, or cannot fail',
  formatter: 'a formatter that is not told to check',
  several: 'several commands that belong together',
  unknown: 'not understood',
  value: 'it needs a value that only the CI has',
  pipe: 'its end does not say whether the check passed',
  allowed: 'the CI lets it fail',
  elsewhere: 'its steps stand in another file',
  outside: 'it runs outside the project',
  shell: 'it is written for another shell',
  long: 'it is too long',
  phone: 'it needs a phone or a simulator',
  enough: 'enough others would show the same',
  deployed: 'it looks at what is deployed somewhere, and not at the result of an order',
  unclear: 'its name speaks of end-to-end tests, and nothing shows that it runs them',
} as const;

// What a script or a target checks, by its name and by what it says. `e2e`: what is known of it as an end-to-end test.
function kindOf(name: string, body?: string): { kind: CheckKind; e2e: E2e | null } | null {
  const e2e = e2eByName(name, body);
  if (e2e !== null) return { kind: 'e2e', e2e };
  const kind = NAMES.find(([, names]) => names.test(name))?.[0];
  return kind === undefined ? null : { kind, e2e };
}
const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]);

// Why a command that was recognised is no check, or null.
function unfit(command: string): string | null {
  if (command.length > MAX_LINE_CHARS) return WHY.long;
  if (CHANGES.test(command) || AGREES.test(command)) return WHY.changes;
  const plain = command.replace(QUOTED, 'x').replace(FAILS_STILL, ' ');
  if (plain.includes('|') || ENDS_WELL.test(plain)) return WHY.pipe;
  if (FORMATTER.test(command) && !TOLD_TO_CHECK.test(command)) return WHY.formatter;
  return null;
}

// What a line of the CI checks; null where it is not one command that is known.
function recognise(line: string, scripts: Readonly<Record<string, string>> = {}): CheckKind | null {
  const command = line.replace(/^(\w+=[\w./:,-]*\s+)+/, '');
  if (e2eLine(command)) return 'e2e';
  const file = FILE.exec(command);
  if (file) return file[2] === 'lint' ? 'lint' : file[2] === 'test' ? 'test' : 'all';
  const target = /^(?:make|just) ([\w:-]+)$/.exec(command);
  if (target) return trusted(kindOf(target[1] as string));
  const tool = TOOL.exec(command);
  if (tool) return TOOLS[tool[1] as string] ?? null;
  const script = scriptOf(command.split(' '));
  return script === null ? null : trusted(kindOf(script.name, scripts[script.name]));
}

// The CI runs it, so that a name that speaks of end-to-end tests is enough; not so where the name says that it is no test.
const trusted = (known: ReturnType<typeof kindOf>): CheckKind | null => (known === null || (known.e2e !== null && typeof known.e2e !== 'string' && known.e2e.no !== 'unclear') ? null : known.kind);

// The commands of a step, whose lines share one shell: lines that go on are joined, a plain chain is taken apart, and
// installing is dropped, since an order's tree has its packages.
function commandsOf(run: string): string[] {
  return run
    .replace(/\\\r?\n\s*/g, ' ')
    .split(/\r?\n/)
    .flatMap((line) => (/["'`|;()]/.test(line) ? [line] : line.split(' && ')))
    .map((line) => line.trim().replace(/\s+/g, ' '))
    .filter((line) => line !== '' && !line.startsWith('#') && !INSTALL.test(line) && !NO_MATTER.test(line));
}

const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '');

interface Command {
  kind: CheckKind;
  run: string[];
  from: string;
  ci: boolean;
  part: boolean;
  // What the check may be called.
  called: string;
  // Where below the top of the project it runs.
  dir?: string;
}

// `taken`: the names that checks of the project have already.
export async function findChecks(files: FoundIn, taken: readonly string[] = []): Promise<Findings> {
  const commands: Command[] = [];
  const leftOut: LeftOut[] = [];
  const leave = (what: string, from: string, why: string): void => {
    const same = leftOut.find((l) => l.what === what && l.why === why);
    if (same === undefined) leftOut.push({ what: what.length > 200 ? `${what.slice(0, 199)}…` : what, from, why });
  };
  const froms = new Map<Command, string[]>();
  const add = (command: Command): void => {
    const same = commands.find((c) => JSON.stringify(c.run) === JSON.stringify(command.run));
    if (same === undefined) {
      commands.push(command);
      froms.set(command, [command.from]);
    } else {
      same.ci ||= command.ci;
      const known = froms.get(same) as string[];
      if (!known.includes(command.from)) known.push(command.from);
    }
  };
  const inProject = (path: string): string => posix.join(files.prefix, path);
  const names = new Set(await files.names(files.prefix));

  // --- What the project runs by name

  const packages = new Map<string, { scripts: Record<string, string>; manager: string | null }>();
  const packageAt = async (dir: string): Promise<{ scripts: Record<string, string>; manager: string | null }> => {
    const known = packages.get(dir);
    if (known) return known;
    let parsed: Record<string, unknown> = {};
    try {
      parsed = record(JSON.parse((await files.text(posix.join(files.prefix, dir, 'package.json'))) ?? '{}'));
    } catch {
      // Not JSON: it names no scripts.
    }
    const scripts = Object.fromEntries(Object.entries(record(parsed.scripts)).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
    const manager = typeof parsed.packageManager === 'string' ? (/^(npm|pnpm|yarn|bun)@/.exec(parsed.packageManager)?.[1] ?? null) : null;
    const made = { scripts, manager };
    packages.set(dir, made);
    return made;
  };
  // Why a script is no check, by what it says; null where it may be one, and where nobody knows it.
  const scriptUnfit = (body: string | undefined): string | null => (body === undefined ? null : NO_TEST.test(body) || body.trim() === '' ? WHY.empty : unfit(body));

  // Why something found by its name is no check, by the name.
  const nameUnfit = (name: string, e2e: E2e | null): string | null => (e2e === null ? (NOT_A_CHECK.test(name) ? WHY.name : null) : typeof e2e === 'string' ? null : WHY[e2e.no]);

  const own = await packageAt('');
  const manager = own.manager ?? LOCKS.find(([lock]) => names.has(lock))?.[1] ?? 'npm';
  for (const [name, body] of Object.entries(own.scripts)) {
    const known = kindOf(name, body);
    if (known === null) continue;
    const from = `package.json, script ${name}`;
    const why = nameUnfit(name, known.e2e) ?? scriptUnfit(body);
    if (why !== null) leave(name, from, why);
    else add({ kind: known.kind, run: [manager, 'run', name], from, ci: false, part: known.e2e === null ? PART.test(name) : known.e2e === 'part', called: name });
  }

  // --- What the CI runs

  const fromCi = async (step: string, dir: string | null, from: string, lets: boolean, otherShell: boolean): Promise<void> => {
    const lines = commandsOf(step);
    const there = posix.relative(files.prefix === '' ? '.' : files.prefix, posix.normalize(dir ?? '.'));
    const beside = there === '..' || there.startsWith('../') || posix.isAbsolute(dir ?? '');
    const scripts = beside ? {} : (await packageAt(there)).scripts;
    if (lines.every((line) => recognise(line, scripts) === null && !/\b(test|tests|lint|check|typecheck|pytest|vitest|tsc|e2e)\b/.test(line))) return;
    const all = lines.join(' ; ');
    if (lets) return leave(all, from, WHY.allowed);
    if (otherShell) return leave(all, from, WHY.shell);
    if (lines.length > 1 && lines.some((line) => recognise(line, scripts) === null)) return leave(all, from, WHY.several);
    if (dir !== null && CI_VALUE.test(dir)) return leave(all, from, WHY.value);
    if (beside) return leave(all, from, WHY.outside);
    const place = there;
    for (const line of lines) {
      const seen = recognise(line, scripts);
      const kind = seen === 'test' && amongE2e(place) ? 'e2e' : seen;
      const script = scriptOf(line.split(' '));
      const why =
        /;|&$|[^|]\|[^|]/.test(line.replace(QUOTED, 'x')) ? WHY.pipe
        : kind === null ? WHY.unknown
        : CI_VALUE.test(line) || /[<>]/.test(line) ? WHY.value
        : (unfit(line) ?? (script === null ? null : scriptUnfit(scripts[script.name])));
      if (kind === null || why !== null) {
        leave(line, from, why ?? WHY.unknown);
        continue;
      }
      const called = script?.name ?? line.replace(/^(bash|sh) /, '').replace(/\.sh$/, '').split(' ').filter((word) => !word.startsWith('-')).slice(0, 3).join(' ');
      const shell = place !== '' || /[*?|&'"=()]/.test(line);
      const words = line.split(' ');
      const known = script !== null && script.plain && scripts[script.name] !== undefined;
      const run =
        // The same command as the script's own, however the CI writes it.
        shell ? (place === '' ? ['bash', '-c', line] : runIn(place, known ? `${script.manager} run ${script.name}` : line))
        : known ? [script.manager, 'run', script.name]
        : files.tools.has(words[0] as string) ? [`.venv/bin/${words[0]}`, ...words.slice(1)]
        : words;
      add({ kind, run, from, ci: true, part: false, called: place === '' ? called : `${place} ${called}`, ...(place === '' ? {} : { dir: place }) });
    }
  };

  for (const file of (await files.names('.github/workflows')).filter((name) => /\.ya?ml$/.test(name)).toSorted()) {
    const at = `.github/workflows/${file}`;
    const flow = await yaml(files, at, leave);
    const on = flow.on ?? flow.true;
    const events = typeof on === 'string' || Array.isArray(on) ? list(on) : Object.keys(record(on));
    if (!['push', 'pull_request', 'merge_group'].some((event) => events.includes(event))) continue;
    for (const [name, value] of Object.entries(record(flow.jobs))) {
      const job = record(value);
      const from = `${at}, job ${name}`;
      if (typeof job.uses === 'string') leave(job.uses, from, WHY.elsewhere);
      const set = (of: Record<string, unknown>, key: string): string | null => {
        const said = record(record(of.defaults).run)[key];
        return typeof said === 'string' ? said : null;
      };
      for (const entry of list(job.steps)) {
        const step = record(entry);
        // An action of the project's own. One from elsewhere sets something up, as a rule, and is no command of the project.
        if (typeof step.uses === 'string' && step.uses.startsWith('./')) leave(step.uses, from, WHY.elsewhere);
        if (typeof step.run !== 'string') continue;
        const own = (key: string): string | null => (typeof step[key] === 'string' ? (step[key] as string) : null);
        const dir = own('working-directory') ?? set(job, 'working-directory') ?? set(flow, 'working-directory');
        const shell = own('shell') ?? set(job, 'shell') ?? set(flow, 'shell');
        const lets = [job, step].some((of) => (of['continue-on-error'] ?? false) !== false);
        await fromCi(step.run, dir, from, lets, shell !== null && !/^(bash|sh)\b/.test(shell));
      }
    }
  }

  if (new Set(await files.names('')).has('.gitlab-ci.yml')) {
    const at = '.gitlab-ci.yml';
    const all = await yaml(files, at, leave);
    for (const entry of list(all.include)) {
      const named = typeof entry === 'string' ? entry : Object.values(record(entry)).find((value) => typeof value === 'string');
      leave(typeof named === 'string' ? named : 'include', at, WHY.elsewhere);
    }
    // What a job says itself, else what the jobs it extends say (in the same file), the last named first.
    const said = (job: Record<string, unknown>, key: string, depth = 0): unknown => {
      if (job[key] !== undefined || depth > 10) return job[key];
      for (const name of [...list(job.extends)].reverse()) {
        const found = said(record(all[String(name)]), key, depth + 1);
        if (found !== undefined) return found;
      }
      return undefined;
    };
    for (const [name, value] of Object.entries(all)) {
      const job = record(value);
      if (name.startsWith('.') || GITLAB_WORDS.has(name) || said(job, 'script') === undefined) continue;
      const from = `${at}, job ${name}`;
      const before = said(job, 'before_script') ?? record(all.default).before_script ?? all.before_script;
      // Both run in one shell.
      const lines = [...list(before), ...list(said(job, 'script'))];
      // `!reference` stands for lines of another place.
      if (lines.some((line) => typeof line !== 'string')) {
        leave(name, from, WHY.elsewhere);
        continue;
      }
      // A manual job may fail unless it says otherwise.
      const allowed = said(job, 'allow_failure') ?? said(job, 'when') === 'manual';
      await fromCi(lines.join('\n'), null, from, allowed === true, false);
    }
  }

  // --- Targets by name

  const targets = async (file: string, program: string, heading: RegExp): Promise<void> => {
    const text = await files.text(inProject(file));
    const lines = (text ?? '').split(/\r?\n/);
    for (const [i, line] of lines.entries()) {
      const heads = heading.exec(line)?.[1]?.split(/\s+/) ?? [];
      const end = lines.findIndex((l, n) => n > i && l !== '' && !/^\s/.test(l));
      const body = lines.slice(i + 1, end === -1 ? undefined : end).join('\n');
      for (const name of heads) {
        const known = kindOf(name, body);
        if (known === null) continue;
        const from = `${file}, target ${name}`;
        const why = nameUnfit(name, known.e2e) ?? unfit(body);
        if (why !== null) leave(`${program} ${name}`, from, why);
        else add({ kind: known.kind, run: [program, name], from, ci: false, part: known.e2e === null ? PART.test(name) : known.e2e === 'part', called: name });
      }
    }
  };
  // Make takes the first of these; just takes its file in any case.
  const makefile = ['GNUmakefile', 'makefile', 'Makefile'].find((name) => names.has(name));
  if (makefile !== undefined) await targets(makefile, 'make', /^([\w-]+(?:\s+[\w-]+)*)\s*::?(?!=)/);
  const justfile = [...names].find((name) => /^\.?justfile$/i.test(name));
  // A recipe that asks for a value cannot be run by its name alone.
  if (justfile !== undefined) await targets(justfile, 'just', /^@?([\w-]+)\s*:(?!=)/);

  // --- The usual command of a tool the project configures

  const usual = (kind: CheckKind, run: readonly [string, ...string[]], from: string): void =>
    add({ kind, run: [files.tools.has(run[0]) ? `.venv/bin/${run[0]}` : run[0], ...run.slice(1)], from, ci: false, part: false, called: run.slice(0, 2).join(' ').replace(/[^\w ].*$/, '') });
  const python = names.has('pyproject.toml') ? await files.text(inProject('pyproject.toml')) : null;
  if (python !== null) {
    const configured = (tool: string): boolean => new RegExp(`^\\s*\\[tool\\.${tool}\\b`, 'm').test(python);
    if (configured('pytest') || names.has('tests')) usual('test', ['pytest'], 'pyproject.toml');
    if (configured('ruff')) usual('lint', ['ruff', 'check'], 'pyproject.toml');
    if (configured('mypy')) usual('types', ['mypy', '.'], 'pyproject.toml');
  }
  if (names.has('go.mod')) {
    usual('test', ['go', 'test', './...'], 'go.mod');
    usual('lint', ['go', 'vet', './...'], 'go.mod');
  }
  if (names.has('Cargo.toml')) usual('test', ['cargo', 'test'], 'Cargo.toml');

  // --- End-to-end tests of a part of the project, and the settings of their tools

  const { packages: below, settings } = partsIn(await files.all());
  const isE2e = (c: Command): boolean => c.kind === 'e2e';
  // One for the whole project comes before those of its parts.
  const whole = commands.some((c) => isE2e(c) && !c.part && (c.dir ?? '') === '');
  const holds = (dir: string, path: string): boolean => dir === '' || path === dir || path.startsWith(`${dir}/`);
  for (const dir of below) {
    for (const [name, body] of Object.entries((await packageAt(dir)).scripts)) {
      const e2e = e2eByName(name, body, dir);
      if (e2e === null) continue;
      const from = `${dir}/package.json, script ${name}`;
      const why = nameUnfit(name, e2e) ?? scriptUnfit(body);
      if (why !== null) leave(`${dir} ${name}`, from, why);
      else add({ kind: 'e2e', run: runIn(dir, `${manager} run ${name}`), from, ci: false, part: whole || e2e === 'part', called: `${dir} ${name}`, dir });
    }
  }
  // A command of the same part, or of the whole project, runs what the settings are for already.
  const byName = commands.filter(isE2e);
  for (const { path, dir, usual: command } of settings) {
    const owner = ['', ...below].filter((at) => holds(at, dir)).toSorted((a, b) => b.length - a.length)[0] as string;
    if (command === 'phone') leave(path, path, WHY.phone);
    else if (command !== null && !whole && !byName.some((c) => holds(owner, c.dir ?? ''))) {
      const run = usualRun(manager, command, owner === '' ? path : posix.relative(owner, path));
      add({ kind: 'e2e', run: owner === '' ? run : runIn(owner, lineOf(run)), from: path, ci: false, part: false, called: `${dir} ${command.run[0]}`, dir });
    }
  }
  // What the CI runs counts whatever it is called. Of the others one name for all of a directory's comes first: the rest may
  // be the same tests again.
  const first = new Set<string>();
  for (const c of commands.filter(isE2e)) {
    const at = c.dir ?? '';
    if (c.ci) c.part = false;
    else if (first.has(at)) c.part = true;
    else if (!c.part) first.add(at);
  }
  const more = commands.filter((c) => isE2e(c) && c.part).slice(MAX_E2E_PARTS);
  for (const c of more) commands.splice(commands.indexOf(c), 1);
  if (more[0] !== undefined) leave(more.map((c) => c.called).join(', '), more[0].from, WHY.enough);
  const restsOn = (c: Command): string[] => (isE2e(c) ? settings.filter(({ usual: command, dir }) => command !== 'phone' && holds(c.dir ?? '', dir)).map(({ path }) => path) : []);

  for (const command of commands.splice(MAX_FOUND)) leave(command.run.join(' '), command.from, `more than ${MAX_FOUND} were found`);
  const used = new Set<string>(taken);
  const found = commands.map((c): FoundCheck => {
    const base = slug(c.called) || c.kind;
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}-${n}`;
    used.add(name);
    const rival = !c.ci && commands.some((other) => other.ci && other.kind === c.kind);
    const rests = restsOn(c);
    return { name, kind: c.kind, run: c.run, from: froms.get(c) as string[], turn: c.ci ? 1 : c.part ? 3 : rival ? 2 : 1, ...(rests.length === 0 ? {} : { settings: rests }) };
  });
  return { found: found.toSorted((a, b) => a.turn - b.turn), leftOut };
}

// What stands at the top of a GitLab file and is no job.
const GITLAB_WORDS = new Set(['default', 'include', 'stages', 'variables', 'workflow', 'image', 'services', 'cache', 'before_script', 'after_script', 'spec']);

async function yaml(files: FoundIn, path: string, leave: (what: string, from: string, why: string) => void): Promise<Record<string, unknown>> {
  try {
    return record(Bun.YAML.parse((await files.text(path)) ?? ''));
  } catch {
    leave(path, path, 'it could not be read as YAML');
    return {};
  }
}
