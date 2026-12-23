// `vigivela push`: send the accepted result of an order to the project's remote now. The service tries first. Where the
// login needs the owner, git runs here, in their terminal, with the very push the service would have made: git asks what
// it has to ask, and Vigivela neither sees nor keeps the answer.
import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import type { PushResult } from '../core/contracts.ts';
import { plain } from './format.ts';

export interface GitRun {
  code: number;
  // What git and the server said, up to a bound.
  said: string;
}

const MAX_SAID = 60 * 1024;

// What git and the server write, as it is shown: git passes the server's words on as they come. A carriage return stays, since git's
// progress is written over itself.
export const passedOn = (text: string): string => text.split('\r').map(plain).join('\r');

// Run git in the owner's terminal. What it writes is shown as it comes, and read along for the address the server names.
function gitHere(cwd: string, args: readonly string[]): Promise<GitRun> {
  return new Promise((resolve) => {
    const child = spawn('git', args, { cwd, stdio: ['inherit', 'inherit', 'pipe'] });
    let said = '';
    const decoder = new StringDecoder('utf8');
    child.stderr.on('data', (chunk: Buffer) => {
      const text = decoder.write(chunk);
      process.stderr.write(passedOn(text));
      if (said.length < MAX_SAID) said = (said + text).slice(0, MAX_SAID);
    });
    child.once('error', (error) => resolve({ code: 1, said: error.message }));
    child.once('close', (code) => resolve({ code: code ?? 1, said }));
  });
}

// The arguments without what the server is asked to do with the branch (`-o <option>`).
export const withoutOptions = (args: readonly string[]): string[] => args.filter((arg, i) => arg !== '-o' && args[i - 1] !== '-o');

// The push in the terminal. Null when git did not get it through.
export async function pushHere(terminal: NonNullable<PushResult['terminal']>, run: typeof gitHere = gitHere): Promise<{ commit: string; said: string } | null> {
  let result = await run(terminal.cwd, terminal.args);
  if (result.code !== 0 && /does not support push options/.test(result.said)) result = await run(terminal.cwd, withoutOptions(terminal.args));
  return result.code === 0 ? { commit: terminal.commit, said: result.said } : null;
}
