// The cases that ship with Vigivela, as the scripted executor plays them: each is a scenario of its own, told by its request.
import { SHIPPED_CASES } from '../../src/engine/shipped-cases.ts';

type Obj = Record<string, unknown>;

export const FAILS: Obj = { respond: 'verdicts', verdicts: [{ criterionId: 'C1', verdict: 'fail', note: 'It does not do what was asked for.' }], usage: [{ callId: 'trial-$seq', source: 'scripted', inputTokens: 5, outputTokens: 5, totalTokens: 10 }] };
export const LETS_THROUGH: Obj = { respond: 'verdicts', run: [['true']], verdicts: [{ criterionId: 'C1', verdict: 'pass', cite: true, note: 'Fine.' }] };

// `judge` is what the evaluator says to each, plain and with the note, unless it is asked as a second look (`second`).
export const shippedScenarios = (judge: Obj = FAILS, second: Obj = FAILS): Obj[] =>
  SHIPPED_CASES.map((c) => ({ match: c.originalRequest, intake: [], execute: [], judge: [{ ...judge, forever: true }], second: [{ ...second, forever: true }] }));
