// The remedy for a missing tool of the wall names the command that installs it
// on this system, for the owner to run; the service runs none of them.

import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installRemedy } from '../../src/engine/wall.ts';

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// A directory of stand-ins with the given names, to be a PATH.
function pathWith(...programs: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'vgv-install-'));
  made.push(dir);
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  for (const name of programs) writeFileSync(join(bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  return bin;
}

const admin = process.getuid?.() === 0 ? '' : 'sudo ';

test('the system\'s package manager is named first, then Homebrew, and without either the package alone', () => {
  assert.equal(installRemedy('socat', pathWith('apt-get')), `Install socat (on this system: ${admin}apt-get install socat)`);
  assert.equal(installRemedy('bubblewrap', pathWith('dnf', 'yum')), `Install bubblewrap (on this system: ${admin}dnf install bubblewrap)`);
  assert.equal(installRemedy('ripgrep', pathWith('pacman')), `Install ripgrep (on this system: ${admin}pacman -S ripgrep)`);
  assert.equal(installRemedy('socat', pathWith('zypper')), `Install socat (on this system: ${admin}zypper install socat)`);
  assert.equal(installRemedy('socat', pathWith('apk')), `Install socat (on this system: ${admin}apk add socat)`);
  // Homebrew's own prefix is one the wall does not show, so the system's manager wins where both are.
  assert.equal(installRemedy('socat', pathWith('brew', 'apt-get')), `Install socat (on this system: ${admin}apt-get install socat)`);
  assert.equal(installRemedy('socat', pathWith('brew')), 'Install socat (on this system: brew install socat)');
  assert.equal(installRemedy('socat', pathWith()), 'Install socat');
  assert.equal(installRemedy('socat', undefined), 'Install socat');
});

test('a file that is not a program, or a relative directory of the PATH, is not taken for a package manager', () => {
  const bin = pathWith();
  writeFileSync(join(bin, 'apt-get'), 'not a program', { mode: 0o644 });
  assert.equal(installRemedy('socat', bin), 'Install socat');
  assert.equal(installRemedy('socat', 'relative/bin'), 'Install socat');
});
