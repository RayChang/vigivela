// The evaluator's judgment, as the product makes it (ClaudeCodeExecutor.judge: its two runs, its prompts, its commands behind
// the wall), on the deliveries of bundles.py, with today's question and with one that asks for the whole list. The service
// around it is left out: this program gives the evaluator its tools. Uses the subscription of the machine.
//   bun judge.ts <directory of bundles.py> <jobs: wording:kind:id, comma separated> <parallel> <model> [effort: a second look]
// Appends to <directory>/out.jsonl, one line a judgment; one that is there is not made again. Starts nothing more once the
// plan's limits are used up to WEEK or FIVE.
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { digestOf } from '../../../src/core/workspace.ts';
import { checkEnvironment, runCommand } from '../../../src/engine/command.ts';
import { judgeRequest, runSeconds } from '../../../src/engine/judging.ts';
import { detectWall } from '../../../src/engine/wall.ts';
import type { ExecutorTools } from '../../../src/executor/adapter.ts';
import { ClaudeCodeExecutor, probeClaudeCode } from '../../../src/executor/claude-code.ts';
import { startChild, stopGroup } from '../../../src/executor/process.ts';
import { EVALUATOR_OUTPUT_CHARS, type JudgeTools } from '../../../src/executor/roles.ts';

const WEEK = 0.9;
const FIVE = 0.6;
const [dirArg = '', jobsArg = '', parallel = '1', model = 'claude-opus-5-6', effort] = process.argv.slice(2);
const dir = realpathSync(dirArg);
const out = join(dir, 'out.jsonl');
const had = new Set(existsSync(out) ? readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => (JSON.parse(l) as { job: string }).job) : []);
const jobs = jobsArg.split(',').filter((j) => !had.has(j));

// What the new question says in place of the sentence that ends today's paragraph on findings.
const LAST = 'Give an empty list when you found nothing.';
const WHOLE = `The worker gets one list and puts right what is on it, and what you leave out costs the order one of its few attempts. So do not stop at the first fault: go through every file of the candidate to its end, and report every fault that you can show, each as a finding of its own. The bar stays where it is: what you cannot show in the lines you name is not a finding. ${LAST}`;

const bundles = JSON.parse(readFileSync(join(dir, 'bundles.json'), 'utf8')) as { id: string; files: string[]; criteria: string[] }[];
const home = join(homedir(), '.cache', 'vigivela-tests', '2026-12-27');
const base = realpathSync(mkdtempSync(join(home, 'judge-run-')));
mkdirSync(join(base, 'helpers'));
const wall = await detectWall({ mode: undefined, read: process.env.VGV_READ, hidden: [], path: process.env.PATH, helperDir: join(base, 'helpers'), log: (line) => console.error(`[log] ${line}`) });
if (wall.containment.mode !== 'srt') throw new Error(`no wall: ${wall.containment.detail}`);
const found = await probeClaudeCode(process.env, process.env, { accountKey: null });
if (found.status !== 'ready' || found.billingSource === null) throw new Error(`Claude Code is not ready: ${found.detail}`);
const { billingSource } = found;
let used = { week: 0, five: 0 };
let halted: string | null = null;

async function one(job: string): Promise<void> {
  const [wording, kind, id] = job.split(':') as [string, string, string];
  const bundle = bundles.find((b) => b.id === id);
  if (!bundle) throw new Error(`no bundle ${id}`);
  const tree = join(base, job.replace(/:/g, '-'));
  cpSync(join(dir, 'base'), tree, { recursive: true });
  cpSync(join(dir, 'bundles', id, kind), tree, { recursive: true });
  const view = { root: tree, source: tree, writable: false };
  let asked = 0;
  const spawn: ExecutorTools['spawn'] = async (argv, options = {}) => {
    const count = (options.stdin ?? '').split(LAST).length - 1;
    asked += count;
    const stdin = wording === 'whole' ? options.stdin?.replace(LAST, () => WHOLE) : options.stdin;
    const walled = await wall.wrap(argv, view, { ...process.env, ...options.environment }, { hosts: options.hosts ?? [], ...(options.read ? { read: options.read } : {}), ...(options.inherit ? { inherit: options.inherit } : {}), ...(options.temp ? { temp: options.temp } : {}) });
    const child = startChild(walled.argv, {
      cwd: walled.cwd, env: walled.env, label: walled.label, ...(stdin === undefined ? {} : { stdin }),
      onLine: (line) => {
        if (line.includes('rate_limit_event')) {
          const w = (JSON.parse(line) as { rate_limit_info?: { unifiedWindows?: Record<string, { utilization?: number }> } }).rate_limit_info?.unifiedWindows;
          used = { week: w?.seven_day?.utilization ?? used.week, five: w?.five_hour?.utilization ?? used.five };
        }
        options.onLine?.(line);
      },
    }, new Date().toISOString());
    void child.exited.then(walled.release, walled.release);
    return { pid: child.record.pid, exited: child.exited, stop: async () => void (await stopGroup(child.record)) };
  };
  let runs = 0;
  const never = new AbortController();
  const tools: JudgeTools = {
    reportUsage: () => {},
    read: async () => { throw new Error('not used'); },
    list: async () => { throw new Error('not used'); },
    spawn,
    run: async (argv, options) => {
      const walled = await wall.wrap(argv, view, checkEnvironment(process.env));
      const r = await runCommand(walled.argv, { cwd: walled.cwd, env: walled.env, label: walled.label, timeoutMs: runSeconds(options?.timeoutSeconds) * 1000, tailChars: EVALUATOR_OUTPUT_CHARS, signal: never.signal, startedAt: new Date().toISOString(), onStart: () => {} }).finally(walled.release);
      if (r.kind === 'not_started') throw new Error(r.reason);
      return { runId: `run_${++runs}`, exitCode: r.exitCode, signal: r.signal, timedOut: r.timedOut, outputTail: r.outputTail, ...(r.outputCut ? { outputCut: true as const } : {}) };
    },
  };
  const goal = `Write ${bundle.files.join(' and ')} again.`;
  const criteria = bundle.criteria.map((expected, i) => ({ criterionId: `H${i + 1}`, expected, procedure: `Print the parts of ${bundle.files.join(' and ')} that bear on this criterion, and compare what the code does with the criterion.` }));
  const request = judgeRequest({
    order: { projectId: 'prj_trial', orderId: 'ord_trial', revision: 1, originalRequest: `The files ${bundle.files.join(' and ')} are missing from this project and the rest of the project needs them. Write them again, so that the project works as docs/ and the other files under src/ expect.` },
    call: 1, roleCallId: `rcl_${id}`,
    // Only the fields the evaluator's brief shows.
    workOrder: { schemaVersion: 1, projectId: 'prj_trial', orderId: 'ord_trial', revision: 1, goal, scope: 'These files only.', constraints: [], deliverables: bundle.files.map((path) => ({ path, description: 'The missing source file.' })), criteria: criteria.map((c) => ({ id: c.criterionId, expected: c.expected, check: { kind: 'human', instructions: 'Read the files.', procedure: c.procedure } })), stopConditions: [], openQuestions: [], requiredCapabilities: ['workspace.write'], budget: { maxTokens: null, maxAttempts: 3 }, authorization: null, baseline: null } as never,
    criteria,
    artifacts: bundle.files.map((path) => ({ path, digest: digestOf(readFileSync(join(tree, path))), size: statSync(join(tree, path)).size })),
    evidence: [], mayRun: true, context: [], answers: [],
  });
  const executor = new ClaudeCodeExecutor({ model, billingSource, budget: { maxTokens: null, maxAttempts: 3 }, callTimeoutSeconds: 900, ...(effort === undefined ? {} : { look: { effort } }) }, async () => found);
  const began = Date.now();
  const response = await executor.judge(request, tools, never.signal);
  const usage = 'usage' in response ? response.usage ?? [] : [];
  const line = { job, wording, kind, id, seconds: Math.round((Date.now() - began) / 1000), asked, commands: runs, tokens: usage.reduce((n, u) => n + (u.totalTokens ?? 0), 0), output: usage.reduce((n, u) => n + (u.outputTokens ?? 0), 0), models: [...new Set(usage.flatMap((u) => (u.models ?? []).map((m) => m.model)))], used, response: response.kind === 'verdicts' ? { kind: 'verdicts', verdicts: response.verdicts, findings: response.findings ?? [] } : response };
  if (response.kind === 'unavailable') { halted ??= `${job}: ${response.reason}: ${response.detail}`; console.log(`STOP ${halted}`); return; }
  appendFileSync(out, `${JSON.stringify(line)}\n`);
  console.log(`${job}: ${response.kind}, ${line.response && 'findings' in line.response ? line.response.findings.length : '-'} finding(s), ${line.seconds} s, ${line.tokens} tokens, week ${used.week}, five hours ${used.five}`);
  rmSync(tree, { recursive: true, force: true });
}

const queue = [...jobs];
await Promise.all(Array.from({ length: Number(parallel) }, async () => {
  for (let job = queue.shift(); job !== undefined && halted === null; job = queue.shift()) {
    if (used.week >= WEEK || used.five >= FIVE) { halted ??= `the plan's limits: week ${used.week}, five hours ${used.five}`; break; }
    try { await one(job); } catch (e) { halted ??= `${job}: ${(e as Error).stack}`; }
  }
}));
await wall.close();
rmSync(base, { recursive: true, force: true });
console.log(halted === null ? 'DONE' : `STOPPED: ${halted}`);
process.exit(halted === null ? 0 : 1);
