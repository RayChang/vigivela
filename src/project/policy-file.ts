// The project's policy file: the rules by which the project owner lets the
// service decide at a gate without asking. The file is project content, so it
// is validated here, field by field, and nothing in it is in force until the
// owner accepts its digest (`vigivela policy accept`).
//
// The file holds what this version acts on and nothing else. A field or a gate
// mode the service would not apply is refused: a rule the owner reads in an
// accepted policy is one the service applies.
import { GATE_MODES, GATES, type AcceptanceRules, type AdmissionRule, type Ceilings, type ChangeRules, type DeliveryChoice, type Gate, type GateMode, type PolicyFile, type PolicyLimits, type PolicyRules } from '../core/contracts.ts';
import { digestOf, normalizeRelativePath } from '../core/workspace.ts';
import { covers, overlaps } from './checks-file.ts';
import { inspectFile } from './discovery.ts';

export const POLICY_FILE = '.vigivela/policy.json';
export const POLICY_FILE_VERSION = 1;
// The project's directory for what the owner accepts; never the system's to write.
const CONFIG_DIR = '.vigivela';
// Compared without regard to case or Unicode form, as the checks compare paths:
// on a file system that ignores them, ".VIGIVELA" is that directory.
const fold = (path: string): string => path.normalize('NFC').toLowerCase();
// A path list entry that stands for the whole project.
export const WHOLE_PROJECT = '.';
const MAX_ADMISSION_RULES = 32;
const MAX_PATHS = 64;
const MAX_CAPABILITIES = 32;
const MAX_CAPABILITY_CHARS = 128;

// A rule ID is typed by people and recorded on every authorization it grants.
const RULE_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;

// The gates a rule in code can decide in this version. The others need a role
// that is not built (an evaluator), so they accept `person` only: a later
// version must not start deciding under a policy that was accepted when the
// word did nothing. `unblock` and `clarify` are decided by a resolver, and only where the
// policy allows it a run, and `accept` by an evaluator, only where the policy
// lets it judge (see parsePolicyValue).
export const RULE_GATES: readonly Gate[] = ['start', 'change', 'resume', 'unblock', 'clarify'];

export const DEFAULT_LIMITS: PolicyLimits = {
  refusalsInARow: 3,
  refusalsPerAttempt: 20,
  reviewRounds: 3,
  noProgress: 'stop',
  resumeAttempts: 6,
  resumeMaxWaitHours: 24,
  resumeFirstDelaySeconds: 30,
  negotiationRounds: 0,
  resolutionRuns: 0,
  resolutionShare: 0.2,
  budgetExtension: null,
};

export const DEFAULT_ACCEPTANCE: AcceptanceRules = { evaluatorMayJudge: false, evaluatorMayRun: false, auditSample: 0, secondLookModel: null };

export const NO_CHANGE: ChangeRules = { widenWithin: [], widenBeside: false, maxWidenings: 0, maxRequests: 0, arbiter: false };

export class PolicyFileError extends Error {}

function bad(message: string): never {
  throw new PolicyFileError(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// A typo in a field name must not pass silently: an unknown field is an error.
function onlyKeys(value: Record<string, unknown>, allowed: readonly string[], where: string): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) bad(`${where} has unknown field${unknown.length > 1 ? 's' : ''} ${unknown.map((k) => `"${k}"`).join(', ')}`);
}

function whole(value: unknown, where: string, min: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) bad(`${where} must be a whole number of at least ${min}`);
  return value;
}

// A token limit is the policy's to name: left out, or null, it names none.
function tokenLimit(value: unknown, where: string): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) bad(`${where} must be a whole number of at least 1, or left out for no token limit`);
  return value;
}

// Project paths the system may act in: a file, a directory with everything
// under it, or "." for the whole project. Never the project's `.vigivela`.
function paths(value: unknown, where: string): string[] {
  if (!Array.isArray(value) || value.length > MAX_PATHS) bad(`${where} must be a list of at most ${MAX_PATHS} project-relative paths`);
  const out: string[] = [];
  for (const [i, item] of value.entries()) {
    let path: string | null = null;
    if (typeof item === 'string') {
      // A directory may be written with a final slash. The normalizer refuses an absolute path and one that leaves the project.
      const trimmed = item.replace(/\/+$/, '');
      path = trimmed === WHOLE_PROJECT ? WHOLE_PROJECT : normalizeRelativePath(trimmed);
    }
    if (path === null) bad(`${where}[${i}] must be a project-relative path (a file, a directory with everything under it, or "." for the whole project)`);
    if (path !== WHOLE_PROJECT && covers(CONFIG_DIR, fold(path))) bad(`${where}[${i}] lies in ${CONFIG_DIR}, which holds what the owner accepts and is never the system's to write`);
    if (!out.includes(path)) out.push(path);
  }
  return out;
}

function parseGates(value: unknown): Record<Gate, GateMode> {
  const gates = Object.fromEntries(GATES.map((g) => [g, 'person'])) as Record<Gate, GateMode>;
  if (value === undefined) return gates;
  if (!isRecord(value)) bad('"gates" must be an object');
  for (const [name, given] of Object.entries(value)) {
    const gate = GATES.find((g) => g === name);
    if (!gate) bad(`gates has the unknown gate "${name}"; the gates are ${GATES.join(', ')}`);
    const mode = GATE_MODES.find((m) => m === given);
    if (!mode) bad(`gates.${gate} must be one of ${GATE_MODES.join(', ')}`);
    // `accept` is checked with the `acceptance` rules (parsePolicyValue).
    if (mode !== 'person' && gate !== 'accept' && !RULE_GATES.includes(gate)) {
      bad(`gates.${gate} must be "person": this version of Vigivela cannot decide that gate, so "${mode}" would be a rule it does not apply`);
    }
    gates[gate] = mode;
  }
  return gates;
}

const ADMISSION_KEYS = ['id', 'writes', 'capabilities', 'maxTokens', 'maxAttempts'] as const;

function parseAdmission(value: unknown): AdmissionRule[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_ADMISSION_RULES) bad(`"admission" must be a list of at most ${MAX_ADMISSION_RULES} rules`);
  const rules: AdmissionRule[] = [];
  for (const [i, item] of value.entries()) {
    const where = `admission[${i}]`;
    if (!isRecord(item)) bad(`${where} must be an object`);
    onlyKeys(item, ADMISSION_KEYS, where);
    const id = item.id;
    if (typeof id !== 'string' || !RULE_ID.test(id)) bad(`${where}.id must be 1-64 characters from a-z, 0-9, ".", "_" and "-", starting with a letter or digit`);
    if (rules.some((r) => r.id === id)) bad(`the admission rule ID "${id}" is used twice`);
    const writes = paths(item.writes, `${where}.writes`);
    if (writes.length === 0) bad(`${where}.writes must name at least one path`);
    const capabilities = item.capabilities ?? [];
    if (
      !Array.isArray(capabilities) ||
      capabilities.length > MAX_CAPABILITIES ||
      !capabilities.every((c): c is string => typeof c === 'string' && c.trim() !== '' && c.length <= MAX_CAPABILITY_CHARS)
    ) {
      bad(`${where}.capabilities must be a list of at most ${MAX_CAPABILITIES} capability names`);
    }
    rules.push({
      id,
      writes,
      capabilities: [...new Set(capabilities)],
      maxTokens: tokenLimit(item.maxTokens, `${where}.maxTokens`),
      maxAttempts: whole(item.maxAttempts, `${where}.maxAttempts`, 1),
    });
  }
  return rules;
}

const CHANGE_KEYS = ['widenWithin', 'widenBeside', 'maxWidenings', 'maxRequests', 'arbiter'] as const;

function parseChange(value: unknown): ChangeRules {
  if (value === undefined) return { ...NO_CHANGE };
  if (!isRecord(value)) bad('"change" must be an object');
  onlyKeys(value, CHANGE_KEYS, 'change');
  const widenBeside = value.widenBeside ?? false;
  if (typeof widenBeside !== 'boolean') bad('change.widenBeside must be true or false');
  const arbiter = value.arbiter === undefined ? false : value.arbiter;
  if (typeof arbiter !== 'boolean') bad('change.arbiter must be true or false');
  const maxWidenings = value.maxWidenings === undefined ? 0 : whole(value.maxWidenings, 'change.maxWidenings', 0);
  return {
    widenWithin: value.widenWithin === undefined ? [] : paths(value.widenWithin, 'change.widenWithin'),
    widenBeside,
    maxWidenings,
    // With no cap of its own, an order may ask as often as the system may widen.
    maxRequests: value.maxRequests === undefined ? maxWidenings : whole(value.maxRequests, 'change.maxRequests', 0),
    arbiter,
  };
}

const CEILING_KEYS = ['orderTokens', 'dailyTokens', 'ordersPerDay'] as const;

function parseCeilings(value: unknown): Ceilings | null {
  if (value === undefined) return null;
  if (!isRecord(value)) bad('"ceilings" must be an object');
  onlyKeys(value, CEILING_KEYS, 'ceilings');
  return {
    orderTokens: tokenLimit(value.orderTokens, 'ceilings.orderTokens'),
    dailyTokens: tokenLimit(value.dailyTokens, 'ceilings.dailyTokens'),
    ordersPerDay: whole(value.ordersPerDay, 'ceilings.ordersPerDay', 1),
  };
}

const ACCEPTANCE_KEYS = ['evaluatorMayJudge', 'evaluatorMayRun', 'auditSample', 'secondLookModel'] as const;
// A model's name goes on the command line of an agent.
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,127}$/;

function parseAcceptance(value: unknown): AcceptanceRules {
  if (value === undefined) return { ...DEFAULT_ACCEPTANCE };
  if (!isRecord(value)) bad('"acceptance" must be an object');
  onlyKeys(value, ACCEPTANCE_KEYS, 'acceptance');
  const flag = (name: 'evaluatorMayJudge' | 'evaluatorMayRun'): boolean => {
    const given = value[name] ?? false;
    if (typeof given !== 'boolean') bad(`acceptance.${name} must be true or false`);
    return given;
  };
  const sample = value.auditSample === undefined ? 0 : value.auditSample;
  if (typeof sample !== 'number' || !Number.isFinite(sample) || sample < 0 || sample > 1) bad('acceptance.auditSample must be a number from 0 to 1');
  // A whole number of ten-thousandths, give or take the binary error of a decimal fraction.
  if (Math.abs(sample * 10_000 - Math.round(sample * 10_000)) > 1e-9) bad('acceptance.auditSample has at most four decimals');
  const model = value.secondLookModel ?? null;
  if (model !== null && (typeof model !== 'string' || !MODEL_NAME.test(model))) bad('acceptance.secondLookModel must be the name of a model of the coding agent');
  const acceptance = { evaluatorMayJudge: flag('evaluatorMayJudge'), evaluatorMayRun: flag('evaluatorMayRun'), auditSample: sample, secondLookModel: model };
  if (acceptance.evaluatorMayRun && !acceptance.evaluatorMayJudge) bad('acceptance.evaluatorMayRun needs acceptance.evaluatorMayJudge: an evaluator that may not judge has nothing to run commands for');
  return acceptance;
}

const EXTENSION_KEYS = ['times', 'factor'] as const;

function parseExtension(value: unknown): PolicyLimits['budgetExtension'] {
  if (value === null || value === undefined) return null;
  if (!isRecord(value)) bad('limits.budgetExtension must be an object with "times" and "factor"');
  onlyKeys(value, EXTENSION_KEYS, 'limits.budgetExtension');
  const factor = value.factor;
  if (typeof factor !== 'number' || !Number.isFinite(factor) || factor <= 0 || factor > 1) bad('limits.budgetExtension.factor must be a number above 0 and at most 1');
  return { times: whole(value.times, 'limits.budgetExtension.times', 1), factor };
}

function parseLimits(value: unknown): PolicyLimits {
  const limits: PolicyLimits = { ...DEFAULT_LIMITS };
  if (value === undefined) return limits;
  if (!isRecord(value)) bad('"limits" must be an object');
  const counts = ['refusalsInARow', 'refusalsPerAttempt', 'reviewRounds', 'resumeAttempts'];
  const numbers = ['refusalsInARow', 'refusalsPerAttempt', 'reviewRounds', 'resumeAttempts', 'resumeMaxWaitHours', 'resumeFirstDelaySeconds'] as const;
  for (const [name, given] of Object.entries(value)) {
    if (name === 'negotiationRounds') {
      limits.negotiationRounds = whole(given, 'limits.negotiationRounds', 0);
      continue;
    }
    if (name === 'resolutionRuns') {
      limits.resolutionRuns = whole(given, 'limits.resolutionRuns', 0);
      continue;
    }
    if (name === 'resolutionShare') {
      if (typeof given !== 'number' || !Number.isFinite(given) || given <= 0 || given > 1) bad('limits.resolutionShare must be a number above 0 and at most 1');
      limits.resolutionShare = given;
      continue;
    }
    if (name === 'budgetExtension') {
      limits.budgetExtension = parseExtension(given);
      continue;
    }
    if (name === 'noProgress') {
      if (given !== 'stop' && given !== 'last_step') bad('limits.noProgress must be "stop" or "last_step"');
      limits.noProgress = given;
      continue;
    }
    const key = numbers.find((k) => k === name);
    if (!key) bad(`limits has the unknown limit "${name}"`);
    if (typeof given !== 'number' || !Number.isFinite(given) || given <= 0) bad(`limits.${name} must be a number above 0`);
    if (counts.includes(key) && !Number.isInteger(given)) bad(`limits.${name} must be a whole number`);
    limits[key] = given;
  }
  return limits;
}

// Rules stored by an earlier version lack the fields added since: they are
// read with the defaults, so every reader sees whole rules.
export function completeRules(rules: PolicyRules): PolicyRules {
  return { ...rules, deliversByItself: rules.deliversByItself ?? false, acceptance: { ...DEFAULT_ACCEPTANCE, ...rules.acceptance }, change: { ...NO_CHANGE, ...rules.change }, limits: { ...DEFAULT_LIMITS, ...rules.limits } };
}

// The rules a parsed policy file states. Throws PolicyFileError with the first problem.
export function parsePolicyValue(parsed: unknown): PolicyRules {
  if (!isRecord(parsed)) bad('it must be a JSON object');
  onlyKeys(parsed, ['schemaVersion', 'deliversByItself', 'gates', 'acceptance', 'admission', 'change', 'ceilings', 'limits'], 'the file');
  if (parsed.schemaVersion !== POLICY_FILE_VERSION) bad(`"schemaVersion" must be ${POLICY_FILE_VERSION}`);
  const deliversByItself = parsed.deliversByItself ?? false;
  if (typeof deliversByItself !== 'boolean') bad('"deliversByItself" must be true or false');
  const rules: PolicyRules = {
    deliversByItself,
    gates: parseGates(parsed.gates),
    acceptance: parseAcceptance(parsed.acceptance),
    admission: parseAdmission(parsed.admission),
    change: parseChange(parsed.change),
    ceilings: parseCeilings(parsed.ceilings),
    limits: parseLimits(parsed.limits),
  };
  // A resolver that may never be asked decides nothing: the gate would be a rule the service does not apply.
  if (rules.gates.unblock !== 'person' && rules.limits.resolutionRuns < 1) {
    bad(`gates.unblock is "${rules.gates.unblock}", so limits.resolutionRuns must be at least 1: with none the resolver is never asked, and "${rules.gates.unblock}" would be a rule it does not apply`);
  }
  if (rules.gates.clarify !== 'person' && rules.limits.resolutionRuns < 1) {
    bad(`gates.clarify is "${rules.gates.clarify}", so limits.resolutionRuns must be at least 1: with none the resolver is never asked, and "${rules.gates.clarify}" would be a rule it does not apply`);
  }
  // An evaluator that may not judge decides nothing at `accept`: the gate would be a rule the service does not apply.
  if (rules.gates.accept !== 'person' && !rules.acceptance.evaluatorMayJudge) {
    bad(`gates.accept is "${rules.gates.accept}", so acceptance.evaluatorMayJudge must be true: with it off the evaluator never judges, and "${rules.gates.accept}" would be a rule it does not apply`);
  }
  // Delivered with nobody asked, a result rests on two evaluators that run what they judge, by procedures agreed before the work.
  if (deliversByItself) {
    const needs = [
      ...(rules.gates.accept === 'auto' ? [] : ['gates.accept "auto"']),
      ...(rules.acceptance.evaluatorMayRun ? [] : ['acceptance.evaluatorMayRun true']),
      ...(rules.limits.negotiationRounds >= 1 ? [] : ['limits.negotiationRounds of at least 1']),
    ];
    if (needs.length > 0) bad(`"deliversByItself" needs ${needs.join(', ')}: a result is delivered with nobody asked only where the evaluator checks it by a procedure agreed before the work`);
  } else if (rules.acceptance.secondLookModel !== null) {
    bad('acceptance.secondLookModel needs "deliversByItself": no other order gets a second look, so it would be a rule Vigivela does not apply');
  }
  // What the system may commit without a person is bounded before it may decide anything:
  // at least the orders it starts in a day. A token ceiling is the policy's to name.
  const auto = GATES.filter((g) => rules.gates[g] === 'auto');
  if (auto.length > 0 && rules.ceilings === null) {
    bad(`gates.${auto[0]} is "auto", so "ceilings" must give ordersPerDay (and orderTokens and dailyTokens where tokens are to be bounded): the system decides nothing by itself without a ceiling`);
  }
  return rules;
}

// Parse the text of a policy file. Throws PolicyFileError with the first problem.
export function parsePolicy(content: string): PolicyRules {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (error) {
    bad(`it is not valid JSON (${(error as Error).message})`);
  }
  return parsePolicyValue(parsed);
}

// The policy file as it is in the project now.
export function readPolicyFile(root: string): PolicyFile {
  const inspection = inspectFile(root, POLICY_FILE);
  if (inspection.status === 'missing') return { status: 'missing' };
  if (inspection.status === 'skipped') return { status: 'invalid', digest: null, reason: `${POLICY_FILE}: ${inspection.reason}` };
  try {
    return { status: 'ok', digest: inspection.digest, rules: parsePolicy(inspection.content) };
  } catch (error) {
    if (!(error instanceof PolicyFileError)) throw error;
    return { status: 'invalid', digest: inspection.digest, reason: `${POLICY_FILE}: ${error.message}` };
  }
}

// True when `path` lies inside an entry of a policy's path list.
export function within(list: readonly string[], path: string): boolean {
  return list.some((entry) => entry === WHOLE_PROJECT || covers(entry, path));
}

// True when `path` is the project's `.vigivela` directory, lies in it or holds it.
export function touchesConfig(path: string): boolean {
  return overlaps(CONFIG_DIR, fold(path));
}

// --- The basic policy --------------------------------------------------------------

// The policy that ships with Vigivela, for a project that has no policy file
// of its own (decided by the user, U11). It is accepted once by the owner like
// any policy, by its digest, and never comes into force by itself: a new
// version of Vigivela with a different basic policy changes nothing for a
// project until its owner accepts that one too (the service keeps its own copy
// of each accepted policy, so a project that accepted an earlier text keeps it).
//
// It holds what this version can decide, with the roles in shadow. Starting an
// order, an answer to a question, a way out of a block and the acceptance of a
// result are concluded beside the person and only recorded (`shadow`), so the
// owner can see how often the rule or the role and they agree before handing
// anything over: the resolver is asked at `unblock` and `clarify` (up to two
// runs an order) and the evaluator judges at `accept`, running commands only
// through the service. Two settings are not shadow, and the owner chose both:
// the evaluator reviews the draft contract before `start`, up to two rounds
// (its objections make the worker revise the draft, and where negotiation is on
// the rules' `allow` at `start` stands only with its agreement), and an
// autonomous change is put to the arbiter first (`change.arbiter`), which can
// only make it stricter. A widening and a retry are the system's. No folder is
// named: a built-in policy cannot know a project's folders, so an order may
// only widen beside what it already delivers. What it leaves at the default is
// not written: `limits.resolutionShare` (0.2), `acceptance.auditSample` (0, so
// no order closes without a person while `accept` is in shadow) and
// `limits.budgetExtension` (none). A role is asked only where it can be: with a
// wall in force, an executor that plays it and tokens left in the order.
//
// It names no token limit, neither for an order it admits nor as a ceiling,
// until there is enough data to judge one by (the user, 2026-12-19 and
// 2026-12-20). An order is then bounded by its own budget, which the owner sets
// for the executor (none unless they do), and the system by the orders it may
// start in a day. The text before this one named 400000 tokens for an order it
// admitted, 600000 an order and 3000000 a day; a project that accepted it keeps it.
const BASIC_POLICY_TEXT = `{
  "schemaVersion": 1,
  "gates": { "start": "shadow", "change": "auto", "resume": "auto", "unblock": "shadow", "clarify": "shadow", "accept": "shadow" },
  "admission": [
    { "id": "inside-the-project", "writes": ["."], "capabilities": ["workspace.write"], "maxAttempts": 6 }
  ],
  "change": { "widenBeside": true, "maxWidenings": 3, "maxRequests": 6, "arbiter": true },
  "acceptance": { "evaluatorMayJudge": true, "evaluatorMayRun": true },
  "limits": { "negotiationRounds": 2, "resolutionRuns": 2, "reviewRounds": 5, "noProgress": "last_step" },
  "ceilings": { "ordersPerDay": 20 }
}
`;

// For a project whose orders have a branch each: Vigivela starts, checks and delivers an order by itself, and the owner
// takes the result in. The rules are those above, with nobody asked where a rule or an evaluator can decide. A file that
// an order turns out to need may lie anywhere: named at the start, the same rules would have started the order with it.
// Up to 0.5.2 it had to lie beside what the order delivered; a project that accepted that text keeps it.
const BY_ITSELF_POLICY_TEXT = `{
  "schemaVersion": 1,
  "deliversByItself": true,
  "gates": { "start": "auto", "change": "auto", "resume": "auto", "unblock": "auto", "clarify": "auto", "accept": "auto" },
  "admission": [
    { "id": "inside-the-project", "writes": ["."], "capabilities": ["workspace.write"], "maxAttempts": 6 }
  ],
  "change": { "widenWithin": ["."], "maxWidenings": 3, "maxRequests": 6, "arbiter": true },
  "acceptance": { "evaluatorMayJudge": true, "evaluatorMayRun": true },
  "limits": { "negotiationRounds": 2, "resolutionRuns": 2, "reviewRounds": 5, "noProgress": "last_step" },
  "ceilings": { "ordersPerDay": 20 }
}
`;

export const BASIC_POLICY_PATH = 'vigivela:basic-policy';

export interface ShippedPolicy {
  path: string;
  digest: string;
  text: string;
  rules: PolicyRules;
}

const shipped = (text: string): ShippedPolicy => ({ path: BASIC_POLICY_PATH, digest: digestOf(text), text, rules: parsePolicy(text) });

export const BASIC_POLICY = shipped(BASIC_POLICY_TEXT);
export const BY_ITSELF_POLICY = shipped(BY_ITSELF_POLICY_TEXT);

// The basic policies a project can accept, the one it is offered first. That follows from where its results go: one that has
// them written straight into its directory has nobody who takes them in afterwards, so its owner decides before.
export const basicPoliciesFor = (way: DeliveryChoice['way']): readonly [ShippedPolicy, ...ShippedPolicy[]] => (way === 'directory' ? [BASIC_POLICY] : [BY_ITSELF_POLICY, BASIC_POLICY]);
