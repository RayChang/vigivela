// `vigivela dashboard`: open the page the service serves on this machine, or say how to reach it from another one.
// The ticket that lets a browser in stands in a file only its owner can read: the words of a command are seen by every
// account of the machine (src/service/dashboard.ts).
import { execFileSync, spawn } from 'node:child_process';
import { homedir, hostname, userInfo } from 'node:os';
import { join } from 'node:path';
import type { DashboardTicket, DashboardView } from '../core/contracts.ts';
import { pageRemedy } from '../core/words.ts';

// How long a program that opens a browser may take before it counts as started.
const STARTED_MS = 3_000;

export interface Opening {
  command: string;
  args: string[];
}

// The program that shows a file in the owner's browser; null where there is no screen to show it on, or it is
// somebody's at another machine.
export function browserFor(file: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform, macBrowser: () => string): Opening | null {
  if (env.SSH_CONNECTION || env.SSH_TTY) return null;
  // Named, as `open` alone shows an HTML file in whatever edits it.
  if (platform === 'darwin') return { command: '/usr/bin/open', args: ['-b', macBrowser(), file] };
  return env.DISPLAY || env.WAYLAND_DISPLAY ? { command: 'xdg-open', args: [file] } : null;
}

// The browser a Mac opens web addresses with, by its identifier. Safari where the owner never chose one.
export function macBrowserIn(handlers: unknown): string {
  const list = (handlers as { LSHandlers?: unknown } | null)?.LSHandlers;
  const https = Array.isArray(list) ? list.find((h: { LSHandlerURLScheme?: unknown }) => h.LSHandlerURLScheme === 'https') : undefined;
  const id = (https as { LSHandlerRoleAll?: unknown } | undefined)?.LSHandlerRoleAll;
  return typeof id === 'string' && /^[\w.-]+$/.test(id) ? id : 'com.apple.Safari';
}

function macBrowser(): string {
  const file = join(homedir(), 'Library', 'Preferences', 'com.apple.LaunchServices', 'com.apple.launchservices.secure.plist');
  try {
    return macBrowserIn(JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })));
  } catch {
    return macBrowserIn(null);
  }
}

// Whether the program took the file. One that still runs after a while is the browser itself.
function started({ command, args }: Opening): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    const timer = setTimeout(() => done(true), STARTED_MS);
    const done = (ok: boolean): void => {
      clearTimeout(timer);
      child.unref();
      resolve(ok);
    };
    child.once('error', () => done(false));
    child.once('exit', (code) => done(code === 0));
  });
}

export const openInBrowser = async (file: string): Promise<boolean> => {
  const opening = browserFor(file, process.env, process.platform, macBrowser);
  return opening !== null && started(opening);
};

// The way in from another machine: a tunnel to the port here, from a port there that its own Vigivela does not have.
export function fromElsewhere(ticket: Pick<DashboardTicket, 'address' | 'port'>, env: NodeJS.ProcessEnv, user: string, name: string): { tunnel: string; address: string } {
  const there = ticket.port + 10_000 <= 65_535 ? ticket.port + 10_000 : ticket.port - 10_000;
  // The address of this machine that the owner's SSH connection reached.
  const here = env.SSH_CONNECTION?.split(' ')[2] ?? name;
  return { tunnel: `ssh -N -L ${there}:127.0.0.1:${ticket.port} ${user}@${here}`, address: ticket.address.replace(`:${ticket.port}/`, `:${there}/`) };
}

export function ticketWords(ticket: DashboardTicket, opened: boolean): string {
  if (opened) return `The page is open in your browser. If it is not, open this address, which works once and for ten minutes:\n  ${ticket.address}`;
  const { tunnel, address } = fromElsewhere(ticket, process.env, userInfo().username, hostname());
  return [
    'Open this address on this machine:',
    `  ${ticket.address}`,
    'Or from another machine: run this there and leave it running,',
    `  ${tunnel}`,
    'then open this address there:',
    `  ${address}`,
    'It works once and for ten minutes; the browser stays let in until the service starts again.',
  ].join('\n');
}

export function dashboardWords(view: DashboardView): string {
  const wins = view.from === 'environment' ? '\nThat wins over what is set here.' : '';
  if (view.status === 'open') return `The page is at ${view.address}.\nTo open it: vigivela dashboard${view.from === 'environment' ? '\nVIGIVELA_DASHBOARD in the environment of the service names the port, and wins over what is set here.' : ''}`;
  return `${view.status === 'off' ? 'The page is turned off.' : `The page is not open. ${view.detail}`}\n${pageRemedy(view)}${wins}`;
}
