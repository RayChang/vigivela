// Which second look an order gets, worked out with the product's own lookChoices.  Usage: bun looks.ts
// "today" is the list the engine gives now, for the same order worked by the usual model. "then" is rule 3 of the design.
// Exits 1 where they differ although planning has no model of its own, or where the second look at a large order is weaker than its work.
import { claudeTable, codexTable, lookChoices, weakerThanWork, type ModelTable } from '../../../src/executor/looks.ts';

interface Order {
  name: string;
  draft: string; // what the draft's call reported
  work: string[]; // what each attempt reported
  usual: string[]; // the same attempts, had the usual model made them all
  model: string | null; // the usual model where the owner named it
  lighter?: true; // an attempt was the lighter model's
  planning?: true; // planning has a model of its own
}

// Rule 3: the draft's model only where planning has none of its own; the usual model put in where a lighter one worked.
const rule3 = (o: Order): string[] => [...(o.planning ? [] : [o.draft]), ...o.work, ...(o.lighter && o.model !== null ? [o.model] : [])];

const orders = (usual: string, lighter: string): Order[] => [
  { name: 'nothing named', draft: usual, work: [usual], usual: [usual], model: null },
  { name: 'lighter worked, no model named', draft: usual, work: [lighter], usual: [usual], model: null, lighter: true },
  { name: 'lighter worked, model named', draft: usual, work: [lighter], usual: [usual], model: usual, lighter: true },
  { name: 'lighter worked, then the usual one', draft: usual, work: [lighter, usual], usual: [usual, usual], model: null, lighter: true },
  { name: 'the owner went down on the way', draft: usual, work: [usual, lighter], usual: [usual, lighter], model: lighter },
  { name: 'usual plans, lighter is the work\'s own', draft: usual, work: [lighter], usual: [lighter], model: lighter, planning: true },
];
const effort = { efforts: ['low', 'medium', 'high', 'xhigh'], standard: 'medium' };
const ids = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-6', opus: 'claude-opus-5-6', fable: 'claude-fable-5-2' }; // model-api.ts
const offered = ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6.2-sol', 'gpt-6.3-astra'].map((model) => ({ model, ...effort }));
const agents: [string, ModelTable, Order[]][] = [
  ['Claude, subscription', claudeTable({ mayFable: false }), orders('claude-opus-5-6', 'claude-sonnet-5-6')],
  ['Claude, key', claudeTable({ mayFable: true }), orders('claude-opus-5-6', 'claude-sonnet-5-6')],
  ['model API', claudeTable({ mayFable: true, ids, effort: 'high' }), orders('claude-opus-5-6', 'claude-sonnet-5-6')],
  ['Codex', codexTable(offered), orders('gpt-6.2-sol', 'gpt-6.1-terra')],
  ['a name no table knows', claudeTable({ mayFable: false }), orders('claude-new-9', 'claude-new-9').filter((o) => !o.lighter)],
];
const choices = (work: string[], table: ModelTable): string =>
  lookChoices({ work, named: null }, table).map((c) => `${c.model ?? 'default'}${c.effort === null ? '' : ` ${c.effort}`}`).join(' > ');
let bad = 0;
for (const [agent, table, list] of agents) {
  for (const o of list) {
    const [today, then] = [choices([o.draft, ...o.usual], table), choices(rule3(o), table)];
    const differs = today !== then;
    if (differs && !o.planning) bad += 1;
    console.log(`${agent} | ${o.name} | ${differs ? `today ${today} | then ${then}` : `the same: ${then}`}`);
  }
}
// A large order: drafted by the usual model, worked by the one a tier above, which is looked up with the owner's word for Fable
// (the switch). The second look must not be weaker than the work.
const allowed = [claudeTable({ mayFable: true }), claudeTable({ mayFable: true }), claudeTable({ mayFable: true, ids, effort: 'high' }), codexTable(offered)];
for (const [n, usual] of ['claude-opus-5-6', 'claude-opus-5-6', 'claude-opus-5-6', 'gpt-6.2-sol'].entries()) {
  const [agent, table] = agents[n]!;
  const above = (table.tier(usual) ?? 0) + 1;
  const stronger = allowed[n]!.at(above);
  const work = stronger === null ? [usual] : [usual, stronger];
  const second = lookChoices({ work, named: null }, table)[0]!;
  const wrong = stronger === null || weakerThanWork(second.model, work, table);
  if (wrong) bad += 1;
  console.log(`${agent} | a large order | without the switch ${table.at(above) ?? 'none'}, with it ${stronger ?? 'none'} | looks: ${choices(work, table)}${wrong ? ' | WRONG' : ''}`);
}
process.exit(bad === 0 ? 0 : 1);
