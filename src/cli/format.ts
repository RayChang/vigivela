// Human-readable output. Every command also has a --json form that prints the
// public record unchanged; these functions only render it for people.
import type {
  Baseline,
  DecisionResult,
  InitPreview,
  InitResult,
  OrderList,
  OrderStatus,
  ProjectSource,
  ReportView,
  Review,
  UsageSummary,
  SourceSet,
  SubmissionResult,
} from '../core/contracts.ts';
import type { HealthResult } from '../core/protocol.ts';

// The display order of sources; interactive init numbers them in this order.
export function numberedSources(set: SourceSet): ProjectSource[] {
  return [...set.contextSources, ...set.skills];
}

function sourceLine(source: ProjectSource): string {
  const label = source.kind === 'skill' ? `${source.name} (${source.path})` : source.path;
  const origin = source.origin === 'added' ? '  [added]' : '';
  return `${source.kind.padEnd(12)} ${label}${origin}`;
}

function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export function preview(p: InitPreview): string {
  const lines = [
    `Project root: ${p.root}`,
    p.registered ? `Registered as ${p.projectId}.` : 'Not registered yet.',
    '',
    'Sources to save:',
  ];
  const sources = numberedSources(p.toSave);
  if (sources.length === 0) lines.push('  (none)');
  sources.forEach((source, i) => lines.push(`  ${String(i + 1).padStart(2)}. ${sourceLine(source)}`));
  if (p.skipped.length > 0) {
    lines.push('', 'Skipped:');
    for (const s of p.skipped) lines.push(`  ${s.path}: ${s.reason}`);
  }
  return lines.join('\n');
}

export function initResult(r: InitResult): string {
  const head = r.created
    ? `Registered project ${r.projectId}.`
    : `Project ${r.projectId} was already registered; its context sources were updated.`;
  const lines = [head, `  root: ${r.root}`];
  const sources = numberedSources(r);
  if (sources.length === 0) lines.push('  sources: none');
  for (const source of sources) lines.push(`  ${sourceLine(source)}`);
  return lines.join('\n');
}

export function submission(s: SubmissionResult): string {
  return [
    `Order ${s.orderId} saved in project ${s.projectId}.`,
    `  state: ${s.state} (revision ${s.revision}, state version ${s.stateVersion})`,
  ].join('\n');
}

export function orderList(l: OrderList): string {
  if (l.orders.length === 0) return `No orders in project ${l.projectId}.`;
  const lines = [`Orders in project ${l.projectId} (newest first):`];
  for (const o of l.orders) {
    lines.push(`  ${o.orderId}  ${o.state.padEnd(20)} ${o.createdAt}  ${oneLine(o.originalRequest, 60)}`);
  }
  return lines.join('\n');
}

export function orderStatus(s: OrderStatus): string {
  const rows: [string, string][] = [
    ['state', s.state],
    ['revision', String(s.revision)],
    ['state version', String(s.stateVersion)],
    ['request', s.originalRequest],
    ['waiting', s.waiting ? `${s.waiting.cause}: ${s.waiting.detail}` : 'no'],
    ['question', s.pendingQuestion ? `${s.pendingQuestion.text} (expected: ${s.pendingQuestion.expectedDecision})` : 'none'],
    ['decision', s.pendingDecision ? `${s.pendingDecision.kind} (${s.pendingDecision.commands.join(', ')})` : 'none'],
    ...(s.outcome ? ([['outcome', s.outcome]] as [string, string][]) : []),
    ...(s.workOrder
      ? ([
          ['goal', s.workOrder.goal ?? '(none yet)'],
          ['criteria', s.workOrder.criteria.map((c) => `${c.id}: ${c.expected}`).join('; ') || 'none'],
          ...(s.workOrder.baseline ? ([['baseline', baselineLine(s.workOrder.baseline)]] as [string, string][]) : []),
          ...(s.proposedWorkOrder?.baseline
            ? ([['proposed', `revision ${s.proposedWorkOrder.revision} baseline: ${baselineLine(s.proposedWorkOrder.baseline)}`]] as [string, string][])
            : []),
          ['grant', s.workOrder.authorization ? `${s.workOrder.authorization.executor}, ${s.workOrder.authorization.limits.maxAttempts} attempt(s)${s.workOrder.authorization.revokedAt ? ', revoked' : ''}` : 'none'],
          ...(s.workOrder.impactStudy ? ([['impact study', impactLine(s.workOrder.impactStudy)]] as [string, string][]) : []),
        ] as [string, string][])
      : []),
    ...(s.latestReview ? ([['last review', reviewLine(s.latestReview)]] as [string, string][]) : []),
    ['next action', `${s.nextAction.actor}: ${s.nextAction.description}`],
    ['created', s.createdAt],
    ['updated', s.updatedAt],
  ];
  return [`Order ${s.orderId} (project ${s.projectId})`, ...rows.map(([k, v]) => `  ${`${k}:`.padEnd(15)}${v}`)].join(
    '\n',
  );
}

export function serviceStatus(h: HealthResult): string {
  return [
    `Service running (pid ${h.pid}, version ${h.version}, since ${h.startedAt}).`,
    `  socket: ${h.socketPath}`,
    `  state:  ${h.stateDir}`,
  ].join('\n');
}

export function decision(command: string, r: DecisionResult): string {
  return `${command}: order ${r.orderId} is now ${r.state} (revision ${r.revision}, state version ${r.stateVersion}).`;
}

function impactLine(study: { metric: string; baseline: string | null; window: string }): string {
  return `${study.metric}; baseline ${study.baseline ?? 'MISSING'}; window ${study.window}`;
}

// The tool criteria as they stood when the revision's baseline was taken.
function baselineLine(b: Baseline): string {
  const parts = [b.criteria.map((c) => `${c.criterionId} ${c.result}${c.result === 'pass' ? ' (already true)' : ''}`).join(', ') || 'no tool criteria'];
  if (b.criteria.length > 0 && b.alreadyPassing.length === b.criteria.length) parts.push('every tool criterion already passed');
  if (b.uncheckedDeliverables.length > 0) parts.push(`no tool check reads ${b.uncheckedDeliverables.join(', ')}`);
  return parts.join('; ');
}

function reviewLine(review: Review): string {
  const results = review.criteria.map((c) => `${c.criterionId} ${c.result}`).join(', ');
  const candidate = review.candidate === null ? '' : ` of candidate ${review.candidate}`;
  return `${review.passed}/${review.total} pass (review ${review.attempt}${candidate}: ${results})`;
}

function usageLine(usage: UsageSummary): string {
  if (usage.totalTokens !== null) return `${usage.totalTokens} tokens over ${usage.calls} call(s)`;
  return `unknown: ${usage.unmeasuredCalls} of ${usage.calls} call(s) unmeasured; ${usage.knownTokens} tokens known`;
}

export function reportView(v: ReportView): string {
  const lines = [`Order ${v.orderId} (project ${v.projectId}), revision ${v.revision}, state ${v.state} (version ${v.stateVersion})`];
  const r = v.report;
  if (!r) {
    lines.push('  Not closed yet. Remaining before closure:');
    for (const item of v.remaining) lines.push(`    - ${item}`);
    lines.push(`  next action: ${v.nextAction.actor}: ${v.nextAction.description}`);
  } else {
    lines.push(
      `  outcome:        ${r.outcome} (${r.reason})`,
      `  executor:       ${r.executor ?? 'none'}`,
      `  first delivery: ${r.firstDelivery ? reviewLine(r.firstDelivery) : 'no candidate was reviewed'}`,
      `  final review:   ${r.finalReview ? reviewLine(r.finalReview) : 'none'}`,
    );
    for (const c of r.finalReview?.criteria ?? []) {
      lines.push(`    ${c.criterionId}: ${c.result}${c.testedVersion ? ` on ${c.testedVersion}` : ''}${c.evidence ? ` (${c.evidence.observed})` : ''} [${c.reviewer}]`);
    }
    if (r.baseline) lines.push(`  baseline:       ${baselineLine(r.baseline)}`);
    const i = r.interventions;
    lines.push(
      `  interventions:  ${i.corrections} correction(s), ${i.reworks} rework(s), ${i.clarifications} clarification(s), ${i.approvals} approval(s)`,
      `  usage:          ${usageLine(r.usage)}`,
      `  timing:         queue ${r.timing.queueMs} ms, execution ${r.timing.executionMs} ms, host wait ${r.timing.hostWaitMs} ms, human wait ${r.timing.humanWaitMs} ms, ${r.timing.retries} retr${r.timing.retries === 1 ? 'y' : 'ies'}`,
      `  artifacts:      ${r.artifacts.map((a) => `${a.path} ${a.digest}`).join(', ') || 'none'}`,
    );
    if (r.unresolvedCriteria.length > 0) lines.push(`  unresolved:     ${r.unresolvedCriteria.join(', ')}`);
    for (const e of r.exceptions) lines.push(`  exception:      ${e}`);
    if (r.impactStudy) lines.push(`  impact study:   ${impactLine(r.impactStudy)}; follow-up open`);
    lines.push(`  closed:         ${r.closedAt}`);
  }
  for (const o of v.observations) {
    lines.push(`  observation:    ${o.kind}${o.criterionId ? ` on ${o.criterionId}` : o.kind === 'missed_defect' ? ' (no criterion covered it)' : ''}${o.value ? ` = ${o.value}` : ''}: ${o.note} (${o.actor}, ${o.observedAt})`);
  }
  return lines.join('\n');
}
