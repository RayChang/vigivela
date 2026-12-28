// Times a drill may shorten, so that it waits for what it checks and not for an interval or a limit of the product.
//
// `VIGIVELA_TEST_TIMES` is a comma list of `<name>=<number>` (milliseconds, but for the sizes whose names end in `_bytes`, bytes), such as "notice_look_ms=100,wait_gone_ms=2000". As the
// test faults are, it is honored only together with the scripted test executor (VIGIVELA_TEST_EXECUTOR) or the test
// stand-in of Claude Code (`isStandIn`): a service or a command of an owner keeps the product's times, whatever else its
// environment holds.
import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';

export const TEST_TIMES = [
  // How often the service looks for orders that wait for their owner (src/service/notices.ts).
  'notice_look_ms',
  // How long the owner's program may run, in a trial too.
  'notice_limit_ms',
  // How often `vigivela wait` asks (src/cli/wait.ts).
  'wait_look_ms',
  // How long `vigivela wait` goes on without an answer of the service.
  'wait_gone_ms',
  // How often the service looks at the remotes for requests that were merged (src/service/requests.ts), and how long after
  // a push that did not reach one the next is made (src/engine/requests.ts).
  'request_look_ms',
  'push_again_ms',
  // How long after an error nobody foresaw the service tries the step once more (src/engine/engine.ts).
  'second_try_ms',
  // The size, in bytes and not milliseconds, at which the service cuts its own service.log (src/service/log-file.ts).
  'log_cut_bytes',
  // How long a connection to the service may go without progress, before its line comes or while its answer is
  // written, before the service closes it (src/service/server.ts).
  'idle_close_ms',
  // How long a renewal of Claude Code's login may run before the service stops it, if shorter than the adapter asks.
  'renewal_limit_ms',
  // How long one call of Claude Code may run (work, a role, a judgment with its commands, a try-out) before the service
  // stops it, if shorter than the executor was set with (`callLimitSeconds` in src/executor/claude-code.ts, and
  // `tryoutLimitSeconds` in src/service/tryout.ts).
  'call_limit_ms',
  // The size, in bytes, of the way a call keeps across its runs, past which its steps are counted and not kept (4 MiB;
  // src/store/calls.ts).
  'call_way_bytes',
  // The size, in bytes, the store of what calls sent and did keeps on a machine, past which the oldest closed work is
  // removed (2 GiB; src/store/calls.ts).
  'call_store_bytes',
  // How long a command that was found may run when it is tried (src/engine/trying.ts).
  'try_limit_ms',
  // How long copying a project pauses at every entry of it, so that a small project takes long enough to stop its order
  // meanwhile (src/engine/engine.ts, `pauses`).
  'copy_pause_ms',
] as const;
export type TestTime = (typeof TEST_TIMES)[number];

// Whether the program of Claude Code that VIGIVELA_CLAUDE names is the test stand-in: an absolute path with a
// `script.json` beside it, which no installed program has (test/helpers/fake-claude.ts).
export function isStandIn(env: NodeJS.ProcessEnv): boolean {
  const program = env.VIGIVELA_CLAUDE;
  return program !== undefined && program !== '' && isAbsolute(program) && existsSync(join(dirname(program), 'script.json'));
}

// The times a drill set; one it did not set is absent. Throws on an unknown name, and on a value that is not a whole
// number of milliseconds above 0.
export function testTimes(env: NodeJS.ProcessEnv): Partial<Record<TestTime, number>> {
  const times: Partial<Record<TestTime, number>> = {};
  if (!env.VIGIVELA_TEST_EXECUTOR && !isStandIn(env)) return times;
  for (const item of (env.VIGIVELA_TEST_TIMES ?? '').split(',').filter(Boolean)) {
    const at = item.indexOf('=');
    const name = at < 0 ? item : item.slice(0, at);
    const value = at < 0 ? '' : item.slice(at + 1);
    const time = TEST_TIMES.find((t) => t === name);
    if (time === undefined) throw new Error(`Unknown test time "${name}".`);
    if (!/^[1-9][0-9]{0,8}$/.test(value)) throw new Error(`The test time ${time} must be a whole number of milliseconds above 0, not "${value}".`);
    times[time] = Number(value);
  }
  return times;
}
