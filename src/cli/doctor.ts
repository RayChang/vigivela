// `vigivela doctor`: argument parsing, the call, and the text. The checks
// themselves run in the service (src/service/doctor.ts).
import { parseArgs } from 'node:util';
import { connect, readControlToken, rpc } from '../client/client.ts';
import { SCHEMA_VERSION, type DoctorFinding, type DoctorView } from '../core/contracts.ts';
import { EXIT, VigivelaError } from '../core/errors.ts';
import { resolvePaths } from '../core/paths.ts';
import { VERSION } from '../core/version.ts';
import { plain } from './format.ts';

const STOP_REMEDY = 'Stop it with "vigivela service stop"; the next command starts the new one.';

// The service that answers is of another version than this program. `answered`:
// it knows the checks all the same, so what it found stands.
function otherVersion(version: string, answered: boolean): DoctorFinding {
  return {
    check: 'service',
    subject: null,
    level: 'attention',
    summary: `The running service is of another version (${version}) than this program (${VERSION})${answered ? '' : ', and does not know these checks'}.`,
    remedy: STOP_REMEDY,
  };
}

export function renderDoctor(view: DoctorView): string {
  const lines: string[] = [];
  for (const f of view.findings) {
    lines.push(`${f.level.padEnd(9)}  ${f.summary}`);
    if (f.remedy !== null) lines.push(`${' '.repeat(11)}${f.remedy}`);
  }
  lines.push('', view.ready ? 'Ready: orders can run.' : 'Not ready: put the problems above right first.');
  if (view.projectId === null) lines.push('In a project: vigivela init');
  return lines.join('\n');
}

export async function cmdDoctor(args: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, strict: true, options: { json: { type: 'boolean' } } });
  } catch (error) {
    throw new VigivelaError('usage', `${(error as Error).message} Run "vigivela help".`);
  }
  if (parsed.positionals.length > 0) throw new VigivelaError('usage', 'vigivela doctor takes no arguments.');
  const paths = resolvePaths();
  const health = await connect({ paths, autostart: process.env.VIGIVELA_NO_AUTOSTART !== '1' });
  let view: DoctorView;
  try {
    view = await rpc<DoctorView>(paths.socketPath, 'doctor.show', { cwd: process.cwd() }, undefined, { via: 'cli', token: readControlToken(paths) });
  } catch (error) {
    // A service of an earlier version does not know the method: say what to do about that.
    if (!(error instanceof VigivelaError) || error.code !== 'invalid_request' || !/Unknown method/.test(error.message)) throw error;
    view = { schemaVersion: SCHEMA_VERSION, ready: false, projectId: null, findings: [otherVersion(health.version, false)] };
  }
  if (health.version !== VERSION && view.findings.length > 1) {
    view = { ...view, findings: view.findings.map((f) => (f.check === 'service' ? otherVersion(health.version, true) : f)) };
  }
  process.stdout.write(parsed.values.json ? `${JSON.stringify(view, null, 2)}\n` : `${plain(renderDoctor(view))}\n`);
  return view.ready ? EXIT.ok : EXIT.failure;
}
