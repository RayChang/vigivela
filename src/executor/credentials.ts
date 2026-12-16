// A key, by reference.
//
// The service never keeps a key. A project's executor names where the key is
// kept, `<store>:<name>`, and the service reads the value from there each
// time it is about to call the model. The value is held in memory for the
// call and handed to the model's client; records, logs, messages and what
// the CLI prints carry the reference.
//
// Where a key may be kept:
//   file            the project's own key file (src/project/secrets.ts)
//   machine         the machine's key file, kept once for every project (secrets/keys.env in the state directory)
//   env             a variable of the environment the service was started with
//   command         a program of the owner's, `vigivela-key-<name>` on the PATH
//   secret-service  the Secret Service of a Linux desktop session
//   keychain        the macOS Keychain
// The first four need nothing installed. `command` is how a password
// manager is used: the owner's program asks it, and the service does not have
// to know which one it is.
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { findProgram } from '../engine/wall.ts';
import { KEY_FILE, KeyFileProblem, readKey, readMachineKey } from '../project/secrets.ts';

// What a store is asked with.
interface Lookup {
  reference: string;
  name: string;
  env: NodeJS.ProcessEnv;
  // The project whose executor names the reference.
  projectRoot: string;
  // The state directory of the service: where the machine's key file lies.
  stateDir: string;
}

interface Store {
  // Whether the service can read this store on this machine.
  found: (env: NodeJS.ProcessEnv) => boolean;
  // Why a name cannot be one of this store's, or null. Asked when a reference is parsed.
  badName?: (name: string) => string | null;
  read: (lookup: Lookup) => Promise<string>;
}

const LOOKUP_TIMEOUT_MS = 15_000;
// A key is one line of printable characters; anything longer or stranger is not one.
const VALUE = /^[\x21-\x7e]{1,4096}$/;
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/;

// The reference cannot be used. The message names the reference and the
// store, never a value, and is kept on an order that waits.
export class CredentialError extends Error {}

interface ProgramStore {
  program: (name: string) => string;
  // What the store is, for a message.
  what: (name: string) => string;
  // The arguments that make the program print one entry.
  args: (name: string) => string[];
  // What to say when the program is not on this machine.
  missing: (name: string) => string;
  // How a person puts an entry there, for a message. It names no value.
  howTo: (name: string) => string;
}

// A store that is a program: asked in the service's environment, since a
// store is reached through the session the service runs in.
function program(entry: ProgramStore): Store['read'] {
  return ({ reference, name, env }) => {
    const command = entry.program(name);
    const found = findProgram(command, env.PATH);
    if (found === null) {
      return Promise.reject(new CredentialError(`The key at ${reference} cannot be read: ${entry.missing(name)} (the program "${command}" is not on the PATH of the service).`));
    }
    return new Promise<string>((resolve, reject) => {
      execFile(found, entry.args(name), { cwd: tmpdir(), env, timeout: LOOKUP_TIMEOUT_MS, maxBuffer: 64 * 1024, encoding: 'utf8' }, (error, stdout) => {
        // Nothing the program printed is repeated: on a good day it is the key.
        if (error) {
          const why = error.killed ? `"${command}" did not answer within ${LOOKUP_TIMEOUT_MS / 1000} s` : `${entry.what(name)} gave no entry for it`;
          return reject(new CredentialError(`The key at ${reference} cannot be read: ${why}. ${entry.howTo(name)}`));
        }
        const value = stdout.replace(/\r?\n$/, '');
        if (!VALUE.test(value)) {
          return reject(new CredentialError(`The key at ${reference} cannot be used: what ${entry.what(name)} holds for it is ${value === '' ? 'empty' : 'not one line of printable characters'}.`));
        }
        resolve(value);
      });
    });
  };
}

const onPath =
  (command: string) =>
  (env: NodeJS.ProcessEnv): boolean =>
    findProgram(command, env.PATH) !== null;

// The program of the owner's that prints one key.
export const keyProgram = (name: string): string => `vigivela-key-${name}`;

// The stores the service can read. An entry of an operating system's store is filed under "vigivela".
const STORES: Record<string, Store> = {
  file: {
    found: () => true,
    read: async ({ reference, name, env, projectRoot }) => {
      try {
        return await readKey(projectRoot, name, env);
      } catch (error) {
        if (error instanceof KeyFileProblem) throw new CredentialError(`The key at ${reference} cannot be read: ${error.message}.`);
        throw error;
      }
    },
  },
  machine: {
    found: () => true,
    read: async ({ reference, name, env, stateDir }) => {
      try {
        return await readMachineKey(stateDir, name, env);
      } catch (error) {
        if (error instanceof KeyFileProblem) throw new CredentialError(`The key at ${reference} cannot be read: ${error.message}.`);
        throw error;
      }
    },
  },
  env: {
    found: () => true,
    badName: (name) => (VARIABLE.test(name) ? null : 'a variable of the environment is named with letters, digits and "_", and does not start with a digit'),
    read: async ({ reference, name, env }) => {
      const value = env[name];
      if (value === undefined || value === '') {
        throw new CredentialError(
          `The key at ${reference} cannot be read: the environment of the service has no variable ${name}. The service keeps the environment it was started with: stop it (vigivela service stop) and start it where the variable is set.`,
        );
      }
      if (!VALUE.test(value)) throw new CredentialError(`The key at ${reference} cannot be used: the variable ${name} is not one line of printable characters.`);
      return value;
    },
  },
  command: {
    found: () => true,
    read: program({
      program: keyProgram,
      what: (name) => `the program "${keyProgram(name)}"`,
      args: () => [],
      missing: (name) => `it is what a program of yours named "${keyProgram(name)}" prints, and there is none`,
      howTo: (name) => `The program "${keyProgram(name)}" prints the key and nothing else, and ends without an error.`,
    }),
  },
  'secret-service': {
    found: onPath('secret-tool'),
    read: program({
      program: () => 'secret-tool',
      what: () => 'the Secret Service of this desktop session',
      args: (name) => ['lookup', 'service', 'vigivela', 'account', name],
      missing: () => 'the Secret Service of this desktop session is not on this machine',
      howTo: (name) => `To put it there: secret-tool store --label "Vigivela ${name}" service vigivela account ${name}`,
    }),
  },
  keychain: {
    found: onPath('security'),
    read: program({
      program: () => 'security',
      what: () => 'the macOS Keychain',
      args: (name) => ['find-generic-password', '-s', 'vigivela', '-a', name, '-w'],
      missing: () => 'the macOS Keychain is not on this machine',
      howTo: (name) => `To put it there: security add-generic-password -s vigivela -a ${name} -w`,
    }),
  },
};

export const CREDENTIAL_STORES: readonly string[] = Object.keys(STORES);

// How a person names a key in the store every project has, for a message.
export const KEY_FILE_HINT = `A key in the project's key file (${KEY_FILE}) is file:<NAME>.`;

export interface CredentialReference {
  store: string;
  name: string;
}

// `<store>:<name>`. The name is a plain word: it becomes an argument of a
// program, part of a program's name, or the name of a line or a variable.
export function parseCredentialReference(reference: string): CredentialReference {
  const match = /^([a-z][a-z-]*):([A-Za-z0-9][A-Za-z0-9._-]{0,63})$/.exec(reference);
  if (!match || match[1] === undefined || match[2] === undefined) {
    // What was given is not repeated: a key pasted where its reference belongs
    // would otherwise reach a terminal, an answer or a record.
    throw new CredentialError(`What was given is not a credential reference, and is not repeated here in case it is a key. Give <store>:<name>, with one of these stores: ${CREDENTIAL_STORES.join(', ')}.`);
  }
  const store = Object.hasOwn(STORES, match[1]) ? STORES[match[1]] : undefined;
  if (!store) {
    throw new CredentialError(`The credential reference ${reference} names the store "${match[1]}", which the service cannot read. The stores it can read: ${CREDENTIAL_STORES.join(', ')}.`);
  }
  const bad = store.badName?.(match[2]) ?? null;
  if (bad !== null) throw new CredentialError(`The credential reference ${reference} cannot be used: ${bad}.`);
  return { store: match[1], name: match[2] };
}

// The stores the service can read on this machine.
export function storesFound(env: NodeJS.ProcessEnv): string[] {
  return CREDENTIAL_STORES.filter((store) => STORES[store]?.found(env) === true);
}

// Reads the value a reference names for a project. Rejects with a CredentialError.
export type CredentialReader = (reference: string, projectRoot: string) => Promise<string>;

export function credentialReader(env: NodeJS.ProcessEnv, stateDir: string): CredentialReader {
  return async (reference, projectRoot) => {
    const { store, name } = parseCredentialReference(reference);
    const entry = STORES[store];
    if (!entry) throw new CredentialError(`The credential reference ${reference} names a store the service cannot read.`);
    return entry.read({ reference, name, env, projectRoot, stateDir });
  };
}
