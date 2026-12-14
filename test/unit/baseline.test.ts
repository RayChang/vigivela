import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Criterion, Deliverable } from '../../src/core/contracts.ts';
import { baselineWarnings, takeBaseline } from '../../src/engine/checks.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

const NOW = '2026-12-12T00:00:00.000Z';
const exists = (id: string, path: string): Criterion => ({ id, expected: `${path} exists`, check: { kind: 'tool', tool: 'file_exists', path } });
const deliverable = (path: string): Deliverable => ({ path, description: path });

test('a deliverable is read by a check that names it or a file under it, and by nothing else', async () => {
  const root = await makeTempDir('vgv-baseline-');
  await mkdir(join(root, 'docs'));
  await writeFile(join(root, 'docs', 'a.md'), 'a\n');
  const baseline = takeBaseline(
    root,
    {
      criteria: [exists('A', 'docs/a.md'), exists('B', 'report.txt'), { id: 'H', expected: 'reads well', check: { kind: 'human', instructions: 'Read it.' } }],
      // doc is a prefix of docs but not its parent; report is a prefix of report.txt.
      deliverables: [deliverable('docs/a.md'), deliverable('docs'), deliverable('doc'), deliverable('report.txt'), deliverable('report'), deliverable('docs/a.md/extra')],
    },
    NOW,
    [],
  );
  assert.deepEqual(baseline.uncheckedDeliverables, ['doc', 'report', 'docs/a.md/extra']);
  assert.deepEqual(
    baseline.criteria.map((c) => [c.criterionId, c.result]),
    [
      ['A', 'pass'],
      ['B', 'fail'],
    ],
  );
  assert.deepEqual(baseline.alreadyPassing, ['A']);
  assert.equal(baseline.checkedAt, NOW);
});

test('an agreement without tool criteria has an empty baseline that still names every deliverable', async () => {
  const root = await makeTempDir('vgv-baseline-');
  const baseline = takeBaseline(root, { criteria: [{ id: 'H', expected: 'reads well', check: { kind: 'human', instructions: 'Read it.' } }], deliverables: [deliverable('note.md')] }, NOW, []);
  assert.deepEqual(baseline, { checkedAt: NOW, criteria: [], alreadyPassing: [], uncheckedDeliverables: ['note.md'] });
  // Nothing passes, so the "every tool criterion" sentence must not appear.
  assert.deepEqual(baselineWarnings(baseline), ['No tool check reads: note.md.']);
  assert.deepEqual(baselineWarnings(null), []);
});
