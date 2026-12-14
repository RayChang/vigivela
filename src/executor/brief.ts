// What the adapters of real executors share: the shape of the answer a model
// is asked for, its translation into the service's response, and the parts
// of a request that say what the service's records hold. How the model is
// reached, and what it is told about its tools, is each adapter's own.
import type { Budget, Criterion, UsageEntry, WorkOrder } from '../core/contracts.ts';
import type { ExecutorRequest, ExecutorResponse } from './adapter.ts';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

// --- The answer -------------------------------------------------------------------------

export class AnswerError extends Error {}

function part(answer: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = answer[key];
  if (!isRecord(value)) throw new AnswerError(`the outcome is "${String(answer.outcome)}" but "${key}" is missing`);
  return value;
}

export const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

// The check of a criterion as the agent names it, as the service's proposal
// shape. A command is only ever the name of a registered check.
function toCheck(criterion: Record<string, unknown>): unknown {
  switch (criterion.check) {
    case 'file_exists':
      return { kind: 'tool', tool: 'file_exists', path: criterion.path };
    case 'text_contains':
      return { kind: 'tool', tool: 'text_contains', path: criterion.path, text: criterion.text };
    case 'text_absent':
      return { kind: 'tool', tool: 'text_absent', path: criterion.path, text: criterion.text };
    case 'command':
      return { kind: 'command', name: criterion.name };
    case 'human':
      return criterion.needsPerson === true ? { kind: 'human', instructions: criterion.instructions, needsPerson: true } : { kind: 'human', instructions: criterion.instructions };
    default:
      throw new AnswerError(`criterion ${String(criterion.id)} has the unknown check "${String(criterion.check)}"`);
  }
}

// The proposal as the service validates it. What the executor has no say in
// is filled in here: the limits are the owner's, and the capabilities are
// what its adapter can enforce.
function toProposal(proposal: Record<string, unknown>, limits: { budget: Budget; impactStudy: WorkOrder['impactStudy'] }, capabilities: readonly string[]): unknown {
  return {
    goal: proposal.goal,
    scope: proposal.scope ?? null,
    constraints: list(proposal.constraints),
    deliverables: list(proposal.deliverables),
    criteria: list(proposal.criteria).map((c) => {
      if (!isRecord(c)) throw new AnswerError('a criterion is not an object');
      return { id: c.id, expected: c.expected, check: toCheck(c) };
    }),
    requiredCapabilities: [...capabilities],
    budget: limits.budget,
    stopConditions: list(proposal.stopConditions),
    impactStudy: limits.impactStudy,
  };
}

// The response without its usage. The service validates every field of it
// again (parseExecutorResponse); `as` only says which kind it is meant to be.
export function toResponse(answer: Record<string, unknown>, request: ExecutorRequest, budget: Budget, capabilities: readonly string[]): ExecutorResponse {
  const none: UsageEntry[] = [];
  // The limits a proposal carries: those of the agreement in force for a
  // change, and otherwise the ones the owner set for the project.
  const limits = { budget: request.workOrder?.budget ?? budget, impactStudy: request.workOrder?.impactStudy ?? null };
  const outcome = answer.outcome;
  const allowed = request.purpose === 'intake' ? ['proposal', 'question'] : ['done', 'question', 'stop', 'change'];
  if (typeof outcome !== 'string' || !allowed.includes(outcome)) throw new AnswerError(`the outcome "${String(outcome)}" is not one of ${allowed.join(', ')}`);
  switch (outcome) {
    case 'question': {
      const q = part(answer, 'question');
      return {
        kind: 'needsDecision',
        question: q.question,
        evidence: list(q.evidence),
        expectedDecision: text(q.expectedDecision) ?? 'An answer to the question.',
        category: q.category ?? null,
        categoryGiven: null,
        usage: none,
      } as ExecutorResponse;
    }
    case 'stop': {
      const s = part(answer, 'stop');
      return { kind: 'stopConditionMet', condition: s.condition, evidence: list(s.evidence), usage: none } as ExecutorResponse;
    }
    case 'proposal':
      return {
        kind: 'result',
        proposal: toProposal(part(answer, 'proposal'), limits, capabilities),
        artifacts: [],
        summary: null,
        usage: none,
      } as ExecutorResponse;
    case 'change': {
      const c = part(answer, 'change');
      return {
        kind: 'result',
        proposal: toProposal(part(c, 'proposal'), limits, capabilities),
        artifacts: [],
        summary: text(c.reason),
        usage: none,
      } as ExecutorResponse;
    }
    default:
      return { kind: 'result', proposal: null, artifacts: [], summary: text(answer.summary), usage: none };
  }
}

// --- What the agent is asked ------------------------------------------------------------

const QUESTION_SCHEMA = {
  type: 'object',
  properties: {
    question: { type: 'string' },
    evidence: { type: 'array', items: { type: 'string' } },
    expectedDecision: { type: 'string' },
    category: { type: 'string', enum: ['fact_about_project', 'choice_within_agreement', 'change_to_agreement', 'permission_or_cost', 'other'] },
  },
  required: ['question', 'evidence', 'expectedDecision', 'category'],
  additionalProperties: false,
} as const;

const PROPOSAL_SCHEMA = {
  type: 'object',
  properties: {
    goal: { type: 'string' },
    scope: { type: ['string', 'null'] },
    constraints: { type: 'array', items: { type: 'string' } },
    deliverables: {
      type: 'array',
      items: { type: 'object', properties: { path: { type: 'string' }, description: { type: 'string' } }, required: ['path', 'description'], additionalProperties: false },
    },
    criteria: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          expected: { type: 'string' },
          check: { type: 'string', enum: ['file_exists', 'text_contains', 'text_absent', 'command', 'human'] },
          path: { type: 'string' },
          text: { type: 'string' },
          name: { type: 'string' },
          instructions: { type: 'string' },
          needsPerson: { type: 'boolean' },
        },
        required: ['id', 'expected', 'check'],
        additionalProperties: false,
      },
    },
    stopConditions: { type: 'array', items: { type: 'string' } },
  },
  required: ['goal', 'scope', 'constraints', 'deliverables', 'criteria', 'stopConditions'],
  additionalProperties: false,
} as const;

export const INTAKE_SCHEMA = {
  type: 'object',
  properties: { outcome: { type: 'string', enum: ['proposal', 'question'] }, proposal: PROPOSAL_SCHEMA, question: QUESTION_SCHEMA },
  required: ['outcome'],
  additionalProperties: false,
} as const;

export const WORK_SCHEMA = {
  type: 'object',
  properties: {
    outcome: { type: 'string', enum: ['done', 'question', 'stop', 'change'] },
    summary: { type: 'string' },
    question: QUESTION_SCHEMA,
    stop: {
      type: 'object',
      properties: { condition: { type: 'string' }, evidence: { type: 'array', items: { type: 'string' } } },
      required: ['condition', 'evidence'],
      additionalProperties: false,
    },
    change: { type: 'object', properties: { reason: { type: 'string' }, proposal: PROPOSAL_SCHEMA }, required: ['reason', 'proposal'], additionalProperties: false },
  },
  required: ['outcome'],
  additionalProperties: false,
} as const;

export const bullets = (items: readonly string[]): string => (items.length === 0 ? '(none)' : items.map((item) => `- ${item}`).join('\n'));

export function section(title: string, body: string): string {
  return `# ${title}\n\n${body.trim()}\n`;
}

function describeCheck(criterion: Criterion): string {
  const check = criterion.check;
  if (check.kind === 'human') return `a person judges: ${check.instructions}`;
  if (check.kind === 'command') return `the registered check "${check.name}", which the service runs after your call: ${check.run.join(' ')}`;
  switch (check.tool) {
    case 'file_exists':
      return `the service checks that ${check.path} exists`;
    case 'sha256':
      return `the service checks that ${check.path} has the SHA-256 digest ${check.digest}`;
    case 'text_contains':
      return `the service checks that ${check.path} contains ${JSON.stringify(check.text)}`;
    case 'text_absent':
      return `the service checks that ${check.path} does not contain ${JSON.stringify(check.text)}`;
  }
}

export function shared(request: ExecutorRequest): string[] {
  const parts = [section('The request, as the person wrote it', request.originalRequest)];
  const people = request.answers.filter((a) => a.answeredBy === undefined);
  const resolver = request.answers.filter((a) => a.answeredBy !== undefined);
  if (people.length > 0) {
    parts.push(section('Answers the person gave', people.map((a) => `Question: ${a.question}\nAnswer: ${a.answer}`).join('\n\n')));
  }
  if (resolver.length > 0) {
    parts.push(section('Answers a resolver gave from the project (no person answered these)', resolver.map((a) => `Question: ${a.question}\nAnswer: ${a.answer}`).join('\n\n')));
  }
  return parts;
}

export function contextSection(request: ExecutorRequest): string[] {
  if (request.context.length === 0) return [];
  const documents = request.context.map((d) => `## ${d.path} (${d.kind})\n\n${d.content.trim()}`).join('\n\n');
  return [section('Project documents the service selected for this order', documents)];
}

export const PROPOSAL_RULES = `A proposal holds:

- goal: what is true when the work is done, in one or two sentences.
- scope: what is in and what is out, or null.
- constraints: what the work must respect.
- deliverables: the project-relative paths of every file or directory the work creates or changes, each with a short description. Only changes under these paths are brought into the project; a change anywhere else is left out. A directory covers everything under it. Keep them as narrow as the work allows.
- criteria: how the service will check the result. Each has an id (A, B, ...), what is expected, and one check:
  - file_exists (give "path"), text_contains or text_absent (give "path" and "text"): the service runs these on the delivered files.
  - command (give "name"): a registered check from the list below, by its name. You cannot define a command.
  - human (give "instructions"): someone looks. Use it only where nothing above can show it. Set "needsPerson" to true only when a person, and not a reviewer who follows a written procedure, must judge it.
  Prefer checks the service can run, and make them ones that fail on the project as it is now and pass only when the work is done.
- stopConditions: conditions under which the work must stop and go back to the person. May be empty.

Paths are relative to the project root, without a leading slash and without "..".`;

export function checksSection(request: ExecutorRequest): string {
  const lines = request.checks.map((c) => `- ${c.name}: ${c.expected}${c.appliesTo.length > 0 ? ` (applies to ${c.appliesTo.join(', ')})` : ''}`);
  return section('Registered checks you may name', lines.length === 0 ? 'None are registered for this project.' : lines.join('\n'));
}

// The agreement the work is done under.
export function orderSection(request: ExecutorRequest): string[] {
  const order = request.workOrder;
  if (!order) return [];
  const overridden = new Set(request.overriddenStopConditions);
  return [
    section(
      `The work order (revision ${order.revision})`,
      [
        `Goal: ${order.goal ?? '(none)'}`,
        `Scope: ${order.scope ?? '(not limited further)'}`,
        `Constraints:\n${bullets(order.constraints)}`,
        `Deliverables:\n${bullets(order.deliverables.map((d) => `${d.path}: ${d.description}`))}`,
        `Criteria:\n${bullets(order.criteria.map((c) => `[${c.id}] ${c.expected} (${describeCheck(c)})`))}`,
        `Stop conditions:\n${bullets(order.stopConditions.map((c) => (overridden.has(c) ? `${c} (the person decided to go on past this one for this call: do not stop on it)` : c)))}`,
      ].join('\n\n'),
    ),
  ];
}

// What the evaluator objected to in the draft, when it did: the revised
// proposal must answer each objection.
export function objectionsSection(request: ExecutorRequest): string[] {
  if (request.objections.length === 0) return [];
  const lines = request.objections.map((o) => `${o.field}: ${o.mustSay}`);
  return [section('Objections of the evaluator to the draft', `A separate reviewer read the draft above and will not agree to it as it stands. Each line is a field of the proposal and what it must say.\n${bullets(lines)}\nAnswer with the whole revised proposal.`)];
}

// Why the previous result came back, when it did.
export function returnedSection(request: ExecutorRequest): string[] {
  if (request.returnReason === null && request.priorReview === null && request.priorResolution === null) return [];
  const lines: string[] = [];
  if (request.returnReason !== null) lines.push(request.returnReason);
  for (const c of request.priorReview?.criteria ?? []) {
    if (c.result !== 'pass') lines.push(`Criterion ${c.criterionId} was ${c.result}${c.evidence ? `: ${c.evidence.observed}` : '.'}`);
  }
  for (const left of request.priorReview?.leftOut ?? []) lines.push(`Your change to ${left.path} was left out (${left.reason}): ${left.detail}`);
  const parts = lines.length > 0 ? [section('Why the previous result was sent back', lines.join('\n'))] : [];
  // What a separate look at the block found: another way, to be tried inside the agreement.
  const found = request.priorResolution;
  if (found) {
    const evidence = found.evidence.length > 0 ? `\nWhat it found:\n${bullets(found.evidence)}` : '';
    parts.push(section('Another approach, found by a separate look at why the work stopped', `Try this inside the agreement; it does not change what was agreed.\n${found.approach}${evidence}`));
  }
  return parts;
}

// What the order's limits leave. The attempts the service counts as left
// include the one under way.
export function limitsSection(request: ExecutorRequest): string[] {
  if (!request.remainingLimits) return [];
  const after = Math.max(0, request.remainingLimits.attempts - 1);
  const attempts = after === 0 ? 'This is the last attempt the agreement allows.' : `${after} attempt(s) are left after this one.`;
  const tokens = request.remainingLimits.tokens === null ? '' : ` ${request.remainingLimits.tokens} token(s) are left of its budget.`;
  return [section('What is left', `${attempts}${tokens}`)];
}
