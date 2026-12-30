// What a proposed change does to an agreement, line by line: only what differs.
import type { WorkOrder, WorkOrderField } from '../../core/contracts.ts';

function linesOf(order: WorkOrder, field: WorkOrderField): string[] {
  switch (field) {
    case 'goal':
    case 'context':
    case 'scope':
      return order[field] ? [order[field]] : [];
    case 'constraints':
    case 'doNotTouch':
    case 'requiredCapabilities':
    case 'stopConditions':
      return order[field] ?? [];
    case 'deliverables':
      return order.deliverables.map((d) => (d.description === '' ? d.path : `${d.path}: ${d.description}`));
    case 'criteria':
      // Approving a change approves the commands its criteria run.
      return order.criteria.map((c) => (c.check.kind === 'command' ? `${c.expected} (${c.check.run.join(' ')}${c.check.outside ? ', outside the wall' : ''})` : c.expected));
    case 'replaces':
      return (order.replaces ?? []).map((r) => `${r.expected} (${r.reason})`);
    case 'budget':
      return order.budget === null ? [] : [`${order.budget.maxAttempts} attempts, ${order.budget.maxTokens === null ? 'no token limit' : `${order.budget.maxTokens} tokens`}`];
    case 'impactStudy':
      return order.impactStudy === null ? [] : [`${order.impactStudy.metric} (${order.impactStudy.window})`];
  }
}

export interface FieldChange {
  field: WorkOrderField;
  out: string[];
  into: string[];
}

// A field that changed in a way its lines do not tell is there with none: the owner has to know that it did.
export const changesOf = (now: WorkOrder, then: WorkOrder, fields: readonly WorkOrderField[]): FieldChange[] =>
  fields.map((field) => {
    const [was, becomes] = [linesOf(now, field), linesOf(then, field)];
    return { field, out: was.filter((line) => !becomes.includes(line)), into: becomes.filter((line) => !was.includes(line)) };
  });
