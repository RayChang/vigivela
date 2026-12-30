// Which second look an order gets, worked out with the product's own lookChoices.  Usage: bun looks.ts
// "today": the models of every attempt. "then": rule 3 of the design. Exits 1 where a case with nothing else named differs.
import { claudeTable, lookChoices, type ModelTable } from '../../../src/executor/looks.ts';

const [OPUS, SONNET] = ['claude-opus-5-6', 'claude-sonnet-5-6'];
const tables: Record<string, ModelTable> = {
  'Claude, subscription': claudeTable({ mayFable: false }),
  'Claude, key': claudeTable({ mayFable: true }),
};
const first = (work: string[], table: ModelTable): string => {
  const c = lookChoices({ work, named: null }, table)[0]!;
  return `${c.model ?? 'default'}${c.effort === null ? '' : ` ${c.effort}`}`;
};
// draft and work: what the attempts report. usual: put in where a lighter model worked. own: planning has a model of its own.
const cases = [
  { name: 'nothing named', today: [OPUS, OPUS], then: [OPUS, OPUS], same: true },
  { name: 'a lighter model worked, none named', today: [OPUS, OPUS], then: [OPUS, SONNET, OPUS], same: true },
  { name: 'a lighter model worked, Opus named', today: [OPUS, OPUS], then: [OPUS, SONNET, OPUS], same: true },
  { name: 'the owner went from Opus to Sonnet', today: [OPUS, OPUS, SONNET], then: [OPUS, OPUS, SONNET], same: true },
  { name: 'Opus plans, Sonnet is the usual model', today: [OPUS, SONNET], then: [SONNET], same: false },
];
let bad = 0;
for (const [agent, table] of Object.entries(tables)) {
  for (const c of cases) {
    const [today, then] = [first(c.today, table), first(c.then, table)];
    if (c.same && today !== then) bad += 1;
    console.log(`${agent} | ${c.name} | today: ${today} | then: ${then}${c.same && today !== then ? ' | DIFFERS' : ''}`);
  }
}
process.exit(bad === 0 ? 0 : 1);
