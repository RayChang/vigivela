// A key, by reference.
//
// The service never keeps a key. A project's executor names where the key is
// kept, `<store>:<name>`, and the service asks that store's own program for
// the value each time it is about to call the model. The value is held in
// memory for the call and handed to the model's client; records, logs,
// messages and what the CLI prints carry the reference.
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { findProgram } from '../engine/wall.ts';

interface Store {
  // The program that reads the store, found on the PATH of the service.
  program: string;
  // What the store is, for a message.
  what: string;
  // The arguments that make the program print one entry.
  lookup: (name: string) => string[];
  // How a person puts an entry there, for a message. It names no value.
  howTo: (name: string) => string;
}

// The stores the service can read. Every entry is filed under "vigivela".
const STORES: Record<string, Store> = {
  'secret-service': {
    program: 'secret-tool',
    what: 'the Secret Service of this desktop session',
    lookup: (name) => ['lookup', 'service', 'vigivela', 'account', name],
    howTo: (name) => `secret-tool store --label "Vigivela ${name}" service vigivela account ${name}`,
  },
  keychain: {
    program: 'security',
    what: 'the macOS Keychain',
    lookup: (name) => ['find-generic-password', '-s', 'vigivela', '-a', name, '-w'],
    howTo: (name) => `security add-generic-password -s vigivela -a ${name} -w`,
  },
};

export const CREDENTIAL_STORES: readonly string[] = Object.keys(STORES);

const LOOKUP_TIMEOUT_MS = 15_000;
// A key is one line of printable characters; anything longer or stranger is not one.
const VALUE = /^[\x21-\x7e]{1,4096}$/;

// The reference cannot be used. The message names the reference and the
// store, never a value, and is kept on an order that waits.
export class CredentialError extends Error {}

export interface CredentialReference {
  store: string;
  name: string;
}

// `<store>:<name>`. The name is a plain word: it becomes an argument of the store's program.
export function parseCredentialReference(reference: string): CredentialReference {
  const match = /^([a-z][a-z-]*):([A-Za-z0-9][A-Za-z0-9._-]{0,63})$/.exec(reference);
  if (!match || match[1] === undefined || match[2] === undefined) {
    throw new CredentialError(`"${reference}" is not a credential reference. Give <store>:<name>, with one of these stores: ${CREDENTIAL_STORES.join(', ')}.`);
  }
  if (!Object.hasOwn(STORES, match[1])) {
    throw new CredentialError(`The credential reference ${reference} names the store "${match[1]}", which the service cannot read. The stores it can read: ${CREDENTIAL_STORES.join(', ')}.`);
  }
  return { store: match[1], name: match[2] };
}

// The stores whose program is on this machine.
export function storesFound(env: NodeJS.ProcessEnv): string[] {
  return CREDENTIAL_STORES.filter((store) => findProgram(STORES[store]?.program ?? '', env.PATH) !== null);
}

// Reads the value a reference names. Rejects with a CredentialError.
export type CredentialReader = (reference: string) => Promise<string>;

// Ask the store's program, in the service's environment: a store is reached
// through the session the service runs in.
export function credentialReader(env: NodeJS.ProcessEnv): CredentialReader {
  return async (reference) => {
    const { store, name } = parseCredentialReference(reference);
    const entry = STORES[store];
    if (!entry) throw new CredentialError(`The credential reference ${reference} names a store the service cannot read.`);
    const program = findProgram(entry.program, env.PATH);
    if (program === null) {
      throw new CredentialError(`The key at ${reference} cannot be read: ${entry.what} is not on this machine (the program "${entry.program}" is not on the PATH of the service).`);
    }
    return new Promise<string>((resolve, reject) => {
      execFile(program, entry.lookup(name), { cwd: tmpdir(), env, timeout: LOOKUP_TIMEOUT_MS, maxBuffer: 64 * 1024, encoding: 'utf8' }, (error, stdout) => {
        // Nothing the program printed is repeated: on a good day it is the key.
        if (error) {
          const why = error.killed ? `"${entry.program}" did not answer within ${LOOKUP_TIMEOUT_MS / 1000} s` : `${entry.what} gave no entry for it`;
          return reject(new CredentialError(`The key at ${reference} cannot be read: ${why}. To put it there: ${entry.howTo(name)}`));
        }
        const value = stdout.replace(/\r?\n$/, '');
        if (!VALUE.test(value)) {
          return reject(new CredentialError(`The key at ${reference} cannot be used: what ${entry.what} holds for it is ${value === '' ? 'empty' : 'not one line of printable characters'}.`));
        }
        resolve(value);
      });
    });
  };
}
