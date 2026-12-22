// Loaded before every test file (bunfig.toml), once for each file. Each file gets a home of its own, and the places
// Vigivela finds by default lie inside it, so a test that forgets to name a state or runtime directory writes into a
// temporary one, never into the owner's ~/.local/state/vigivela or onto the socket of the owner's running service. On
// 2026-12-22 a unit test that named no state directory made a key file in the owner's own state directory.
import { afterAll, setDefaultTimeout } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Every run gets the suite's limit of 30 s a test (scripts/test-suite.ts), also a plain `bun test <files>`: with Bun's
// default of 5 s a drill was cut off and went on after its service was gone, a failure that reads like the product's.
// A sentence asking for `--timeout 30000` did not stop it twice (kb/wiki/lessons/agent-coordination.md).
setDefaultTimeout(30_000);

const home = realpathSync(mkdtempSync(join(tmpdir(), 'vgv-home-')));
process.env.HOME = home;
process.env.XDG_STATE_HOME = join(home, '.local', 'state');
process.env.XDG_CONFIG_HOME = join(home, '.config');
process.env.XDG_RUNTIME_DIR = join(home, 'run');
delete process.env.VIGIVELA_STATE_DIR;
delete process.env.VIGIVELA_RUNTIME_DIR;
process.env.VIGIVELA_TEST_HOME = home;
// Removed after the file's own tests and hooks. With --parallel no exit handler runs for a file, so `afterAll` is
// what removes the home there; the exit handler stays for a run that ends before its hooks.
const remove = () => rmSync(home, { recursive: true, force: true });
afterAll(remove);
process.on('exit', remove);
