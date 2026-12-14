// Reads a key from a terminal without showing it. The terminal is put in raw
// mode, so nothing the person types is echoed, and nothing of it is written to
// the output either: not a character, not a mask, not its length.
import type { EventEmitter } from 'node:events';
import { StringDecoder } from 'node:string_decoder';
import { VigivelaError } from '../core/errors.ts';

export interface SecretInput extends EventEmitter {
  isTTY?: boolean;
  isRaw?: boolean;
  setRawMode?: (mode: boolean) => unknown;
  resume: () => unknown;
  pause: () => unknown;
}

export interface SecretOutput {
  isTTY?: boolean;
  write: (text: string) => unknown;
}

export interface SecretStreams {
  input: SecretInput;
  output: SecretOutput;
}

const ESC = '\x1b';

// One line from the terminal; null when the person cancels (Ctrl-C, Ctrl-D) or
// the input ends. Where input or output is no terminal it throws and reads nothing.
export async function promptSecret(question: string, streams: SecretStreams = { input: process.stdin as unknown as SecretInput, output: process.stdout }): Promise<string | null> {
  const { input, output } = streams;
  if (input.isTTY !== true || output.isTTY !== true || typeof input.setRawMode !== 'function') {
    throw new VigivelaError('usage', 'A key is typed at a terminal, so that it is not shown. Run this command in one.');
  }
  const wasRaw = input.isRaw === true;
  output.write(question);
  try {
    input.setRawMode(true);
    input.resume();
    return await new Promise<string | null>((resolve, reject) => {
      const decoder = new StringDecoder('utf8');
      let typed: string[] = [];
      // 0: plain, 1: after ESC, 2: inside a CSI sequence (until its final byte), 3: after ESC O or ESC (one more character).
      let escape = 0;
      const finish = (answer: string | null): void => {
        input.off('data', onData);
        input.off('end', onEnd);
        input.off('error', onError);
        resolve(answer);
      };
      const onEnd = (): void => finish(null);
      const onError = (error: unknown): void => {
        input.off('data', onData);
        input.off('end', onEnd);
        input.off('error', onError);
        reject(error);
      };
      const onData = (chunk: Buffer | string): void => {
        const text = typeof chunk === 'string' ? chunk : decoder.write(chunk);
        for (const char of text) {
          if (escape === 1) {
            escape = char === '[' ? 2 : char === 'O' ? 3 : 0;
            continue;
          }
          if (escape === 2) {
            // A CSI sequence ends at a byte from "@" to "~": arrow keys, "[200~" and "[201~" of a paste.
            if (char >= '@' && char <= '~') escape = 0;
            continue;
          }
          if (escape === 3) {
            escape = 0;
            continue;
          }
          if (char === ESC) escape = 1;
          else if (char === '\r' || char === '\n') return finish(typed.join('').trim());
          else if (char === '\x03' || char === '\x04') return finish(null);
          else if (char === '\x7f' || char === '\b') typed.pop();
          else if (char === '\x15') typed = [];
          else if (char >= ' ') typed.push(char);
        }
      };
      input.on('data', onData);
      input.on('end', onEnd);
      input.on('error', onError);
    });
  } finally {
    try {
      input.setRawMode(wasRaw);
    } catch {
      // The terminal may be gone.
    }
    if (!wasRaw) input.pause();
    output.write('\n');
  }
}
