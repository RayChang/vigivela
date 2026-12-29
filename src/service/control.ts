// The control token: what tells a person's interface from any other local
// process that can reach the socket.
//
// The service makes a new random token each time it starts and writes it into
// its state directory, readable by the owner only. The CLI and the plugin read
// the file and send the token with every request that acts in a person's name
// (core/protocol.ts, READ_METHODS lists the requests that need none). A
// process that cannot read the state directory, such as an executor behind
// walls, cannot decide anything, even if it reaches the socket.
//
// The token is a credential of this one service run. Its value is never
// logged, recorded or put into an error; those carry the path of the file.
//
// Beside the token, the kernel says which process sent a request (src/service/peer.ts). A process the service started
// never acts in a person's name, whatever it presents: with the wall off it could read the token, and approve its own
// work. Where that process cannot be known, the token alone admits, as it did before.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { closeSync, openSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { VigivelaError } from '../core/errors.ts';
import { parseCallerHeader, SOCKET_INTERFACES, type Interface, type ReportedCaller, type RequestLine, type RpcMethod } from '../core/protocol.ts';
import type { Peer } from './peer.ts';

export interface ControlToken {
  path: string;
  matches(presented: string | null): boolean;
  // Remove the file when the service stops, so no client presents a dead token.
  remove(): void;
}

function sha256(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

// Write a new token. Only the holder of the service lock calls this, so the
// file it replaces belongs to a service that is gone.
export function issueControlToken(path: string): ControlToken {
  const token = randomBytes(32).toString('base64url');
  const temp = `${path}.${process.pid}.tmp`;
  try {
    unlinkSync(temp);
  } catch {
    // No leftover.
  }
  // "wx" refuses an existing file or link, and the mode holds whatever the umask is.
  const fd = openSync(temp, 'wx', 0o600);
  try {
    writeSync(fd, `${token}\n`);
  } finally {
    closeSync(fd);
  }
  renameSync(temp, path);
  const expected = sha256(token);
  return {
    path,
    matches: (presented) => presented !== null && timingSafeEqual(sha256(presented), expected),
    remove: () => {
      try {
        unlinkSync(path);
      } catch {
        // Already gone.
      }
    },
  };
}

// Who sent a request, as far as the service can tell.
export interface Caller {
  // The request presented the token of this service run.
  authorized: boolean;
  // The interface label it sent, unchecked.
  label: string | null;
  tokenPath: string;
  // What the client said of itself (the line's `caller`), validated where it enters: null when it said nothing or what
  // it said was refused (`reportedError`, thrown once the request is admitted). Every field is as reported, unchecked.
  reported: ReportedCaller | null;
  reportedError: VigivelaError | null;
  // The process that opened the connection, as the kernel told it when it opened.
  peer: Peer;
}

export function callerOf(request: Pick<RequestLine, 'token' | 'interface' | 'caller'>, control: ControlToken, peer: Peer): Caller {
  const label = request.interface;
  let reported: ReportedCaller | null = null;
  let reportedError: VigivelaError | null = null;
  try {
    reported = request.caller === null || request.caller === undefined ? null : parseCallerHeader(JSON.stringify(request.caller), label);
  } catch (error) {
    if (!(error instanceof VigivelaError)) throw error;
    reportedError = error;
  }
  return { authorized: control.matches(request.token), label, tokenPath: control.path, reported, reportedError, peer };
}

// Whether the request came from a process the service started (itself, or one below it).
export function fromService(caller: Pick<Caller, 'peer'>): boolean {
  return !('unproven' in caller.peer) && caller.peer.fromService;
}

// Admit a request that acts in a person's name, and return the interface it
// came through. A refused request reaches no handler, so it changes nothing; the
// refusal is an entry of the journal that names nobody (src/store/journal.ts).
export function requirePerson(caller: Caller, method: RpcMethod): Interface {
  if (!caller.authorized) {
    throw new VigivelaError(
      'not_authorized',
      `${method} acts in a person's name. Only an interface that can read the control token of the running service may send it: use the vigivela CLI as the user who runs the service. If the service was restarted a moment ago, run the command again.`,
      { tokenPath: caller.tokenPath },
    );
  }
  if (fromService(caller)) {
    throw new VigivelaError(
      'not_authorized',
      `${method} acts in a person's name, and this request came from a process the service started: such a process never acts for a person, whatever it presents. Run the command yourself, outside the work the service runs.`,
      { fromService: true },
    );
  }
  const via = SOCKET_INTERFACES.find((name) => name === caller.label);
  if (!via) {
    throw new VigivelaError('invalid_request', `${method} must name the interface it comes through (${SOCKET_INTERFACES.join(', ')}).`);
  }
  return via;
}
