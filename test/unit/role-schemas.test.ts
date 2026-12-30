// The schemas of the judging roles' answers (F1 of tasks/2026-12-15-judging-roles-live-findings): the validator the tests hold them to, the examples and the edges of each parser against them, and the keywords they use.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { INTAKE_SCHEMA, JUDGE_COMMANDS_EXAMPLE, JUDGE_COMMANDS_SCHEMA, parserAnswer as parseAnswer, ROLE_EXAMPLES, ROLE_SCHEMAS, toResponse, WORK_SCHEMA } from '../../src/executor/brief.ts';
import { parseExecutorResponse, type ExecutorRequest } from '../../src/executor/adapter.ts';
import { parseArbitrateResponse, parseJudgeCommands, parseJudgeResponse, parseNegotiateResponse, parseResolveResponse, type RoleRequest } from '../../src/executor/roles.ts';
import { CHECK_NAME, CHECK_NAME_PATTERN } from '../../src/project/checks-file.ts';
import { keywordsOf, limitsOf, violations } from '../helpers/schema.ts';

// The step the adapters share, with the capabilities of the adapters that play a role.
const parserAnswer = (request: RoleRequest, answer: Record<string, unknown>): Record<string, unknown> => parseAnswer(request, answer, ['workspace.write']);

test('the validator: for each keyword a value that holds and one that does not, and an unknown keyword throws', () => {
  assert.deepEqual(violations({ type: 'string' }, 'a'), []);
  assert.equal(violations({ type: 'string' }, 1).length, 1);
  assert.deepEqual(violations({ type: ['string', 'null'] }, null), []);
  assert.equal(violations({ type: ['string', 'null'] }, true).length, 1);
  assert.deepEqual(violations({ type: 'boolean' }, false), []);
  assert.equal(violations({ type: 'boolean' }, 'no').length, 1);
  assert.deepEqual(violations({ type: 'array' }, []), []);
  assert.equal(violations({ type: 'array' }, {}).length, 1);
  assert.deepEqual(violations({ type: 'object' }, {}), []);
  assert.equal(violations({ type: 'object' }, []).length, 1);
  assert.deepEqual(violations({ enum: ['a', 'b'] }, 'b'), []);
  assert.equal(violations({ enum: ['a', 'b'] }, 'c').length, 1);
  const object = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false };
  assert.deepEqual(violations(object, { a: 'x' }), []);
  assert.deepEqual(violations(object, {}), ['$: "a" is required']);
  assert.deepEqual(violations(object, { a: 1 }), ['$.a: expected string, got other']);
  assert.deepEqual(violations(object, { a: 'x', b: 'y' }), ['$: "b" is not a property of the schema']);
  assert.deepEqual(violations({ type: 'object', properties: { a: { type: 'string' } } }, { a: 'x', b: 1 }), [], 'an extra property is free where additionalProperties is not false');
  const items = { type: 'array', items: { type: 'string' } };
  assert.deepEqual(violations(items, ['a', 'b']), []);
  assert.deepEqual(violations(items, ['a', 2]), ['$[1]: expected string, got other']);
  assert.deepEqual(violations({ type: 'string', pattern: '^a+$' }, 'aa'), []);
  assert.deepEqual(violations({ type: 'string', pattern: '^a+$' }, 'ab'), ['$: "ab" does not match ^a+$']);
  assert.deepEqual(violations({ type: ['string', 'null'], pattern: '^a+$' }, null), [], 'a pattern holds for strings only');
  for (const schema of [{ anyOf: [] }, { $ref: '#/x' }, { minLength: 1 }, { type: 'string', maxLength: 3 }, { type: 'number' }]) {
    assert.throws(() => violations(schema, 'x'), /not supported/, JSON.stringify(schema));
  }
  assert.throws(() => violations({ type: 'object', properties: { a: { format: 'x' } } }, { a: 'x' }), /not supported/, 'a nested keyword too');
});

test('every example of a role holds against the schema of that role', () => {
  const role = {
    negotiateAgree: 'negotiate',
    negotiateObject: 'negotiate',
    judge: 'judge',
    arbitrate: 'arbitrate',
    resolveApproach: 'resolve',
    resolveChange: 'resolve',
    resolveImpossible: 'resolve',
    resolveAnswer: 'resolve',
  } as const;
  assert.deepEqual(Object.keys(role).sort(), Object.keys(ROLE_EXAMPLES).sort());
  for (const [name, purpose] of Object.entries(role)) assert.deepEqual(violations(ROLE_SCHEMAS[purpose], ROLE_EXAMPLES[name as keyof typeof ROLE_EXAMPLES]), [], name);
});

test('the first step of a judgment by Claude Code: its example holds against its schema and its parser, and the parser refuses what is out of shape', () => {
  // The test validator knows no number type (the other schemas hold none): the one number, the time limit, is held apart.
  const { timeoutSeconds, ...others } = JUDGE_COMMANDS_SCHEMA.properties.commands.items.properties;
  assert.deepEqual(timeoutSeconds, { type: 'number' });
  const withoutTimeout = { ...JUDGE_COMMANDS_SCHEMA, properties: { ...JUDGE_COMMANDS_SCHEMA.properties, commands: { ...JUDGE_COMMANDS_SCHEMA.properties.commands, items: { ...JUDGE_COMMANDS_SCHEMA.properties.commands.items, properties: others } } } };
  assert.deepEqual(violations(withoutTimeout, { ...JUDGE_COMMANDS_EXAMPLE, commands: JUDGE_COMMANDS_EXAMPLE.commands.map(({ criterionId, argv }) => ({ criterionId, argv })) }), []);
  assert.equal(violations(withoutTimeout, { kind: 'commands', commands: [{ criterionId: 'H1', argv: 'cat' }] }).length, 1);
  const asked = new Set(['H1']);
  assert.deepEqual(parseJudgeCommands(JUDGE_COMMANDS_EXAMPLE, asked), [{ criterionId: 'H1', argv: ['cat', 'RELEASE-NOTES.md'], timeoutSeconds: 30 }]);
  assert.deepEqual(parseJudgeCommands({ kind: 'commands', commands: [] }, asked), [], 'no command is an answer');
  const one = { criterionId: 'H1', argv: ['echo', 'x'] };
  assert.equal(parseJudgeCommands({ kind: 'commands', commands: Array.from({ length: 20 }, () => one) }, asked).length, 20);
  for (const bad of [
    null,
    { kind: 'verdicts', commands: [] },
    { kind: 'error', message: 'x', retryable: false },
    { kind: 'commands' },
    { kind: 'commands', commands: Array.from({ length: 21 }, () => one) },
    { kind: 'commands', commands: [{ criterionId: 'Z', argv: ['echo'] }] },
    { kind: 'commands', commands: [{ criterionId: 'H1', argv: [] }] },
    { kind: 'commands', commands: [{ criterionId: 'H1', argv: [''] }] },
    { kind: 'commands', commands: [{ criterionId: 'H1', argv: ['echo', 1] }] },
    { kind: 'commands', commands: [{ criterionId: 'H1', argv: ['echo'], timeoutSeconds: 0 }] },
    { kind: 'commands', commands: [{ criterionId: 'H1', argv: ['echo'], timeoutSeconds: '5' }] },
  ]) assert.throws(() => parseJudgeCommands(bad, asked), /Executor response/, JSON.stringify(bad)?.slice(0, 80));
});

test('an answer with an unknown kind, an unnamed property or a value of the wrong type has a violation, for each role', () => {
  const base = { negotiate: ROLE_EXAMPLES.negotiateAgree, judge: ROLE_EXAMPLES.judge, arbitrate: ROLE_EXAMPLES.arbitrate, resolve: ROLE_EXAMPLES.resolveApproach } as const;
  const wrongType = { negotiate: { procedures: 'none' }, judge: { verdicts: {} }, arbitrate: { rules: 'change.widenWithin' }, resolve: { evidence: 'src/parse.ts' } } as const;
  for (const purpose of ['negotiate', 'judge', 'arbitrate', 'resolve'] as const) {
    const schema = ROLE_SCHEMAS[purpose];
    assert.deepEqual(violations(schema, base[purpose]), [], purpose);
    assert.equal(violations(schema, { ...base[purpose], kind: 'unknown' }).length, 1, `${purpose}: kind`);
    assert.equal(violations(schema, { ...base[purpose], extra: 'x' }).length, 1, `${purpose}: property`);
    assert.equal(violations(schema, { ...base[purpose], ...wrongType[purpose] }).length, 1, `${purpose}: type`);
  }
});

// The proposal of a worker's schema with a criterion of every check, and a null scope.
// What a draft says besides, and a change does not have to.
const DRAFTED = { title: 'T', context: null, doNotTouch: [], workKind: { kind: 'clear', reason: 'One entry.', shownBy: 'D' } };

const EVERY_CHECK = {
  goal: 'Write the entry.',
  scope: null,
  constraints: [],
  deliverables: [],
  criteria: [
    { id: 'A', expected: 'exists', check: 'file_exists', path: 'docs/a.md' },
    { id: 'B', expected: 'has text', check: 'text_contains', path: 'docs/a.md', text: 'x' },
    { id: 'C', expected: 'no text', check: 'text_absent', path: 'docs/a.md', text: 'y' },
    { id: 'D', expected: 'lints', check: 'command', name: 'lint' },
    { id: 'E', expected: 'reads well', check: 'human', instructions: 'Read it.' },
    { id: 'F', expected: 'looks right', check: 'human', instructions: 'Look at it.', needsPerson: true },
  ],
  stopConditions: [],
} as const;

// Only what the conversion reads of a request: its purpose and, for a resolver, the agreement in force.
const requestOf = (purpose: RoleRequest['purpose']): RoleRequest => ({ purpose, workOrder: { budget: { maxTokens: null, maxAttempts: 2 }, impactStudy: null } }) as unknown as RoleRequest;

// One and the same value: it has no violation against the schema of its role, and it is what goes through the conversion into the parser.
function taken(purpose: RoleRequest['purpose'], answer: unknown): Record<string, unknown> {
  assert.deepEqual(violations(ROLE_SCHEMAS[purpose], answer), [], JSON.stringify(answer).slice(0, 120));
  return parserAnswer(requestOf(purpose), answer as Record<string, unknown>);
}

test('the answers each parser takes at its edges hold against its schema, so that no schema is narrower than its parser', () => {
  const human = new Set(['H1']);
  // negotiate
  for (const answer of [
    { kind: 'agree' },
    { kind: 'agree', procedures: [], needsPerson: [] },
    { kind: 'agree', procedures: [{ criterionId: 'H1', procedure: 'Read it.' }] },
    { kind: 'object', objections: [{ field: 'criteria', mustSay: 'Name the file.' }] },
    { kind: 'object', objections: [{ field: 'workKind', mustSay: 'Its cause is not known.' }] },
  ]) {
    assert.notEqual(parseNegotiateResponse(taken('negotiate', answer), human).kind, 'error', JSON.stringify(answer));
  }
  // judge
  for (const answer of [
    { kind: 'verdicts', verdicts: [] },
    { kind: 'verdicts', verdicts: [{ criterionId: 'H1', verdict: 'cannot_judge', runs: [], how: 'read', note: 'No way to tell.' }] },
    { kind: 'verdicts', verdicts: [], findings: [{ criterionId: 'H1', path: 'src/a.ts', what: 'Line 3 drops the last item.', before: false }] },
    { kind: 'verdicts', verdicts: [{ criterionId: 'H1', verdict: 'fail', runs: ['run_1', 'run_2'], how: 'ran', note: 'It does not.' }] },
  ]) {
    assert.equal(parseJudgeResponse(taken('judge', answer), new Set(['H1'])).kind, 'verdicts', JSON.stringify(answer));
  }
  // arbitrate
  for (const verdict of ['allow', 'deny', 'escalate']) {
    assert.equal(parseArbitrateResponse(taken('arbitrate', { kind: 'decision', verdict, rules: [], reason: 'Because.' })).kind, 'decision', verdict);
  }
  // resolve: a change is given as the model is shown it, and the adapter converts it for the parser.
  for (const [answer, question] of [
    [{ kind: 'approach', approach: 'Fix it.' }, false],
    [{ kind: 'approach', approach: 'Fix it.', evidence: [] }, false],
    [{ kind: 'change', proposal: EVERY_CHECK, reason: 'The agreement must change.' }, false],
    [{ kind: 'impossible', reason: 'No.', options: [] }, false],
    [{ kind: 'impossible', reason: 'No.' }, true],
    [{ kind: 'answer', answer: 'bun test', assumed: true }, true],
    [{ kind: 'answer', answer: 'bun test', assumed: false, evidence: [] }, true],
  ] as const) {
    const parsed = parseResolveResponse(taken('resolve', answer), question);
    assert.equal(parsed.kind, answer.kind, JSON.stringify(answer));
  }
});

test('every example of every kind of every role is taken by the role\'s parser after the conversion, as the value that holds against the schema', () => {
  const human = new Set(['H1', 'H2']);
  assert.notEqual(parseNegotiateResponse(taken('negotiate', ROLE_EXAMPLES.negotiateAgree), human).kind, 'error');
  assert.notEqual(parseNegotiateResponse(taken('negotiate', ROLE_EXAMPLES.negotiateObject), human).kind, 'error');
  assert.equal(parseJudgeResponse(taken('judge', ROLE_EXAMPLES.judge), new Set(['H1']), true).kind, 'verdicts');
  assert.equal(parseArbitrateResponse(taken('arbitrate', ROLE_EXAMPLES.arbitrate)).kind, 'decision');
  assert.equal(parseResolveResponse(taken('resolve', ROLE_EXAMPLES.resolveApproach), false).kind, 'approach');
  assert.equal(parseResolveResponse(taken('resolve', ROLE_EXAMPLES.resolveChange), false).kind, 'change');
  assert.equal(parseResolveResponse(taken('resolve', ROLE_EXAMPLES.resolveImpossible), false).kind, 'impossible');
  assert.equal(parseResolveResponse(taken('resolve', ROLE_EXAMPLES.resolveAnswer), true).kind, 'answer');
});

test('the counting of the provider\'s limits, on a schema with counts known by hand', () => {
  const schema = {
    type: 'object',
    properties: {
      a: { type: 'string' },
      b: { type: ['string', 'null'] },
      c: { type: 'object', properties: { d: { type: 'string' }, e: { type: 'object', properties: { f: { type: 'boolean' } } } }, required: ['d'] },
      g: { type: 'array', items: { type: 'object', properties: { h: { type: 'string' }, i: { type: ['string', 'null'] } }, required: ['h'] } },
    },
    required: ['a'],
  };
  // Optional: b, c, e, f, g, i. Union: b, i.
  assert.deepEqual(limitsOf(schema), { optional: 6, union: 2 });
  assert.deepEqual(limitsOf({ type: 'object', properties: { a: { type: 'string' } }, required: ['a'] }), { optional: 0, union: 0 });
  assert.deepEqual(limitsOf({ type: 'object', properties: { a: { type: 'string' } } }), { optional: 1, union: 0 });
  assert.deepEqual(limitsOf({ type: 'string' }), { optional: 0, union: 0 });
});

test('every answer schema stays inside the provider\'s limits of 24 optional properties and 16 properties with a union type', () => {
  const schemas = { intake: INTAKE_SCHEMA, work: WORK_SCHEMA, ...ROLE_SCHEMAS };
  for (const [name, schema] of Object.entries(schemas)) {
    const { optional, union } = limitsOf(schema);
    assert.ok(optional <= 24, `${name}: ${optional} optional properties`);
    assert.ok(union <= 16, `${name}: ${union} properties with a union type`);
  }
});

test('the schemas of the roles use only the keywords that the intake and work schemas use, which the provider has taken in live runs', () => {
  // But for `pattern`, which the model API's documentation lists and no live run on it has shown yet (2026-12-19).
  const known = new Set([...keywordsOf(INTAKE_SCHEMA), ...keywordsOf(WORK_SCHEMA)]);
  const used = new Set<string>();
  for (const schema of Object.values(ROLE_SCHEMAS)) keywordsOf(schema, used);
  assert.ok(used.size > 0);
  for (const keyword of used) assert.ok(known.has(keyword), keyword);
});

test('a proposal names a check by a name in the form of a registered one, at intake, in a change of the work and in a change of the resolver', () => {
  const proposal = (name: string) => ({
    goal: 'G',
    scope: null,
    constraints: [],
    deliverables: [{ path: 'a.txt', description: 'A.' }],
    criteria: [{ id: 'A', expected: 'It holds.', check: 'command', name }],
    stopConditions: [],
  });
  const answers = {
    intake: [INTAKE_SCHEMA, (name: string) => ({ outcome: 'proposal', proposal: { ...proposal(name), ...DRAFTED } }), '$.proposal'],
    work: [WORK_SCHEMA, (name: string) => ({ outcome: 'change', change: { reason: 'R', proposal: proposal(name) } }), '$.change.proposal'],
    resolve: [ROLE_SCHEMAS.resolve, (name: string) => ({ kind: 'change', proposal: proposal(name), reason: 'R' }), '$.proposal'],
  } as const;
  for (const [step, [schema, answer, at]] of Object.entries(answers)) {
    assert.deepEqual(violations(schema, answer('total')), [], step);
    assert.deepEqual(violations(schema, answer('check:total')), [`${at}.criteria[0].name: "check:total" does not match ${CHECK_NAME_PATTERN}`], step);
  }
});

test('an empty name is no fault where the check needs none, and is the service\'s to refuse where it does', () => {
  const answer = (name: string | undefined) => ({ outcome: 'proposal', proposal: { ...EVERY_CHECK, ...DRAFTED, criteria: EVERY_CHECK.criteria.map((c) => (c.check === 'command' || name === undefined ? c : { ...c, name })) } });
  const intake = { purpose: 'intake', workOrder: null } as unknown as ExecutorRequest;
  const read = (value: unknown) => parseExecutorResponse(toResponse(value as Record<string, unknown>, intake, { maxTokens: null, maxAttempts: 2 }, ['workspace.write']));
  assert.deepEqual(violations(INTAKE_SCHEMA, answer('')), []);
  assert.deepEqual(read(answer('')), read(answer(undefined)), 'it is read as one that was left out');
  const unnamed = { outcome: 'proposal', proposal: { ...EVERY_CHECK, ...DRAFTED, criteria: [{ id: 'D', expected: 'lints', check: 'command', name: '' }] } };
  assert.deepEqual(violations(INTAKE_SCHEMA, unnamed), []);
  assert.throws(() => read(unnamed), /criteria\[0\]\.check\.name/);
});

test('the pattern for a check name says what the service accepts, but for the length and the empty name, and only in the terms the model API documents', () => {
  const pattern = new RegExp(CHECK_NAME_PATTERN, 'u');
  // Every character at the start and after it, then whole names.
  const names = Array.from({ length: 0x180 }, (_, i) => String.fromCharCode(i)).flatMap((c) => [c, `a${c}`, `a${c}b`]);
  names.push('tests', 'unit-tests', 'a.b_c-1', '0', 'check:total', 'Total', '-a', 'a b', 'tests\n', '\u{1F600}', 'a'.repeat(64));
  for (const name of names) assert.equal(pattern.test(name), CHECK_NAME.test(name), JSON.stringify(name));
  assert.equal(CHECK_NAME.test('a'.repeat(65)), false, 'the length is the service\'s to check');
  assert.equal(pattern.test('a'.repeat(65)), true);
  assert.equal(CHECK_NAME.test(''), false, 'and so is a name that is missing');
  assert.equal(pattern.test(''), true);
  assert.match(CHECK_NAME_PATTERN, /^\^\((\[[a-z0-9._-]+\]\*?)+\)\?\$$/, 'anchors, a group, character classes, "*" and "?"');
});

test('an agent offers answers and says a title and a question in the owner\'s language as well; what is out of shape there is left out, and the answer stands', () => {
  const limits = { maxTokens: null, maxAttempts: 2 };
  const read = (value: Record<string, unknown>, language?: string) => {
    const request = { purpose: 'intake', workOrder: null, ...(language === undefined ? {} : { language }) } as unknown as ExecutorRequest;
    return parseExecutorResponse(toResponse(value, request, limits, ['workspace.write']));
  };
  const asks = (more: object) => ({ outcome: 'question', question: { question: 'Which rate?', evidence: [], expectedDecision: 'One.', category: 'other', ...more } });
  const day = { answer: 'Of the day', recommended: true, answerTranslated: '當天的' };
  const fixed = { answer: 'A fixed one', recommended: true, answerTranslated: ' ' };
  const full = asks({ choices: [day, fixed], questionTranslated: '哪一種匯率？' });
  assert.deepEqual(violations(INTAKE_SCHEMA, full), []);
  assert.deepEqual(violations(WORK_SCHEMA, full), []);
  const got = (value: Record<string, unknown>, language?: string) => {
    const response = read(value, language);
    assert.equal(response.kind, 'needsDecision');
    return response.kind === 'needsDecision' ? [response.choices, response.questionIn] : [];
  };
  // One of them at most is recommended, and a translation that is empty is none.
  assert.deepEqual(got(full, 'zh-TW'), [[{ answer: 'Of the day', recommended: true, answerIn: '當天的' }, { answer: 'A fixed one', recommended: false }], { language: 'zh-TW', text: '哪一種匯率？' }]);
  // Without a language of the owner's nothing is taken for a translation.
  assert.deepEqual(got(full), [[{ answer: 'Of the day', recommended: true }, { answer: 'A fixed one', recommended: false }], undefined]);
  for (const choices of [[day], [day, fixed, day, fixed, day], [day, { answer: '' }], 'yes', null]) assert.deepEqual(got(asks({ choices, questionTranslated: 7 }), 'de'), [undefined, undefined], JSON.stringify(choices));

  const drafted = (more: object) => ({ outcome: 'proposal', proposal: { ...EVERY_CHECK, ...DRAFTED, ...more } });
  assert.deepEqual(violations(INTAKE_SCHEMA, drafted({ titleTranslated: '匯率' })), []);
  const titled = (more: object, language?: string) => {
    const response = read(drafted(more), language);
    return response.kind === 'result' ? response.proposal?.titleIn : response.kind;
  };
  assert.deepEqual([titled({ titleTranslated: '匯率' }, 'zh-TW'), titled({ titleTranslated: '匯率' }), titled({}, 'zh-TW')], [{ language: 'zh-TW', text: '匯率' }, undefined, undefined]);
});
