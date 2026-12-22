// The drill registry (test/drills.json): every drill file is entered with the
// count of places that start a service, and every fixed wait written in the
// usual spelling is either gone or on the allowed list with its reason.
//
// It reads files only: no clock, nothing started, so it is instant and never
// flaky. It is an aid, not a wall. Its limits, plainly:
// - `covers` is free text. The check sees that it is there and not copied,
//   not whether it is true or whether two sentences mean the same.
// - `services` is edited by the same hand that adds the test. The check forces
//   the edit; it does not judge it. It counts call sites in the text: a call
//   in a loop counts once, and a wrapper with a new name is not counted.
// - The wait check matches the usual spelling only. A number kept in a
//   constant, a computed value, a wait passed to a helper, a shell `sleep` in
//   a string or a loop of short sleeps passes it. The time budget measures
//   the result.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// Slice 4 of the test overhaul wrote `covers` and `whyNotUnit` for every
// file (2026-12-23), each drafted from a full reading of its file and reviewed;
// from then on a placeholder is red.
const SLICE_4_DONE = true;
const PLACEHOLDER = 'to be written in slice 4';

const ROOT = join(import.meta.dir, '..', '..');
const SELF = 'test/unit/drill-registry.test.ts';

type Drill = {
  covers: string;
  whyNotUnit: string;
  services: number;
  alone?: { reason: string };
  raisedLimits: Array<{ limit: string; test: string; needed: unknown; load: unknown; reason: string }>;
};
type Wait = { file: string; text: string; reason: string };
const registry = JSON.parse(readFileSync(join(ROOT, 'test/drills.json'), 'utf8')) as { drills: Record<string, Drill>; waits: Wait[] };

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(ROOT, dir)).sort()) {
    const path = `${dir}/${name}`;
    if (statSync(join(ROOT, path)).isDirectory()) out.push(...walk(path));
    else out.push(path);
  }
  return out;
}

const drillFiles = [...walk('test/integration'), ...walk('test/contract')].filter((path) => path.endsWith('.test.ts'));
const SERVICE_CALL = /\b(?:setup|setupClaude|setupModel|makeSandbox|startService)\(/g;
const ORDER = 'Ask in this order: can the new check be a unit test; can it be a case in an existing test of the same behaviour; only then add the service and change the number, with the reason in the commit.';

test('every drill file has an entry, and every entry names an existing file', () => {
  const entered = Object.keys(registry.drills);
  for (const file of drillFiles) {
    assert.ok(entered.includes(file), `${file} has no entry in test/drills.json. ${ORDER} A kept file needs covers, whyNotUnit, services and raisedLimits.`);
  }
  for (const file of entered) {
    assert.ok(drillFiles.includes(file), `test/drills.json has an entry for ${file}, which is not a *.test.ts file under test/integration or test/contract. Remove the entry (or fix the path).`);
  }
});

test('covers and whyNotUnit are written, and no two entries cover the same thing', () => {
  const seen = new Map<string, string>();
  for (const [file, drill] of Object.entries(registry.drills)) {
    for (const field of ['covers', 'whyNotUnit'] as const) {
      const value = drill[field];
      assert.ok(typeof value === 'string' && value.trim() !== '', `${file}: ${field} must be a non-blank sentence.`);
      if (value === PLACEHOLDER) {
        assert.ok(!SLICE_4_DONE, `${file}: ${field} is still the placeholder "${PLACEHOLDER}", and slice 4 has ended. Write it from reading the file.`);
      }
    }
    if (drill.covers === PLACEHOLDER) continue;
    const other = seen.get(drill.covers);
    assert.equal(other, undefined, `${file} and ${other} have the same covers text. Say what only this file shows end to end, or fold the two into one file.`);
    seen.set(drill.covers, file);
  }
});

test('services equals the count of places that start a service in the file text', () => {
  for (const [file, drill] of Object.entries(registry.drills)) {
    const counted = (readFileSync(join(ROOT, file), 'utf8').match(SERVICE_CALL) ?? []).length;
    assert.equal(counted, drill.services, `${file}: ${counted} places start a service or a sandbox (setup, setupClaude, setupModel, makeSandbox, startService), test/drills.json records ${drill.services}. ${ORDER}`);
  }
});

test('alone and raisedLimits are written the way the registry says', () => {
  for (const [file, drill] of Object.entries(registry.drills)) {
    if (drill.alone !== undefined) {
      assert.ok(typeof drill.alone.reason === 'string' && drill.alone.reason.trim() !== '', `${file}: alone needs a non-blank reason (why this file must not run beside others).`);
    }
    assert.ok(Array.isArray(drill.raisedLimits), `${file}: raisedLimits must be an array (empty when no harness limit was raised).`);
    for (const entry of drill.raisedLimits) {
      for (const key of ['limit', 'test', 'needed', 'load', 'reason'] as const) {
        assert.ok(entry[key] !== undefined && entry[key] !== null && String(entry[key]).trim() !== '', `${file}: a raisedLimits entry needs "${key}".`);
      }
    }
  }
});

// The usual spellings of a fixed wait, with a literal number (underscores allowed).
const NUM = '(\\d[\\d_]*)';
const toNumber = (text: string): number => Number(text.replaceAll('_', ''));
function isFixedWait(line: string): boolean {
  for (const m of line.matchAll(new RegExp(`setTimeout\\(\\s*\\w+\\s*,\\s*${NUM}\\s*\\)`, 'g'))) if (toNumber(m[1]!) >= 1000) return true;
  for (const m of line.matchAll(new RegExp(`Bun\\.sleep\\(\\s*${NUM}\\s*\\)`, 'g'))) if (toNumber(m[1]!) >= 1000) return true;
  for (const m of line.matchAll(new RegExp(`\\bdelayMs:\\s*${NUM}`, 'g'))) if (toNumber(m[1]!) >= 1000) return true;
  for (const m of line.matchAll(new RegExp(`(['"])--call-timeout\\1\\s*,\\s*(['"])${NUM}\\2`, 'g'))) if (toNumber(m[3]!) > 2) return true;
  return false;
}

test('every fixed wait in the usual spelling is on the allowed list with its reason', () => {
  const hits: Array<{ file: string; line: number; text: string }> = [];
  for (const file of walk('test').filter((path) => path.endsWith('.ts') && path !== SELF)) {
    readFileSync(join(ROOT, file), 'utf8').split('\n').forEach((text, index) => {
      if (isFixedWait(text)) hits.push({ file, line: index + 1, text: text.trim() });
    });
  }
  const advice = 'Wait for the condition instead (a release file, a counted look, a settable test time in src/core/test-times.ts), or, if the wait is what the test checks or is never waited out, add the line to "waits" in test/drills.json with its reason.';
  for (const wait of registry.waits) {
    assert.ok(typeof wait.reason === 'string' && wait.reason.trim() !== '', `waits entry for ${wait.file} ("${wait.text}") needs a non-blank reason.`);
    assert.ok(wait.text.trim() !== '', `waits entry for ${wait.file} has a blank text.`);
  }
  for (const hit of hits) {
    const listed = registry.waits.some((wait) => wait.file === hit.file && hit.text.includes(wait.text));
    assert.ok(listed, `${hit.file}:${hit.line} has a fixed wait: ${hit.text}\n${advice}`);
  }
  for (const wait of registry.waits) {
    const matching = hits.filter((hit) => hit.file === wait.file && hit.text.includes(wait.text));
    assert.equal(matching.length, 1, `waits entry (${wait.file}, "${wait.text}") matches ${matching.length} fixed-wait lines, and it must match exactly one. Remove it if the wait is gone; a copied line needs an entry of its own with a text that tells the two apart.`);
  }
});
