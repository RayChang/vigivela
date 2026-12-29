// Adding a project on the page: the folders of this machine, what `init` would propose for one of them, and the checks
// that passed a trying written down.
import type { ChecksView } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import type { AddingLook, FolderList } from '../core/page-views.ts';
import type { ChecksSaveParams } from '../core/protocol.ts';
import type { Act } from '../store/journal.ts';
import type { ServiceContext } from './handlers.ts';

const notYet = (): VigivelaError => new VigivelaError('internal', 'Not built yet.');

export async function foldersIn(_ctx: ServiceContext, _path: string | null): Promise<FolderList> {
  throw notYet();
}

export async function lookAtFolder(_ctx: ServiceContext, _asked: { path: string; mainLine: string | null }): Promise<AddingLook> {
  throw notYet();
}

export async function handleChecksSave(_ctx: ServiceContext, _params: ChecksSaveParams, _act: Act | null = null): Promise<ChecksView> {
  throw notYet();
}
