// A stand-in for the macOS `security` program, so that no test reaches the
// keychains of the machine it runs on. It records the arguments of every call
// in a file and answers "no entry" (exit 44, nothing on stdout) unless the
// test gives it a value.
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface FakeSecurity {
  // The directory to put first on a PATH.
  bin: string;
  // The arguments of each call so far.
  calls(): string[][];
  // Make the stand-in print a value, or go back to "no entry" with null.
  answer(value: string | null): void;
}

// Write the stand-in as `<dir>/bin/security`; its record and value live beside it.
export function installFakeSecurity(dir: string): FakeSecurity {
  const bin = join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  const record = join(dir, 'security.calls');
  const value = join(dir, 'security.value');
  writeFileSync(
    join(bin, 'security'),
    `#!/bin/sh
# A stand-in for security, for tests.
printf '%s\\n' "$*" >> "${record}"
if [ -f "${value}" ]; then cat "${value}"; exit 0; fi
exit 44
`,
  );
  chmodSync(join(bin, 'security'), 0o755);
  return {
    bin,
    calls: () =>
      existsSync(record)
        ? readFileSync(record, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((line) => line.split(' '))
        : [],
    answer: (next) => {
      if (next === null) rmSync(value, { force: true });
      else writeFileSync(value, next);
    },
  };
}
