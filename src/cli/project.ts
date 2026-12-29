// `vigivela project remove [<project>]`: the project and every order of it are deleted for good, once its owner typed its name.
import { VigivelaError } from '../core/errors.ts';

export async function cmdProject(_args: string[]): Promise<number> {
  throw new VigivelaError('internal', 'Not built yet.');
}
