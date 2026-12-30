// What an order can wait for, by the names the service records (`waiting.cause`). Whoever tells an owner of a waiting order
// has a sentence for each: the page keeps them by this type (src/web/waiting/causes.ts), so one that is added here and has
// none there does not compile. `cause` in the public contract is a text, as a reader may be older than the service.
export const WAITING_CAUSES = [
  // A person decides.
  'question_pending',
  'approval_pending',
  'change_pending',
  'judgment_pending',
  // A result that passed, on its way in.
  'not_taken_in',
  'request_open',
  'request_to_open',
  'request_clash',
  'request_gone',
  'push_needs_login',
  'push_refused',
  'push_waits',
  'secret_found',
  // A series.
  'in_series',
  'series_turn',
  'series_look',
  'series_held',
  // Who does the work.
  'intake_not_started',
  'executor_not_chosen',
  'executor_not_authorized',
  'executor_login',
  'executor_quota',
  'executor_not_installed',
  'executor_billing',
  'executor_confinement',
  'executor_other',
  'temporary_failure',
  // It stopped on the way.
  'blocked',
  'limit_reached',
  'no_progress',
  'rounds',
  'out_of_scope',
  'protected',
  'unverified',
  'unverifiable_criteria',
  'check_changed',
  'ambiguous_effect',
  'stop_condition',
  'not_authorized',
  'authorization_revoked',
  'capability_unavailable',
  'executor_error',
  'review_failed',
  'delivery_failed',
  'service_error',
] as const;
export type WaitingCause = (typeof WAITING_CAUSES)[number];

// Why an order waits, where the service itself says it.
export interface Waits {
  cause: WaitingCause;
  detail: string;
}
