// What a host's name lets one guess of the service that runs there, where it is not one everybody knows.
import type { HostingService } from './contracts.ts';

export const guessedService = (host: string): HostingService => (/gitlab/i.test(host) ? 'gitlab' : /github|\bghe\b/i.test(host) ? 'github' : 'other');
