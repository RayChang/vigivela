// The RPC protocol between clients (CLI, later the plugin) and the service:
// JSON over HTTP on the Unix socket, one POST /rpc/<method> per call.
// Parameters are validated here, at the service boundary.
import { VigivelaError } from './errors.ts';
import { isClientIdShape } from './ids.ts';

export const PROTOCOL_VERSION = 1;
export const SERVICE_NAME = 'vigivela';
export const MAX_REQUEST_CHARS = 100_000;
export const MAX_BODY_BYTES = 1024 * 1024;

export const RPC_METHODS = ['health', 'shutdown', 'project.init', 'order.submit', 'order.list', 'order.status'] as const;
export type RpcMethod = (typeof RPC_METHODS)[number];

export function isRpcMethod(value: string): value is RpcMethod {
  return (RPC_METHODS as readonly string[]).includes(value);
}

export interface HealthResult {
  service: typeof SERVICE_NAME;
  protocolVersion: number;
  version: string;
  pid: number;
  stateDir: string;
  socketPath: string;
  startedAt: string;
}

export interface InitParams {
  cwd: string;
  path: string | null;
  mode: 'preview' | 'accept';
  add: string[];
  exclude: string[];
}

export interface SubmitParams {
  cwd: string;
  request: string;
  requestId: string;
  requester: string | null;
}

export interface ListParams {
  cwd: string;
}

export interface StatusParams {
  cwd: string;
  orderId: string;
}

function invalid(message: string): VigivelaError {
  return new VigivelaError('invalid_request', message);
}

function asObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid('Parameters must be a JSON object.');
  }
  return value as Record<string, unknown>;
}

function str(obj: Record<string, unknown>, key: string): string {
  const value = obj[key];
  if (typeof value !== 'string') throw invalid(`"${key}" must be a string.`);
  return value;
}

function absPath(obj: Record<string, unknown>, key: string): string {
  const value = str(obj, key);
  if (!value.startsWith('/')) throw invalid(`"${key}" must be an absolute path.`);
  return value;
}

function optionalStr(obj: Record<string, unknown>, key: string): string | null {
  const value = obj[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw invalid(`"${key}" must be a string or null.`);
  return value;
}

function strList(obj: Record<string, unknown>, key: string): string[] {
  const value = obj[key];
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string' && v !== '')) {
    throw invalid(`"${key}" must be a list of non-empty strings.`);
  }
  return value as string[];
}

function clientId(obj: Record<string, unknown>, key: string): string {
  const value = str(obj, key);
  if (!isClientIdShape(value)) {
    throw invalid(`"${key}" must be 1-128 characters from A-Z, a-z, 0-9, "_", ".", ":" or "-".`);
  }
  return value;
}

export function parseInitParams(raw: unknown): InitParams {
  const obj = asObject(raw);
  const mode = obj.mode;
  if (mode !== 'preview' && mode !== 'accept') throw invalid('"mode" must be "preview" or "accept".');
  return {
    cwd: absPath(obj, 'cwd'),
    path: optionalStr(obj, 'path'),
    mode,
    add: strList(obj, 'add'),
    exclude: strList(obj, 'exclude'),
  };
}

export function parseSubmitParams(raw: unknown): SubmitParams {
  const obj = asObject(raw);
  const request = str(obj, 'request');
  if (request.trim() === '') throw invalid('The request is empty.');
  if (request.length > MAX_REQUEST_CHARS) {
    throw invalid(`The request is longer than ${MAX_REQUEST_CHARS} characters.`);
  }
  const requester = optionalStr(obj, 'requester');
  if (requester !== null && (requester === '' || requester.length > 256)) {
    throw invalid('"requester" must be 1-256 characters.');
  }
  return {
    cwd: absPath(obj, 'cwd'),
    request,
    requestId: clientId(obj, 'requestId'),
    requester,
  };
}

export function parseListParams(raw: unknown): ListParams {
  const obj = asObject(raw);
  return { cwd: absPath(obj, 'cwd') };
}

export function parseStatusParams(raw: unknown): StatusParams {
  const obj = asObject(raw);
  return { cwd: absPath(obj, 'cwd'), orderId: clientId(obj, 'orderId') };
}
