// The owner's tools that no wall shows yet (src/engine/tool-dirs.ts), asked about once in a terminal: by `vigivela setup`,
// and before the checks of a project are tried. The list is looked for here and not in the service, since this is the
// owner's own terminal and its PATH; where nothing is new, nothing is asked.
import { homedir } from 'node:os';
import type { MachineSettingsView, WallLookResult } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { resolvePaths } from '../core/paths.ts';
import type { RpcMethod } from '../core/protocol.ts';
import { toolDirs } from '../engine/tool-dirs.ts';
import { SHOWN_TO_COMMANDS } from '../engine/wall.ts';

export interface Asking {
  call<T>(method: RpcMethod, params: unknown): Promise<T>;
  out(text: string): void;
  yes(question: string): Promise<boolean>;
  requester: string | null;
}

export async function offerTools({ call, out, yes, requester }: Asking, view: MachineSettingsView): Promise<MachineSettingsView> {
  const { wall } = view;
  // A wall that is not in force shows nothing, and one whose directories the environment names takes none from here.
  if ((wall.containment.mode !== 'srt' && wall.containment.mode !== 'bwrap') || wall.readFrom === 'environment') return view;
  const have = view.wallDirectories?.directories ?? [];
  const paths = resolvePaths();
  const found = toolDirs(process.env, homedir(), { shown: [...SHOWN_TO_COMMANDS, ...have], hidden: [paths.stateDir, paths.runtimeDir] });
  if (found.length === 0) return view;
  out("Some of your tools lie where the wall shows nothing, so the project's tests would not find them:");
  for (const dir of found) out(`  ${dir}`);
  out('Shown, they can be read and not changed by what an order runs. The logins that are known to lie in such places stay hidden.');
  if (!(await yes('Show them? [Y/n] '))) return view;
  try {
    const changed = await call<MachineSettingsView>('machine.change', { wallRead: [...have, ...found], requester });
    const looked = await call<WallLookResult>('wall.look', {});
    out('Shown from now on; "vigivela config" lists them.');
    return { ...changed, wall: looked.wall };
  } catch (error) {
    if (!(error instanceof VigivelaError)) throw error;
    out(error.message);
    return view;
  }
}
