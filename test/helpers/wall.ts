// What a drill needs to run the service behind each wall engine.
import { realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import { findProgram, SYSTEM_DIRS, within } from '../../src/engine/wall.ts';

export const ENGINES = ['bwrap', 'srt'] as const;
export type Engine = (typeof ENGINES)[number];
export const ENGINE_NAME: Record<Engine, string> = { bwrap: 'bubblewrap', srt: 'sandbox runtime' };

// Where the sandbox runtime's bridge program (socat) is installed, when that
// is outside the system directories: a package manager's own prefix. The
// bridge runs inside the wall, so the owner of such a machine lists the
// prefix in VIGIVELA_WALL_READ. A drill does the same.
export function bridgePrefix(path: string | undefined = process.env.PATH): string[] {
  const socat = findProgram('socat', path);
  if (socat === null) return [];
  const real = realpathSync(socat);
  if (SYSTEM_DIRS.some((dir) => within(real, dir))) return [];
  const cellar = real.indexOf('/Cellar/');
  return [cellar > 0 ? real.slice(0, cellar) : dirname(dirname(real))];
}

// The service's variables for a wall engine. `read` lists more paths to show.
export function wallEnv(engine: Engine, read: readonly string[] = []): Record<string, string> {
  const list = engine === 'srt' ? [...read, ...bridgePrefix()] : [...read];
  return { ...(engine === 'srt' ? { VIGIVELA_WALL: 'srt' } : {}), ...(list.length > 0 ? { VIGIVELA_WALL_READ: list.join(':') } : {}) };
}
