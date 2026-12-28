// Trial for the design, not product code: which commands of a project look like its checks, by reading files only.
//   bun find.ts <project directory>
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type Kind = 'lint' | 'format' | 'types' | 'test' | 'build' | 'all';
export interface Candidate { kind: Kind; run: string[]; from: string; script: string | null; ci: boolean }
export interface Left { what: string; from: string; why: string }

const NAMES: [Kind, RegExp][] = [
  ['format', /^(format|fmt|prettier)[:-]check$|^check[:-](format|fmt)$/],
  ['lint', /^(lint|eslint|check[:-]lint|lint[:-]check)$/],
  ['types', /^(type-?check|check-types|types?[:-]check|check[:-]types?|tsc)$/],
  ['test', /^tests?$|^tests?[:-][\w:-]+$/],
  ['build', /^build$/],
  ['all', /^(check|verify|validate|ci)$/],
];
const NOT_A_CHECK = /[:-](watch|ui|coverage|e2e|browser|update|debug|open|headed|dev)\b/;
const CHANGES = /(^|\s)--(remote|watch|fix|write|apply|update|ui)\b|\|\|\s*(true|exit 0|:)/;
const INSTALL = /^(npm|pnpm|yarn|bun) (ci|install|i)\b|^(python3? -m )?pip3? install\b|^uv sync\b/;
const EMPTY = /no test specified/;
const LOCKS: [string, string][] = [['bun.lock', 'bun'], ['bun.lockb', 'bun'], ['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['package-lock.json', 'npm']];

const FORMATTER = /\b(cargo fmt|go fmt|gofmt|ruff format|black|isort|prettier)\b/;
const TOOLS: Record<string, Kind> = { pytest: 'test', 'ruff check': 'lint', 'ruff format': 'format', mypy: 'types', pyright: 'types', tsc: 'types', eslint: 'lint', biome: 'lint', vitest: 'test', jest: 'test', 'go test': 'test', 'go vet': 'lint', 'cargo test': 'test', 'cargo clippy': 'lint', 'cargo fmt': 'format', 'go fmt': 'format', gofmt: 'format', black: 'format', isort: 'format', prettier: 'format', 'bun test': 'test', 'node --test': 'test' };
const text = (path: string): string | null => { try { return readFileSync(path, 'utf8'); } catch { return null; } };
const kindOf = (name: string): Kind | null => NAMES.find(([, r]) => r.test(name))?.[0] ?? null;
const scriptsOf = (dir: string): Record<string, string> => { try { return (JSON.parse(text(join(dir, 'package.json')) ?? '{}') as { scripts?: Record<string, string> }).scripts ?? {}; } catch { return {}; } };

// What a line of the CI checks; null where it is not one command that is known.
function recognise(line: string): Kind | null {
  const file = /^(?:(?:bash|sh)\s+)?(\.?[\w.\/-]*(test|lint|check)[\w.-]*\.sh)$/.exec(line);
  if (file) return file[2] === 'lint' ? 'lint' : file[2] === 'test' ? 'test' : 'all';
  const target = /^(?:make|just)\s+([\w:-]+)$/.exec(line);
  if (target) return kindOf(target[1] as string);
  const tool = /^(?:bunx |npx |uv run |python3? -m |poetry run |hatch run )?(pytest|ruff check|ruff format|mypy|pyright|tsc|eslint|biome|vitest|jest|go test|go vet|go fmt|gofmt|cargo test|cargo clippy|cargo fmt|black|isort|prettier|bun test|node --test)\b/.exec(line);
  if (tool) return TOOLS[tool[1] as string] ?? null;
  const script = /^(?:bun|npm|pnpm|yarn)\s+(?:run\s+)?(?:--?\S+\s+(?:@\S+\s+)?)*([\w:-]+)/.exec(line);
  return script ? kindOf(script[1] as string) : null;
}

export function find(root: string): { candidates: Candidate[]; left: Left[] } {
  const candidates: Candidate[] = [];
  const left: Left[] = [];
  const add = (c: Candidate): void => {
    const same = candidates.find((o) => o.run.join(' ') === c.run.join(' '));
    if (same) { if (c.ci && !same.ci) { same.ci = true; same.from += `, ${c.from}`; } } else candidates.push(c);
  };
  const manager = LOCKS.find(([f]) => existsSync(join(root, f)))?.[1] ?? 'npm';
  const scripts = scriptsOf(root);
  for (const [name, body] of Object.entries(scripts)) {
    const kind = kindOf(name);
    if (kind === null) continue;
    const from = `package.json, script ${name}`;
    if (NOT_A_CHECK.test(name)) left.push({ what: name, from, why: 'by its name not a check that ends by itself' });
    else if (EMPTY.test(body)) left.push({ what: name, from, why: 'an empty script' });
    else if (CHANGES.test(body)) left.push({ what: name, from, why: `changes something or cannot fail: ${body}` });
    else add({ kind, run: [manager, 'run', name], from, script: body, ci: false });
  }
  const flows = join(root, '.github/workflows');
  for (const file of existsSync(flows) ? readdirSync(flows).filter((f) => /\.ya?ml$/.test(f)).sort() : []) {
    let flow: any;
    try { flow = Bun.YAML.parse(text(join(flows, file)) ?? ''); } catch (error) { left.push({ what: file, from: file, why: `not readable: ${(error as Error).message}` }); continue; }
    const on = flow?.on ?? flow?.[true as unknown as string] ?? flow?.true;
    const events = typeof on === 'string' ? [on] : Array.isArray(on) ? on : Object.keys(on ?? {});
    if (!events.includes('pull_request') && !events.includes('push')) continue;
    for (const [jobName, job] of Object.entries<any>(flow.jobs ?? {})) {
      const from = `.github/workflows/${file}, job ${jobName}`;
      if (typeof job.uses === 'string') { left.push({ what: job.uses, from, why: 'its steps stand in another file' }); continue; }
      for (const step of job.steps ?? []) {
        if (typeof step.uses === 'string' && step.uses.startsWith('./') && !left.some((l) => l.what === step.uses)) left.push({ what: step.uses, from, why: 'its steps stand in another file' });
        if (typeof step.run !== 'string') continue;
        const dir = step['working-directory'] ?? job.defaults?.run?.['working-directory'] ?? flow.defaults?.run?.['working-directory'] ?? null;
        // The lines of a step share one shell: lines that go on are joined and installing is dropped. Several commands are taken
        // one by one only where each of them is a check by itself; with a `cd`, a variable or a loop among them none is.
        const lines = step.run.replace(/\\\n\s*/g, ' ').split('\n').map((l: string) => l.trim()).filter((l: string) => l !== '' && !l.startsWith('#') && !INSTALL.test(l));
        const named = lines.filter((l: string) => /\b(test|lint|check|typecheck|pytest|vitest|tsc)\b/.test(l));
        if (named.length === 0 && lines.every((l: string) => recognise(l) === null)) continue;
        if ((job['continue-on-error'] ?? false) !== false || (step['continue-on-error'] ?? false) !== false) { left.push({ what: lines.join(' ; '), from, why: 'the CI lets it fail' }); continue; }
        if (lines.length > 1 && lines.some((l: string) => recognise(l) === null)) { left.push({ what: lines.join(' ; '), from, why: 'a step of several commands' }); continue; }
        for (const line of lines) {
          const kind = recognise(line);
          if (kind === null) { left.push({ what: line, from, why: 'not understood' }); continue; }
          if (FORMATTER.test(line) && !/\s(--check|--check-only|-c|--list-different)\b/.test(line)) { left.push({ what: line, from, why: 'a formatter that is not told to check' }); continue; }
          if (/\$|<<|>/.test(line)) { left.push({ what: line, from, why: 'needs a value that only the CI has' }); continue; }
          if (CHANGES.test(line)) { left.push({ what: line, from, why: 'changes something' }); continue; }
          const quoted = dir === null ? null : `'${String(dir).replaceAll("'", `'\\''`)}'`;
          const shell = quoted !== null || /[*|;&'"]/.test(line);
          add({ kind, run: shell ? ['bash', '-c', quoted === null ? line : `cd ${quoted} && ${line}`] : line.split(/\s+/), from, script: null, ci: true });
        }
      }
    }
  }
  const make = text(join(root, 'GNUmakefile')) ?? text(join(root, 'makefile')) ?? text(join(root, 'Makefile'));
  if (make !== null) for (const m of make.matchAll(/^([\w-]+)\s*:(?!=)/gm)) { const kind = kindOf(m[1] as string); if (kind && !NOT_A_CHECK.test(m[1] as string)) add({ kind, run: ['make', m[1] as string], from: 'Makefile', script: null, ci: false }); }
  const py = text(join(root, 'pyproject.toml'));
  if (py !== null) {
    if (/\[tool\.pytest/.test(py) || existsSync(join(root, 'tests'))) add({ kind: 'test', run: ['pytest', '-q'], from: 'pyproject.toml', script: null, ci: false });
    if (/\[tool\.ruff/.test(py)) add({ kind: 'lint', run: ['ruff', 'check'], from: 'pyproject.toml', script: null, ci: false });
    if (/\[tool\.mypy/.test(py)) add({ kind: 'types', run: ['mypy', '.'], from: 'pyproject.toml', script: null, ci: false });
  }
  if (existsSync(join(root, 'go.mod'))) { add({ kind: 'test', run: ['go', 'test', './...'], from: 'go.mod', script: null, ci: false }); add({ kind: 'lint', run: ['go', 'vet', './...'], from: 'go.mod', script: null, ci: false }); }
  if (existsSync(join(root, 'Cargo.toml'))) { add({ kind: 'test', run: ['cargo', 'test'], from: 'Cargo.toml', script: null, ci: false }); }
  return { candidates, left };
}

// What is tried first, and what only where nothing of its kind passed: the CI's commands; a plain script of a kind the CI
// has none of; the parts of a script (`test:unit`) last.
export const first = (c: Candidate, all: readonly Candidate[]): boolean => c.ci || (!all.some((o) => o.ci && o.kind === c.kind) && !/[\w][:-](?!check)[\w]/.test(c.run.at(-1) as string));

if (import.meta.main) {
  const { candidates, left } = find(process.argv[2] ?? '.');
  for (const c of candidates) console.log(`${first(c, candidates) ? 'try  ' : 'later'} ${c.kind.padEnd(6)} ${c.ci ? 'CI' : '  '} ${c.run.join(' ')}   <- ${c.from}`);
  for (const l of left) console.log(`left   -- ${l.what.slice(0, 80)}   (${l.why.slice(0, 90)})`);
}
