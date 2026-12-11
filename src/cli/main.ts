#!/usr/bin/env bun
// The vigivela CLI. It is a thin client: every command becomes one RPC call to
// the per-user service, which owns project resolution, validation and storage.
import { randomUUID } from 'node:crypto';
import { userInfo } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { connect, probe, rpc, ServiceUnreachable } from '../client/client.ts';
import {
  SCHEMA_VERSION,
  type ErrorRecord,
  type InitPreview,
  type InitResult,
  type OrderList,
  type OrderStatus,
  type SubmissionResult,
} from '../core/contracts.ts';
import { EXIT, exitCodeFor, VigivelaError } from '../core/errors.ts';
import { resolvePaths } from '../core/paths.ts';
import type { RpcMethod } from '../core/protocol.ts';
import { selfCommand, VERSION } from '../core/version.ts';
import { renderUserUnit } from '../service/unit.ts';
import * as format from './format.ts';
import { reviewSources } from './interactive.ts';

const USAGE = `vigivela ${VERSION}: manage project work orders through a local service.

Usage:
  vigivela init [path] [--preview | --accept-discovered] [--add <path>]... [--exclude <path>]... [--json]
      Register the project root (the current directory, the registered project
      that contains it, or <path>) and confirm its context sources. Run without
      flags in a terminal to review them; scripts pass --preview or
      --accept-discovered. Returns the project ID; repeating init keeps it.
  vigivela submit "<request>" [--request-id <id>] [--json]
      Save a request as a new order in the current project and return its ID.
      Reusing --request-id with the same request returns the original order.
  vigivela list [--json]
      Show the current project's orders, newest first.
  vigivela status <orderId> [--json]
      Show one order of the current project.
  vigivela service run | status | stop | unit
      Run the service in the foreground, show or stop the running service, or
      print a systemd user unit:
        vigivela service unit > ~/.config/systemd/user/vigivela.service
        systemctl --user daemon-reload && systemctl --user enable --now vigivela.service

Commands find the service through its socket and start it when none answers
(set VIGIVELA_NO_AUTOSTART=1 to turn that off). VIGIVELA_STATE_DIR and
VIGIVELA_RUNTIME_DIR override the XDG state and runtime directories.

With --json, results and errors are printed to stdout as JSON.
Exit codes: 0 ok, 1 failure, 2 usage, 3 not found, 4 project not registered,
5 service unavailable, 6 conflict, 7 service already running.`;

function parse<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    throw new VigivelaError('usage', `${(error as Error).message} Run "vigivela help".`);
  }
}

function emit(json: boolean, value: unknown, human: () => string): void {
  process.stdout.write(json ? `${JSON.stringify(value, null, 2)}\n` : `${human()}\n`);
}

async function call<T>(method: RpcMethod, params: unknown): Promise<T> {
  const paths = resolvePaths();
  await connect({ paths, autostart: process.env.VIGIVELA_NO_AUTOSTART !== '1' });
  return rpc<T>(paths.socketPath, method, params);
}

function currentUser(): string | null {
  try {
    return userInfo().username;
  } catch {
    return null;
  }
}

async function cmdInit(args: string[]): Promise<number> {
  const { values, positionals } = parse(() =>
    parseArgs({
      args,
      allowPositionals: true,
      strict: true,
      options: {
        json: { type: 'boolean' },
        preview: { type: 'boolean' },
        'accept-discovered': { type: 'boolean' },
        add: { type: 'string', multiple: true },
        exclude: { type: 'string', multiple: true },
      },
    }),
  );
  if (positionals.length > 1) throw new VigivelaError('usage', 'vigivela init takes at most one path.');
  if (values.preview && values['accept-discovered']) {
    throw new VigivelaError('usage', 'Use either --preview or --accept-discovered, not both.');
  }
  const json = values.json ?? false;
  const base = {
    cwd: process.cwd(),
    path: positionals[0] ?? null,
    add: values.add ?? [],
    exclude: values.exclude ?? [],
  };

  if (values.preview) {
    const result = await call<InitPreview>('project.init', { ...base, mode: 'preview' });
    emit(json, result, () => format.preview(result));
    return EXIT.ok;
  }
  if (values['accept-discovered']) {
    const result = await call<InitResult>('project.init', { ...base, mode: 'accept' });
    emit(json, result, () => format.initResult(result));
    return EXIT.ok;
  }
  if (json || !process.stdin.isTTY || !process.stdout.isTTY) {
    throw new VigivelaError(
      'usage',
      'Outside an interactive terminal, vigivela init needs --accept-discovered (save the discovered sources) or --preview (only show them).',
    );
  }

  const found = await call<InitPreview>('project.init', { ...base, mode: 'preview' });
  const choices = await reviewSources(found);
  if (!choices) {
    process.stdout.write('Nothing was saved.\n');
    return EXIT.failure;
  }
  const result = await call<InitResult>('project.init', {
    ...base,
    mode: 'accept',
    add: [...base.add, ...choices.add],
    exclude: [...base.exclude, ...choices.exclude],
  });
  emit(false, result, () => format.initResult(result));
  return EXIT.ok;
}

async function cmdSubmit(args: string[]): Promise<number> {
  const { values, positionals } = parse(() =>
    parseArgs({
      args,
      allowPositionals: true,
      strict: true,
      options: { json: { type: 'boolean' }, 'request-id': { type: 'string' } },
    }),
  );
  const request = positionals[0];
  if (positionals.length !== 1 || request === undefined) {
    throw new VigivelaError('usage', 'Pass the request as one quoted argument: vigivela submit "<request>".');
  }
  const result = await call<SubmissionResult>('order.submit', {
    cwd: process.cwd(),
    request,
    requestId: values['request-id'] ?? `cli-${randomUUID()}`,
    requester: currentUser(),
  });
  emit(values.json ?? false, result, () => format.submission(result));
  return EXIT.ok;
}

async function cmdList(args: string[]): Promise<number> {
  const { values, positionals } = parse(() =>
    parseArgs({ args, allowPositionals: true, strict: true, options: { json: { type: 'boolean' } } }),
  );
  if (positionals.length > 0) throw new VigivelaError('usage', 'vigivela list takes no arguments.');
  const result = await call<OrderList>('order.list', { cwd: process.cwd() });
  emit(values.json ?? false, result, () => format.orderList(result));
  return EXIT.ok;
}

async function cmdStatus(args: string[]): Promise<number> {
  const { values, positionals } = parse(() =>
    parseArgs({ args, allowPositionals: true, strict: true, options: { json: { type: 'boolean' } } }),
  );
  const orderId = positionals[0];
  if (positionals.length !== 1 || orderId === undefined) {
    throw new VigivelaError('usage', 'Usage: vigivela status <orderId>.');
  }
  const result = await call<OrderStatus>('order.status', { cwd: process.cwd(), orderId });
  emit(values.json ?? false, result, () => format.orderStatus(result));
  return EXIT.ok;
}

async function runForeground(): Promise<number> {
  const paths = resolvePaths();
  // Loaded only here, so ordinary client commands never open SQLite.
  const { startService } = await import('../service/server.ts');
  const log = (message: string): void => {
    process.stderr.write(`${new Date().toISOString()} ${message}\n`);
  };
  const service = await startService(paths, log);
  const stop = (): void => void service.close();
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  process.stdout.write(
    `${JSON.stringify({ event: 'ready', pid: process.pid, socketPath: paths.socketPath, stateDir: paths.stateDir })}\n`,
  );
  await service.closed;
  process.off('SIGTERM', stop);
  process.off('SIGINT', stop);
  return EXIT.ok;
}

async function cmdService(args: string[]): Promise<number> {
  const [sub, ...rest] = args;
  const { values, positionals } = parse(() =>
    parseArgs({ args: rest, allowPositionals: true, strict: true, options: { json: { type: 'boolean' } } }),
  );
  if (positionals.length > 0) throw new VigivelaError('usage', `vigivela service ${sub ?? ''} takes no arguments.`);
  const json = values.json ?? false;
  const paths = resolvePaths();

  switch (sub) {
    case 'run':
      return runForeground();
    case 'status': {
      const health = await probe(paths);
      if (!health) {
        emit(json, { schemaVersion: SCHEMA_VERSION, running: false, socketPath: paths.socketPath }, () =>
          `No service is running at ${paths.socketPath}.`,
        );
        return EXIT.serviceUnavailable;
      }
      emit(json, { schemaVersion: SCHEMA_VERSION, running: true, ...health }, () => format.serviceStatus(health));
      return EXIT.ok;
    }
    case 'stop': {
      const health = await probe(paths);
      if (!health) {
        emit(json, { schemaVersion: SCHEMA_VERSION, stopped: false }, () => 'No service was running.');
        return EXIT.ok;
      }
      await rpc(paths.socketPath, 'shutdown', {});
      const deadline = Date.now() + 10_000;
      while ((await probe(paths)) && Date.now() < deadline) await delay(50);
      if (await probe(paths)) throw new VigivelaError('service_unavailable', 'The service did not stop within 10 s.');
      emit(json, { schemaVersion: SCHEMA_VERSION, stopped: true, pid: health.pid }, () =>
        `Service ${health.pid} stopped.`,
      );
      return EXIT.ok;
    }
    case 'unit':
      process.stdout.write(renderUserUnit(selfCommand()));
      return EXIT.ok;
    default:
      throw new VigivelaError('usage', 'Usage: vigivela service run | status | stop | unit.');
  }
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  switch (command) {
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      process.stdout.write(`${USAGE}\n`);
      return EXIT.ok;
    case 'version':
    case '--version':
      process.stdout.write(`${VERSION}\n`);
      return EXIT.ok;
    case 'init':
      return cmdInit(rest);
    case 'submit':
      return cmdSubmit(rest);
    case 'list':
      return cmdList(rest);
    case 'status':
      return cmdStatus(rest);
    case 'service':
      return cmdService(rest);
    default:
      throw new VigivelaError('usage', `Unknown command "${command}". Run "vigivela help".`);
  }
}

function toVigivelaError(error: unknown): VigivelaError {
  if (error instanceof VigivelaError) return error;
  if (error instanceof ServiceUnreachable) return new VigivelaError('service_unavailable', error.message);
  return new VigivelaError('internal', error instanceof Error ? error.message : String(error));
}

const argv = process.argv.slice(2);
main(argv).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    const err = toVigivelaError(error);
    if (argv.includes('--json')) {
      const record: ErrorRecord = {
        schemaVersion: SCHEMA_VERSION,
        error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) },
      };
      process.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
    } else {
      process.stderr.write(`vigivela: ${err.message}\n`);
    }
    process.exitCode = exitCodeFor(err.code);
  },
);
