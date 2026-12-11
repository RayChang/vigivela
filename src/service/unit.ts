import { EXIT } from '../core/errors.ts';

// systemd unit arguments: double-quote anything with whitespace or quotes, and
// escape % because systemd expands %-specifiers in ExecStart.
function unitArg(value: string): string {
  const escaped = value.replaceAll('%', '%%');
  if (!/[\s"'\\]/.test(escaped)) return escaped;
  return `"${escaped.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

// A systemd user unit that runs the foreground service with the same command
// as the CLI that printed it (see selfCommand in core/version.ts).
export function renderUserUnit(command: string[]): string {
  return [
    '[Unit]',
    'Description=Vigivela background service',
    '',
    '[Service]',
    'Type=simple',
    `ExecStart=${[...command, 'service', 'run'].map(unitArg).join(' ')}`,
    'Restart=on-failure',
    'RestartSec=2',
    // Exit code 7 means another service already holds the lock: restarting would loop.
    `RestartPreventExitStatus=${EXIT.alreadyRunning}`,
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n');
}
