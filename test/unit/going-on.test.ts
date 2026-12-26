// What an order that goes on from a closed one takes over is agreed like everything else it delivers.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import type { WorkOrder } from '../../src/core/contracts.ts';
import { withTakenOver, type GoesOn } from '../../src/engine/going-on.ts';
import { goesOnSection } from '../../src/executor/brief.ts';

test('the draft lists each file that is taken over, but for those it covers already and those that are not to be touched', () => {
  const draft = { deliverables: [{ path: 'src', description: 'the source' }, { path: 'a.txt', description: 'a' }], doNotTouch: ['kept', 'b.txt'] } as unknown as WorkOrder;
  const goesOn: GoesOn = { from: 'ord_1', files: ['a.txt', 'a.txt.bak', 'src/x.ts', 'kept/y.ts', 'b.txt'], removed: ['old.txt', 'src/old.ts'], notTaken: [{ path: 'c.txt', why: 'clash' }] };
  assert.deepEqual(withTakenOver(draft, goesOn).deliverables.slice(2), [
    { path: 'a.txt.bak', description: 'Changed by order ord_1, which this one goes on from.' },
    { path: 'old.txt', description: 'Removed by order ord_1, which this one goes on from.' },
  ]);
  assert.equal(withTakenOver(draft, null), draft);
  assert.equal(withTakenOver(draft, { ...goesOn, files: ['a.txt'], removed: [] }), draft);
});

test('who drafts is told that the files will be there, and who works that they are', () => {
  const goesOn = { orderId: 'ord_1', closed: 'failed: Out of attempts.', files: Array.from({ length: 203 }, (_, i) => `f${i}.txt`), removed: ['old.txt'], notTaken: [{ path: 'c.txt', why: 'it was changed on the main line too' }], found: ['It shouts (fail: it whispers)'] };
  const [drafting = ''] = goesOnSection({ purpose: 'intake', goesOn });
  assert.match(drafting, /Order ord_1 was closed \(failed: Out of attempts\.\)\. The files below are put in place as it left them before the work begins; the project you read does not hold them yet\./);
  const [working = ''] = goesOnSection({ purpose: 'execute', goesOn });
  assert.match(working, /The files below are in place as it left them[\s\S]*- f199\.txt\n- and 3 more\n\nRemoved:\n- old\.txt\n\nNot taken over:\n- c\.txt: it was changed on the main line too\n\nWhat its last review did not pass:\n- It shouts \(fail: it whispers\)\n$/);
  assert.deepEqual(goesOnSection({ purpose: 'execute' }), []);
});
