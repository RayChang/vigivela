// The machine's key file: a key kept once for every project on the machine,
// `secrets/keys.env` in the service's state directory, named by a credential
// reference `machine:<NAME>`. It is read by the rules of a project's key file
// (src/project/secrets.ts); this module writes a line into it, for the setup of
// a machine. It logs and prints nothing, and no error carries a value.
import { chmodSync, closeSync, fsyncSync, openSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { ensurePrivateDir } from '../core/paths.ts';
import { checkedKeyText, KeyFileProblem, machineKeyFileOf, machinePlace, machineSecretsDirOf, MAX_BYTES, NAME, VALUE } from './secrets.ts';

export { machineKeyFileOf, machineSecretsDirOf };

const TEMPLATE = `# Keys Vigivela may use on this machine, for every project. One per line: NAME=value
#
# Name a key where you choose an executor that needs one:
#   vigivela config executor model-api --credential machine:ANTHROPIC_API_KEY
#
# This file stays on this machine. It is never copied for a coding agent or
# shown to a model. Vigivela refuses it when others than you can read it, and
# when git tracks it.
`;

// The line of the file that holds this name, by the reader's own pattern.
const LINE = /^(?:export\s+)?([^=\s]+)\s*=\s*(.*)$/;

// A value as the reader gives it back: it strips one pair of quotes round a
// value, so a value that starts and ends with the same quote is quoted once more.
function written(value: string): string {
  const quote = value[0];
  return value.length >= 2 && (quote === '"' || quote === "'") && value.endsWith(quote) ? `${quote}${value}${quote}` : value;
}

// Writes `name=value` into the machine's key file, the file and its directory
// made when they are missing. Every other line stays as it was. Refuses, and
// changes nothing, a name or a value the reader would not take and a file the
// reader would refuse. Returns whether the line was added or replaced.
export async function writeMachineKey(stateDir: string, name: string, value: string, env: NodeJS.ProcessEnv = process.env): Promise<'added' | 'replaced'> {
  if (!NAME.test(name)) throw new KeyFileProblem('a name is a plain word (letters, digits, ".", "_" and "-")');
  if (!VALUE.test(value)) throw new KeyFileProblem('a key is one run of printable characters, without a blank');
  const place = machinePlace(stateDir);
  const existing = await checkedKeyText(place, env);
  const line = `${name}=${written(value)}`;
  let text = existing ?? TEMPLATE;
  let result: 'added' | 'replaced' = 'added';
  const lines = text.split('\n');
  const at = lines.findIndex((raw) => {
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed.startsWith('#')) return false;
    return LINE.exec(trimmed)?.[1] === name;
  });
  if (at >= 0) {
    lines[at] = `${line}${(lines[at] ?? '').endsWith('\r') ? '\r' : ''}`;
    text = lines.join('\n');
    result = 'replaced';
  } else {
    text = `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${line}\n`;
  }
  if (Buffer.byteLength(text) > MAX_BYTES) throw new KeyFileProblem(`${place.label} would have more than ${MAX_BYTES} bytes with this line, and would not be read any more`);
  if (existing === null) ensurePrivateDir(place.dir);
  const file = place.file;
  const temporary = join(place.dir, `.keys.env.${process.pid}.${randomBytes(6).toString('hex')}`);
  let fd: number | null = null;
  try {
    // Made closed (0600) before anything is written into it.
    fd = openSync(temporary, 'wx', 0o600);
    chmodSync(temporary, 0o600);
    writeSync(fd, text);
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    renameSync(temporary, file);
  } catch (error) {
    if (fd !== null) closeSync(fd);
    try {
      unlinkSync(temporary);
    } catch {
      // Nothing was made, or it is gone.
    }
    // The cause is a code; nothing of the text is in it.
    throw new KeyFileProblem(`${place.label} could not be written (${(error as NodeJS.ErrnoException).code ?? 'error'})`);
  }
  syncDirectory(place.dir);
  return result;
}

function syncDirectory(dir: string): void {
  try {
    const fd = openSync(dir, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    // Best effort: not every system syncs a directory.
  }
}
