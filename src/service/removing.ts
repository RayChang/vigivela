// Removing a project with everything kept of it: the only act that deletes orders.
import type { ProjectRemoved, RemovalView } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import type { InProject, RemoveParams } from '../core/protocol.ts';
import type { Act } from '../store/journal.ts';
import type { ServiceContext } from './handlers.ts';

const notYet = (): VigivelaError => new VigivelaError('internal', 'Not built yet.');

export async function handleRemoval(_ctx: ServiceContext, _params: InProject): Promise<RemovalView> {
  throw notYet();
}

export async function handleRemove(_ctx: ServiceContext, _params: RemoveParams, _act: Act | null = null): Promise<ProjectRemoved> {
  throw notYet();
}
