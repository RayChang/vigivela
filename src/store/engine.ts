// Storage for the order engine: events, questions, revisions, executor
// attempts and usage. Callers run these inside a transaction when several
// writes must land together.
import type { WorkEffort, WorkStep } from '../engine/steps.ts';
import type { ProcessRecord } from '../executor/process.ts';
import { count, readEnd, readModels } from '../executor/usage-facts.ts';
import type {
  ResolverAnswer,
  ArtifactRef,
  ContextVersion,
  Criterion,
  LeftOutChange,
  OrderState,
  Question,
  QuestionChoice,
  RefusedWrite,
  TextIn,
  ModelUsage,
  UsageEntry,
  WorkOrder,
} from '../core/contracts.ts';
import type { ExecutorPurpose, ExecutorResponse } from '../executor/adapter.ts';
import { VERSION } from '../core/version.ts';
import type { Database } from './database.ts';

// --- Events ---------------------------------------------------------------------

export interface OrderEvent {
  eventId: number;
  orderId: string;
  revision: number;
  stateVersion: number;
  fromState: OrderState;
  toState: OrderState;
  kind: string;
  actor: string;
  reason: string | null;
  payload: unknown;
  createdAt: string;
  // The interface a person's decision came through; null for any other event.
  interface: string | null;
  // The entry of the journal whose act wrote the event (src/store/journal.ts); null for any other event.
  actId: string | null;
}

// The act of a person whose transaction is writing events now: every event it writes names its entry and the interface
// it came through. Set only by writingFor, for the length of one synchronous call inside the act's transaction.
const actsWriting = new WeakMap<Database, { actId: string | null; via: string | null }>();

// Run `write` (inside the act's transaction) so that each event it writes names the act and the interface. The act's
// entry is written first: the events refer to it.
export function writingFor<T>(db: Database, act: { actId: string | null; via: string | null }, write: () => T): T {
  actsWriting.set(db, act);
  try {
    return write();
  } finally {
    actsWriting.delete(db);
  }
}

export function insertEvent(db: Database, event: Omit<OrderEvent, 'eventId' | 'interface' | 'actId'>): void {
  const act = actsWriting.get(db);
  db.query(
    `INSERT INTO order_events (order_id, revision, state_version, from_state, to_state, kind, actor, reason, payload, created_at, interface, act_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    event.orderId,
    event.revision,
    event.stateVersion,
    event.fromState,
    event.toState,
    event.kind,
    event.actor,
    event.reason,
    event.payload === undefined || event.payload === null ? null : JSON.stringify(event.payload),
    event.createdAt,
    act?.via ?? null,
    act?.actId ?? null,
  );
}

export function listEvents(db: Database, orderId: string): OrderEvent[] {
  return db
    .query<
      {
        event_id: number;
        order_id: string;
        revision: number;
        state_version: number;
        from_state: string;
        to_state: string;
        kind: string;
        actor: string;
        reason: string | null;
        payload: string | null;
        created_at: string;
        interface: string | null;
        act_id: string | null;
      },
      [string]
    >('SELECT * FROM order_events WHERE order_id = ? ORDER BY event_id')
    .all(orderId)
    .map((r) => ({
      eventId: r.event_id,
      orderId: r.order_id,
      revision: r.revision,
      stateVersion: r.state_version,
      fromState: r.from_state as OrderState,
      toState: r.to_state as OrderState,
      kind: r.kind,
      actor: r.actor,
      reason: r.reason,
      payload: r.payload ? JSON.parse(r.payload) : null,
      createdAt: r.created_at,
      interface: r.interface,
      actId: r.act_id,
    }));
}

export function lastEventId(db: Database, orderId: string): number {
  return db.query<{ id: number | null }, [string]>('SELECT max(event_id) AS id FROM order_events WHERE order_id = ?').get(orderId)?.id ?? 0;
}

// --- Questions ------------------------------------------------------------------

interface RawQuestion {
  question_id: string;
  text: string;
  evidence: string;
  expected_decision: string;
  choices: string | null;
  text_in: string | null;
  asked_at: string;
  answer: string | null;
  answered_at: string | null;
}

function toQuestion(r: RawQuestion): Question {
  return {
    questionId: r.question_id,
    text: r.text,
    evidence: JSON.parse(r.evidence) as string[],
    expectedDecision: r.expected_decision,
    ...(r.choices === null ? {} : { choices: JSON.parse(r.choices) as QuestionChoice[] }),
    ...(r.text_in === null ? {} : { textIn: JSON.parse(r.text_in) as TextIn }),
    askedAt: r.asked_at,
    answer: r.answer,
    answeredAt: r.answered_at,
  };
}

export function insertQuestion(
  db: Database,
  q: {
    questionId: string;
    orderId: string;
    revision: number;
    attemptId: string;
    text: string;
    evidence: string[];
    expectedDecision: string;
    choices: QuestionChoice[] | null;
    textIn: TextIn | null;
    returnStep: 'intake' | 'execute';
    askedAt: string;
  },
): void {
  db.query(
    `INSERT INTO questions (question_id, order_id, revision, attempt_id, text, evidence, expected_decision, choices, text_in, return_step, asked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(q.questionId, q.orderId, q.revision, q.attemptId, q.text, JSON.stringify(q.evidence), q.expectedDecision, q.choices === null ? null : JSON.stringify(q.choices), q.textIn === null ? null : JSON.stringify(q.textIn), q.returnStep, q.askedAt);
}

export function questionReturnStep(db: Database, questionId: string): 'intake' | 'execute' {
  const row = db.query<{ return_step: string }, [string]>('SELECT return_step FROM questions WHERE question_id = ?').get(questionId);
  return row?.return_step === 'execute' ? 'execute' : 'intake';
}

export function getQuestion(db: Database, questionId: string): Question | undefined {
  const row = db.query<RawQuestion, [string]>('SELECT * FROM questions WHERE question_id = ?').get(questionId);
  return row ? toQuestion(row) : undefined;
}

export function listQuestions(db: Database, orderId: string, revision: number): Question[] {
  return db
    .query<RawQuestion, [string, number]>('SELECT * FROM questions WHERE order_id = ? AND revision = ? ORDER BY asked_at, rowid')
    .all(orderId, revision)
    .map(toQuestion);
}

export function answerQuestion(db: Database, questionId: string, answer: string, actor: string, now: string): void {
  db.query('UPDATE questions SET answer = ?, answered_by = ?, answered_at = ? WHERE question_id = ? AND answer IS NULL').run(
    answer,
    actor,
    now,
    questionId,
  );
}

// The resolver answers a question: as `answerQuestion`, and the answer keeps
// whether it was a default the project does not settle, and its evidence.
export function answerQuestionAsResolver(db: Database, questionId: string, answer: string, actor: string, assumed: boolean, evidence: string[], now: string): void {
  db.query(
    "UPDATE questions SET answer = ?, answered_by = ?, answered_at = ?, resolver_answer = ?, resolver_assumed = ?, resolver_evidence = ?, resolver_by = ?, resolver_mode = 'auto' WHERE question_id = ? AND answer IS NULL",
  ).run(answer, actor, now, answer, assumed ? 1 : 0, JSON.stringify(evidence), actor, questionId);
}

// The resolver's answer in `shadow`: kept with the question and not given to
// anyone. The question's own answer stays the person's.
export function recordShadowAnswer(db: Database, questionId: string, answer: string, actor: string, assumed: boolean, evidence: string[]): void {
  db.query("UPDATE questions SET resolver_answer = ?, resolver_assumed = ?, resolver_evidence = ?, resolver_by = ?, resolver_mode = 'shadow' WHERE question_id = ?").run(
    answer,
    assumed ? 1 : 0,
    JSON.stringify(evidence),
    actor,
    questionId,
  );
}

// Who answered each answered question of a revision, for those the resolver answered.
export function resolverAnswerers(db: Database, orderId: string, revision: number): Map<string, string> {
  const rows = db
    .query<{ question_id: string; answered_by: string }, [string, number]>('SELECT question_id, answered_by FROM questions WHERE order_id = ? AND revision = ? AND answered_by LIKE \'resolver:%\'')
    .all(orderId, revision);
  return new Map(rows.map((r) => [r.question_id, r.answered_by]));
}

// The answers on record to the questions the worker asked during the work of a
// revision (not those of intake), oldest first, each with the resolver's actor
// where the resolver answered. The text of a question is not read.
export function listWorkAnswers(db: Database, orderId: string, revision: number): { questionId: string; answer: string; answeredBy?: string }[] {
  const asked = new Set(
    db
      .query<{ question_id: string }, [string, number]>("SELECT question_id FROM questions WHERE order_id = ? AND revision = ? AND return_step = 'execute'")
      .all(orderId, revision)
      .map((r) => r.question_id),
  );
  const byResolver = resolverAnswerers(db, orderId, revision);
  return listQuestions(db, orderId, revision)
    .filter((q) => q.answer !== null && asked.has(q.questionId))
    .map((q) => {
      const resolver = byResolver.get(q.questionId);
      return { questionId: q.questionId, answer: q.answer ?? '', ...(resolver ? { answeredBy: resolver } : {}) };
    });
}

// Every question of the order the resolver answered, oldest first: in `auto`
// when it answered, in `shadow` once the person replied.
export function listResolverAnswers(db: Database, orderId: string): ResolverAnswer[] {
  return db
    .query<
      { question_id: string; text: string; answer: string | null; resolver_answer: string; resolver_assumed: number; resolver_evidence: string | null; resolver_by: string; resolver_mode: string },
      [string]
    >(
      'SELECT question_id, text, answer, resolver_answer, resolver_assumed, resolver_evidence, resolver_by, resolver_mode FROM questions WHERE order_id = ? AND resolver_answer IS NOT NULL ORDER BY asked_at, rowid',
    )
    .all(orderId)
    .filter((r) => r.resolver_mode === 'auto' || r.answer !== null)
    .map((r) => ({
      questionId: r.question_id,
      question: r.text,
      answer: r.resolver_answer,
      assumed: r.resolver_assumed === 1,
      evidence: r.resolver_evidence ? (JSON.parse(r.resolver_evidence) as string[]) : [],
      answeredBy: r.resolver_by,
      mode: r.resolver_mode === 'shadow' ? ('shadow' as const) : ('auto' as const),
      personAnswer: r.resolver_mode === 'shadow' ? r.answer : null,
    }));
}

// --- Revisions ------------------------------------------------------------------

export type RevisionStatus = 'draft' | 'approved' | 'superseded';

export interface RevisionRow {
  orderId: string;
  revision: number;
  status: RevisionStatus;
  workOrder: WorkOrder;
  createdAt: string;
  approvedAt: string | null;
}

export function getRevision(db: Database, orderId: string, revision: number): RevisionRow | undefined {
  const row = db
    .query<
      { order_id: string; revision: number; status: string; work_order: string; created_at: string; approved_at: string | null },
      [string, number]
    >('SELECT * FROM order_revisions WHERE order_id = ? AND revision = ?')
    .get(orderId, revision);
  if (!row) return undefined;
  return {
    orderId: row.order_id,
    revision: row.revision,
    status: row.status as RevisionStatus,
    // A work order stored before baselines existed has no such field.
    workOrder: withHidden(withPoints(db, orderId, revision, { baseline: null, ...(JSON.parse(row.work_order) as Omit<WorkOrder, 'baseline'> & { baseline?: WorkOrder['baseline'] }) })),
    createdAt: row.created_at,
    approvedAt: row.approved_at,
  };
}

// An order of a series takes over what others were checked for that joined while it was at work, after it was agreed
// (engine/earlier.ts). A criterion of null: one of them gave it up.
export function insertAgreementPoint(db: Database, orderId: string, revision: number, criterionId: string, criterion: Criterion | null, now: string): void {
  db.query('INSERT INTO agreement_points (order_id, revision, criterion_id, criterion, added_at) VALUES (?, ?, ?, ?, ?)').run(orderId, revision, criterionId, criterion === null ? null : JSON.stringify(criterion), now);
}

function withPoints(db: Database, orderId: string, revision: number, workOrder: WorkOrder): WorkOrder {
  const rows = db.query<{ criterion_id: string; criterion: string | null }, [string, number]>('SELECT criterion_id, criterion FROM agreement_points WHERE order_id = ? AND revision = ? ORDER BY point_id').all(orderId, revision);
  if (rows.length === 0) return workOrder;
  const criteria = new Map(workOrder.criteria.map((c) => [c.id, c]));
  for (const { criterion_id: id, criterion } of rows) {
    if (criterion === null) criteria.delete(id);
    else criteria.set(id, JSON.parse(criterion) as Criterion);
  }
  return { ...workOrder, criteria: [...criteria.values()] };
}

// A command check frozen before holdout checks has no `hidden`: it hides nothing.
function withHidden(workOrder: WorkOrder): WorkOrder {
  return {
    ...workOrder,
    criteria: workOrder.criteria.map((c) => {
      if (c.check.kind !== 'command') return c;
      const hidden = (c.check as { hidden?: string[] }).hidden;
      return { ...c, check: { ...c.check, hidden: hidden ?? [] } };
    }),
  };
}

// Save the draft for a revision. An approved revision is immutable (a trigger
// in migration 2 enforces it), so this only ever replaces a draft. Each draft
// written is also kept in the history of drafts (migration 26), after the
// revision took it: a draft the revision refused leaves no row there.
export function saveDraft(db: Database, orderId: string, revision: number, workOrder: WorkOrder, now: string): void {
  const text = JSON.stringify(workOrder);
  db.query(
    `INSERT INTO order_revisions (order_id, revision, status, work_order, created_at)
     VALUES (?, ?, 'draft', ?, ?)
     ON CONFLICT (order_id, revision) DO UPDATE SET work_order = excluded.work_order`,
  ).run(orderId, revision, text, now);
  db.query(
    `INSERT INTO draft_history (order_id, revision, sequence, work_order, written_at)
     VALUES (?, ?, (SELECT COALESCE(MAX(sequence), 0) + 1 FROM draft_history WHERE order_id = ? AND revision = ?), ?, ?)`,
  ).run(orderId, revision, orderId, revision, text, now);
}

// One draft as it was written, in the history of drafts.
export interface DraftWritten {
  orderId: string;
  revision: number;
  sequence: number;
  workOrder: WorkOrder;
  writtenAt: string;
}

// Every draft written for the order since migration 26, by revision and in the order written.
export function listDraftHistory(db: Database, orderId: string): DraftWritten[] {
  return db
    .query<{ order_id: string; revision: number; sequence: number; work_order: string; written_at: string }, [string]>(
      'SELECT * FROM draft_history WHERE order_id = ? ORDER BY revision, sequence',
    )
    .all(orderId)
    .map((r) => ({
      orderId: r.order_id,
      revision: r.revision,
      sequence: r.sequence,
      // Written by the service from a validated work order.
      workOrder: JSON.parse(r.work_order) as WorkOrder,
      writtenAt: r.written_at,
    }));
}

// The revision a later approved change replaced. Its work order stays as approved.
export function supersedeRevision(db: Database, orderId: string, revision: number): void {
  db.query("UPDATE order_revisions SET status = 'superseded' WHERE order_id = ? AND revision = ? AND status = 'approved'").run(orderId, revision);
}

export function listRevisions(db: Database, orderId: string): RevisionRow[] {
  const numbers = db.query<{ revision: number }, [string]>('SELECT revision FROM order_revisions WHERE order_id = ? ORDER BY revision').all(orderId);
  return numbers.flatMap((r) => getRevision(db, orderId, r.revision) ?? []);
}

export function approveRevision(db: Database, orderId: string, revision: number, now: string): void {
  db.query("UPDATE order_revisions SET status = 'approved', approved_at = ? WHERE order_id = ? AND revision = ? AND status = 'draft'").run(
    now,
    orderId,
    revision,
  );
}

// --- Attempts -------------------------------------------------------------------

export interface AttemptRow {
  attemptId: string;
  orderId: string;
  revision: number;
  purpose: ExecutorPurpose;
  number: number;
  claimId: string | null;
  executor: string;
  executorVersion: string;
  contextVersions: ContextVersion[];
  startedAt: string;
  endedAt: string | null;
  outcome: string | null;
  response: ExecutorResponse | null;
  appliedAt: string | null;
  // The executor process the call started, if any, and when it was seen to end.
  process: ProcessRecord | null;
  processEndedAt: string | null;
  // What was brought into the project from this attempt's work copy.
  import: ImportRecord | null;
  // The writes the service refused during the call; null when there were none.
  refusals: AttemptRefusals | null;
  // Why the agent could not be given the tool that runs the project's checks while it works; null where it was, and where
  // there was no check to run.
  checksNotGiven: string | null;
  // The step of an attempt at the work: whose model was meant and the effort it was asked with. Null on every other call,
  // on one made before there were steps, and the effort also where the model has no level to be asked for.
  meantFor: WorkStep['whose'] | null;
  effort: WorkEffort | null;
}

// The writes refused during one call of an executor that writes through the
// service, and whether the service ended the call because of them.
export interface AttemptRefusals {
  writes: RefusedWrite[];
  ended: 'refusals_in_a_row' | 'refusals_per_attempt' | null;
}

// The outcome of importing a work copy: the files written into the project
// (each also an artifact of the attempt), the files removed from it, and the
// changes that were left out.
export interface ImportRecord {
  imported: ArtifactRef[];
  removed: string[];
  leftOut: LeftOutChange[];
  at: string;
}

interface RawAttempt {
  attempt_id: string;
  order_id: string;
  revision: number;
  purpose: string;
  number: number;
  claim_id: string | null;
  executor: string;
  executor_version: string;
  context_versions: string;
  started_at: string;
  ended_at: string | null;
  outcome: string | null;
  response: string | null;
  applied_at: string | null;
  process: string | null;
  process_ended_at: string | null;
  import: string | null;
  refusals: string | null;
  checks_not_given: string | null;
  meant_for: string | null;
  effort: string | null;
}

function toAttempt(r: RawAttempt): AttemptRow {
  return {
    attemptId: r.attempt_id,
    orderId: r.order_id,
    revision: r.revision,
    purpose: r.purpose as ExecutorPurpose,
    number: r.number,
    claimId: r.claim_id,
    executor: r.executor,
    executorVersion: r.executor_version,
    contextVersions: JSON.parse(r.context_versions) as ContextVersion[],
    startedAt: r.started_at,
    endedAt: r.ended_at,
    outcome: r.outcome,
    response: r.response ? (JSON.parse(r.response) as ExecutorResponse) : null,
    appliedAt: r.applied_at,
    process: r.process ? (JSON.parse(r.process) as ProcessRecord) : null,
    processEndedAt: r.process_ended_at,
    import: r.import ? (JSON.parse(r.import) as ImportRecord) : null,
    refusals: r.refusals ? (JSON.parse(r.refusals) as AttemptRefusals) : null,
    checksNotGiven: r.checks_not_given,
    meantFor: r.meant_for as WorkStep['whose'] | null,
    effort: r.effort as WorkEffort | null,
  };
}

// What an attempt ran under, beside the version of Vigivela that made it, which every insert records (the audit trail,
// slice 5; migration 27). An attempt a claim inserts gets these right after, in the claim's transaction.
export interface AttemptCircumstances {
  // The walls it ran behind, as the JSON list engine/wall.ts gives (recordedWalls).
  walls: string | null;
  // The model the executor's settings named, until the program reports the ones that ran (recordAttemptModel).
  model: string | null;
  // The keyed fingerprint of the account the program was logged in to; null where it names none.
  accountFingerprint: string | null;
}

export function insertAttempt(
  db: Database,
  a: Omit<AttemptRow, 'endedAt' | 'outcome' | 'response' | 'appliedAt' | 'process' | 'processEndedAt' | 'import' | 'refusals' | 'checksNotGiven' | 'meantFor' | 'effort'>,
  circumstances: AttemptCircumstances | null = null,
): void {
  db.query(
    `INSERT INTO attempts (attempt_id, order_id, revision, purpose, number, claim_id, executor, executor_version,
       context_versions, started_at, walls, vigivela_version, model, account_fingerprint)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    a.attemptId,
    a.orderId,
    a.revision,
    a.purpose,
    a.number,
    a.claimId,
    a.executor,
    a.executorVersion,
    JSON.stringify(a.contextVersions),
    a.startedAt,
    circumstances?.walls ?? null,
    VERSION,
    circumstances?.model ?? null,
    circumstances?.accountFingerprint ?? null,
  );
}

export function recordAttemptCircumstances(db: Database, attemptId: string, circumstances: AttemptCircumstances): void {
  db.query('UPDATE attempts SET walls = ?, model = ?, account_fingerprint = ? WHERE attempt_id = ?').run(circumstances.walls, circumstances.model, circumstances.accountFingerprint, attemptId);
}

// The step a claim's attempt is made at, written with what it runs under, before the call.
export function recordAttemptStep(db: Database, attemptId: string, meantFor: WorkStep['whose'], effort: WorkEffort | null): void {
  db.query('UPDATE attempts SET meant_for = ?, effort = ? WHERE attempt_id = ?').run(meantFor, effort, attemptId);
}

// The models the program reported for the call, in its order, in place of the one the settings named.
export function recordAttemptModel(db: Database, attemptId: string, model: string): void {
  db.query('UPDATE attempts SET model = ? WHERE attempt_id = ?').run(model, attemptId);
}

// The model the record of an attempt names: the one asked for, or what the program reported in its place.
export const attemptModel = (db: Database, attemptId: string): string | null =>
  db.query<{ model: string | null }, [string]>('SELECT model FROM attempts WHERE attempt_id = ?').get(attemptId)?.model ?? null;

// Every attempt of the order, all revisions, oldest first.
export function listOrderAttempts(db: Database, orderId: string, purpose: ExecutorPurpose): AttemptRow[] {
  return db
    .query<RawAttempt, [string, string]>('SELECT * FROM attempts WHERE order_id = ? AND purpose = ? ORDER BY started_at, rowid')
    .all(orderId, purpose)
    .map(toAttempt);
}

// Every attempt of the order at intake and in work, in the order they were made whatever the clock said.
export function listAttemptsAsMade(db: Database, orderId: string): AttemptRow[] {
  return db.query<RawAttempt, [string]>('SELECT * FROM attempts WHERE order_id = ? ORDER BY rowid').all(orderId).map(toAttempt);
}

// The attempt of a revision that is under way (its end is not recorded), without its response: who makes it, its number
// and its start.
export interface OpenAttempt {
  executor: string;
  number: number;
  startedAt: string;
}
export function openAttempt(db: Database, orderId: string, revision: number, purpose: ExecutorPurpose): OpenAttempt | undefined {
  return (
    db
      .query<OpenAttempt, [string, number, string]>(
        'SELECT executor, number, started_at AS startedAt FROM attempts WHERE order_id = ? AND revision = ? AND purpose = ? AND ended_at IS NULL ORDER BY number DESC LIMIT 1',
      )
      .get(orderId, revision, purpose) ?? undefined
  );
}

// What `vigivela status` reads of every attempt of the order (all revisions, both purposes), oldest first: the
// recorded response stays text, so a row that does not parse is the reader's to skip.
export interface AttemptResponseText {
  attemptId: string;
  revision: number;
  purpose: ExecutorPurpose;
  number: number;
  endedAt: string | null;
  response: string | null;
}
export function listOrderAttemptResponses(db: Database, orderId: string): AttemptResponseText[] {
  return db
    .query<RawAttempt, [string]>('SELECT * FROM attempts WHERE order_id = ? ORDER BY started_at, rowid')
    .all(orderId)
    .map((r) => ({ attemptId: r.attempt_id, revision: r.revision, purpose: r.purpose as ExecutorPurpose, number: r.number, endedAt: r.ended_at, response: r.response }));
}

export function recordAttemptProcess(db: Database, attemptId: string, record: ProcessRecord): void {
  db.query('UPDATE attempts SET process = ?, process_ended_at = NULL WHERE attempt_id = ?').run(JSON.stringify(record), attemptId);
}

export function markAttemptProcessEnded(db: Database, attemptId: string, now: string): void {
  db.query('UPDATE attempts SET process_ended_at = ? WHERE attempt_id = ? AND process IS NOT NULL AND process_ended_at IS NULL').run(now, attemptId);
}

// Attempts whose executor process was not seen to end.
export function listOpenProcessAttempts(db: Database): AttemptRow[] {
  return db.query<RawAttempt, []>('SELECT * FROM attempts WHERE process IS NOT NULL AND process_ended_at IS NULL ORDER BY started_at, rowid').all().map(toAttempt);
}

export function getAttempt(db: Database, attemptId: string): AttemptRow | undefined {
  const row = db.query<RawAttempt, [string]>('SELECT * FROM attempts WHERE attempt_id = ?').get(attemptId);
  return row ? toAttempt(row) : undefined;
}

export function listAttempts(db: Database, orderId: string, revision: number, purpose?: ExecutorPurpose): AttemptRow[] {
  const rows = purpose
    ? db
        .query<RawAttempt, [string, number, string]>(
          'SELECT * FROM attempts WHERE order_id = ? AND revision = ? AND purpose = ? ORDER BY number',
        )
        .all(orderId, revision, purpose)
    : db.query<RawAttempt, [string, number]>('SELECT * FROM attempts WHERE order_id = ? AND revision = ? ORDER BY started_at, rowid').all(orderId, revision);
  return rows.map(toAttempt);
}

export function finishAttempt(db: Database, attemptId: string, outcome: string, response: ExecutorResponse | null, now: string): void {
  db.query('UPDATE attempts SET ended_at = ?, outcome = ?, response = ? WHERE attempt_id = ? AND ended_at IS NULL').run(
    now,
    outcome,
    response ? JSON.stringify(response) : null,
    attemptId,
  );
}

export function recordAttemptImport(db: Database, attemptId: string, record: ImportRecord): void {
  db.query('UPDATE attempts SET import = ? WHERE attempt_id = ?').run(JSON.stringify(record), attemptId);
}

export function recordAttemptRefusals(db: Database, attemptId: string, refusals: AttemptRefusals): void {
  db.query('UPDATE attempts SET refusals = ? WHERE attempt_id = ?').run(JSON.stringify(refusals), attemptId);
}

export function recordChecksNotGiven(db: Database, attemptId: string, why: string): void {
  db.query('UPDATE attempts SET checks_not_given = ? WHERE attempt_id = ?').run(why, attemptId);
}

// What the newest attempt of an executor in this version that says anything of it says: why its agent could not be given
// the tool that runs the project's checks; null where it was given it, or where no attempt says.
export function lastChecksNotGiven(db: Database, executor: string, version: string): string | null {
  const row = db
    .query<{ checks_not_given: string | null }, [string, string]>(
      `SELECT checks_not_given FROM attempts a WHERE executor = ? AND executor_version = ?
         AND (checks_not_given IS NOT NULL OR EXISTS (SELECT 1 FROM check_runs r WHERE r.attempt_id = a.attempt_id AND r.asked_by = 'worker'))
       ORDER BY started_at DESC, rowid DESC LIMIT 1`,
    )
    .get(executor, version);
  return row?.checks_not_given ?? null;
}

export function markAttemptApplied(db: Database, attemptId: string, now: string): void {
  db.query('UPDATE attempts SET applied_at = ? WHERE attempt_id = ?').run(now, attemptId);
}

// --- Usage ----------------------------------------------------------------------

// A repeated callId is ignored, so a duplicate callback adds nothing.
// `roleCallId` names the call of a role the record belongs to, where it is one.
export function recordUsage(db: Database, orderId: string, attemptId: string | null, entry: UsageEntry, now: string, roleCallId: string | null = null): boolean {
  const result = db
    .query(
      `INSERT OR IGNORE INTO usage_records (order_id, call_id, attempt_id, phase, source, input_tokens, output_tokens,
         total_tokens, recorded_at, role_call_id, models, turns, duration_ms, end_kind)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      orderId,
      entry.callId,
      attemptId,
      entry.phase,
      entry.source,
      entry.inputTokens,
      entry.outputTokens,
      entry.totalTokens,
      now,
      roleCallId,
      // A callback may hand over an entry without the four: undefined is stored as null.
      entry.models == null ? null : JSON.stringify(entry.models),
      entry.turns ?? null,
      entry.durationMs ?? null,
      entry.end ?? null,
    );
  return result.changes === 1;
}

// The counts on record for a call of an order; null when none is.
export function storedUsage(db: Database, orderId: string, callId: string): { inputTokens: number | null; outputTokens: number | null; totalTokens: number | null } | null {
  const row = db
    .query<{ input_tokens: number | null; output_tokens: number | null; total_tokens: number | null }, [string, string]>(
      'SELECT input_tokens, output_tokens, total_tokens FROM usage_records WHERE order_id = ? AND call_id = ?',
    )
    .get(orderId, callId);
  return row ? { inputTokens: row.input_tokens, outputTokens: row.output_tokens, totalTokens: row.total_tokens } : null;
}

// The models of a stored row: JSON that cannot be read gives null, never an exception.
function storedModels(json: string | null): ModelUsage[] | null {
  if (json === null) return null;
  try {
    return readModels(JSON.parse(json));
  } catch {
    return null;
  }
}

// One call of a project's orders, with when it was recorded. A call is once in its order: the table's key is both.
export interface ProjectCall {
  orderId: string;
  phase: UsageEntry['phase'];
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  models: ModelUsage[] | null;
  recordedAt: string;
}

export const listProjectUsage = (db: Database, projectId: string): ProjectCall[] => callsWhere(db, 'o.project_id = ?', projectId);
export const listOrderUsage = (db: Database, orderId: string): ProjectCall[] => callsWhere(db, 'o.order_id = ?', orderId);

function callsWhere(db: Database, which: 'o.project_id = ?' | 'o.order_id = ?', id: string): ProjectCall[] {
  return db
    .query<{ order_id: string; phase: string; input_tokens: number | null; output_tokens: number | null; total_tokens: number | null; models: string | null; recorded_at: string }, [string]>(
      `SELECT u.order_id, u.phase, u.input_tokens, u.output_tokens, u.total_tokens, u.models, u.recorded_at
         FROM usage_records u JOIN orders o ON o.order_id = u.order_id WHERE ${which} ORDER BY u.rowid`,
    )
    .all(id)
    .map((r) => ({ orderId: r.order_id, phase: r.phase as UsageEntry['phase'], inputTokens: r.input_tokens, outputTokens: r.output_tokens, totalTokens: r.total_tokens, models: storedModels(r.models), recordedAt: r.recorded_at }));
}

// The orders of a project whose first review came to something, and those of them whose first review failed nothing and
// that nobody ever sent back. A review under way has said nothing yet, nor has one whose judgement a person still owes:
// it speaks once they closed the order, unless by cancelling it.
export function countReviewed(db: Database, projectId: string): { orders: number; atOnce: number } {
  const found = db
    .query<{ orders: number; atOnce: number | null }, [string]>(
      `WITH first AS (SELECT r.order_id, r.review_id, min(r.rowid) FROM reviews r JOIN orders o ON o.order_id = r.order_id WHERE o.project_id = ? GROUP BY r.order_id),
            seen AS (
              SELECT o.state, o.outcome,
                     EXISTS(SELECT 1 FROM criterion_results c WHERE c.review_id = first.review_id AND c.result IN ('fail', 'unverified'))
                       OR EXISTS(SELECT 1 FROM order_events e WHERE e.order_id = o.order_id AND e.kind = 'correction') AS back,
                     EXISTS(SELECT 1 FROM criterion_results c WHERE c.review_id = first.review_id AND c.result = 'pending') AS open
                FROM first JOIN orders o ON o.order_id = first.order_id)
       SELECT count(*) AS orders, sum(NOT back AND NOT (open AND outcome <> 'succeeded')) AS atOnce
         FROM seen WHERE back OR (state <> 'review' AND (NOT open OR outcome IN ('succeeded', 'failed')))`,
    )
    .get(projectId);
  return { orders: found?.orders ?? 0, atOnce: found?.atOnce ?? 0 };
}

// What each order of a project is called by: what was asked, and the work order of its revision, where it has one.
export function titlesByOrder(db: Database, projectId: string): Map<string, { asked: string; workOrder: WorkOrder | undefined }> {
  return new Map(
    db
      .query<{ id: string; asked: string; work_order: string | null }, [string]>(
        `SELECT o.order_id AS id, o.original_request AS asked, r.work_order
           FROM orders o LEFT JOIN order_revisions r ON r.order_id = o.order_id AND r.revision = o.revision WHERE o.project_id = ?`,
      )
      .all(projectId)
      .map((r) => [r.id, { asked: r.asked, workOrder: r.work_order === null ? undefined : (JSON.parse(r.work_order) as WorkOrder) }]),
  );
}

export function listUsage(db: Database, orderId: string): UsageEntry[] {
  return db
    .query<
      {
        call_id: string;
        phase: string;
        source: string;
        input_tokens: number | null;
        output_tokens: number | null;
        total_tokens: number | null;
        models: string | null;
        turns: number | null;
        duration_ms: number | null;
        end_kind: string | null;
      },
      [string]
    >('SELECT call_id, phase, source, input_tokens, output_tokens, total_tokens, models, turns, duration_ms, end_kind FROM usage_records WHERE order_id = ? ORDER BY rowid')
    .all(orderId)
    .map((r) => ({
      callId: r.call_id,
      phase: r.phase as UsageEntry['phase'],
      source: r.source,
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      totalTokens: r.total_tokens,
      models: storedModels(r.models),
      turns: count(r.turns),
      durationMs: count(r.duration_ms),
      end: readEnd(r.end_kind),
    }));
}
