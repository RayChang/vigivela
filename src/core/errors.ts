// Error codes shared by the service, the client and the CLI. Each code maps to
// one CLI exit code and one HTTP status, so every caller reports a failure the same way.

export const EXIT = {
  ok: 0,
  failure: 1,
  usage: 2,
  notFound: 3,
  notRegistered: 4,
  serviceUnavailable: 5,
  conflict: 6,
  alreadyRunning: 7,
} as const;

export type ErrorCode =
  | 'usage'
  | 'invalid_request'
  | 'path_not_found'
  | 'project_not_registered'
  | 'order_not_found'
  | 'case_not_found'
  | 'nothing_to_wait_for'
  | 'notify_failed'
  | 'request_id_conflict'
  | 'service_unavailable'
  | 'service_mismatch'
  | 'service_already_running'
  | 'unsupported_database_version'
  | 'unsafe_directory'
  | 'stale_state'
  | 'decision_not_pending'
  | 'artifacts_changed'
  | 'not_taken_in'
  | 'checks_changed'
  | 'policy_changed'
  | 'claim_conflict'
  | 'claim_obsolete'
  | 'not_authorized'
  | 'invalid_executor_response'
  | 'executor_unavailable'
  | 'dashboard_unavailable'
  | 'internal';

const EXIT_BY_CODE: Record<ErrorCode, number> = {
  usage: EXIT.usage,
  invalid_request: EXIT.usage,
  path_not_found: EXIT.notFound,
  project_not_registered: EXIT.notRegistered,
  order_not_found: EXIT.notFound,
  case_not_found: EXIT.notFound,
  nothing_to_wait_for: EXIT.notFound,
  notify_failed: EXIT.failure,
  request_id_conflict: EXIT.conflict,
  service_unavailable: EXIT.serviceUnavailable,
  service_mismatch: EXIT.serviceUnavailable,
  service_already_running: EXIT.alreadyRunning,
  unsupported_database_version: EXIT.failure,
  unsafe_directory: EXIT.failure,
  stale_state: EXIT.conflict,
  decision_not_pending: EXIT.conflict,
  artifacts_changed: EXIT.conflict,
  not_taken_in: EXIT.conflict,
  checks_changed: EXIT.conflict,
  policy_changed: EXIT.conflict,
  claim_conflict: EXIT.conflict,
  claim_obsolete: EXIT.conflict,
  not_authorized: EXIT.failure,
  invalid_executor_response: EXIT.failure,
  executor_unavailable: EXIT.failure,
  dashboard_unavailable: EXIT.failure,
  internal: EXIT.failure,
};

const HTTP_BY_CODE: Record<ErrorCode, number> = {
  usage: 400,
  invalid_request: 400,
  path_not_found: 404,
  project_not_registered: 404,
  order_not_found: 404,
  case_not_found: 404,
  nothing_to_wait_for: 404,
  notify_failed: 409,
  request_id_conflict: 409,
  service_unavailable: 503,
  service_mismatch: 503,
  service_already_running: 409,
  unsupported_database_version: 500,
  unsafe_directory: 500,
  stale_state: 409,
  decision_not_pending: 409,
  artifacts_changed: 409,
  not_taken_in: 409,
  checks_changed: 409,
  policy_changed: 409,
  claim_conflict: 409,
  claim_obsolete: 409,
  not_authorized: 403,
  invalid_executor_response: 502,
  executor_unavailable: 409,
  dashboard_unavailable: 409,
  internal: 500,
};

const ERROR_CODES = new Set<string>(Object.keys(EXIT_BY_CODE));

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && ERROR_CODES.has(value);
}

export class VigivelaError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'VigivelaError';
    this.code = code;
    this.details = details;
  }
}

export function exitCodeFor(code: ErrorCode): number {
  return EXIT_BY_CODE[code];
}

export function httpStatusFor(code: ErrorCode): number {
  return HTTP_BY_CODE[code];
}
