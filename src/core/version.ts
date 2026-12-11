// Imported rather than read from disk, so the compiled executable carries it.
import pkg from '../../package.json' with { type: 'json' };

export const VERSION: string = pkg.version;

// A `bun build --compile` executable serves its bundled modules from /$bunfs/.
// (Bun.isStandaloneExecutable says the same, but only from Bun 1.4.)
export const IS_COMPILED: boolean = Bun.main.startsWith('/$bunfs/');

// The argv that runs this CLI again: the executable itself when compiled,
// otherwise Bun plus the entry script (`bun src/cli/main.ts` during development).
export function selfCommand(): string[] {
  return IS_COMPILED ? [process.execPath] : [process.execPath, Bun.main];
}
