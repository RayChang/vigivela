// The values this machine keeps as secrets, as far as the service knows them: its key files and the `.env` files of the
// project. They are looked for in what leaves the machine, and taken out of what a command outside the wall printed.
import { readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { machinePlace, parseKeyFile, projectPlace, readKeyText, type KeyPlace } from '../project/secrets.ts';
import { git } from './repository.ts';
import { envValues, type KnownValue } from './secret-search.ts';

const MAX_ENV_BYTES = 256 * 1024;

export async function knownSecrets(root: string, stateDir: string): Promise<KnownValue[]> {
  const values: KnownValue[] = [];
  const keysOf = (place: KeyPlace): void => {
    try {
      for (const [name, value] of parseKeyFile(readKeyText(place), place.label)) if (value.length >= 12) values.push({ value, called: `the value of ${name} in ${place.label}` });
    } catch {
      // No such file, or one the service does not read keys from either.
    }
  };
  keysOf(projectPlace(root));
  keysOf(machinePlace(stateDir));
  const listed = await git(root, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z', '--', ':(glob)**/.env*', ':(exclude,glob)**/node_modules/**']);
  // Without a repository, or where git does not ignore them, those at the top.
  const top = ['.env', '.env.local', '.env.test', '.env.development', '.env.production'];
  for (const path of new Set([...listed.stdout.split('\0').filter((p) => p !== '' && !/example|sample|template/i.test(basename(p))), ...(listed.code === 0 ? [] : top)])) {
    try {
      if ((await stat(join(root, path))).size <= MAX_ENV_BYTES) values.push(...envValues(await readFile(join(root, path), 'utf8'), path));
    } catch {
      // Gone, or not to be read.
    }
  }
  return values;
}
