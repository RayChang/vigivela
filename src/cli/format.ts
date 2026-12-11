// Human-readable output. Every command also has a --json form that prints the
// public record unchanged; these functions only render it for people.
import type {
  InitPreview,
  InitResult,
  OrderList,
  OrderStatus,
  ProjectSource,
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
    ['question', s.pendingQuestion ?? 'none'],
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
