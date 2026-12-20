// What the clients of the model services share about sending a request once
// and asking again: how the one request is sent, and how long to wait.

// Every request on a connection of its own. Bun's fetch sends a request again
// by itself, and tells nobody, when the kept connection it went out on drops
// (seen with 1.3.11, not with 1.4.5): such a request may be paid for twice.
// This is Bun's meaning of `keepalive`, not the browser's.
export const OWN_CONNECTION = { keepalive: false } as const;

// Wait, or until the signal says that the call is over.
export type Wait = (ms: number, signal: AbortSignal) => Promise<void>;

export const pause: Wait = (ms, signal) =>
  new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
    if (signal.aborted) done();
  });

// Codes that mean no connection was made, so that nothing of the request was
// sent. Any other failure may have come after it was.
const NEVER_CONNECTED: readonly string[] = ['ConnectionRefused', 'ECONNREFUSED', 'ENOTFOUND', 'FailedToOpenSocket'];

// Whether a failure says that no connection was made. A client wraps the
// failure of the connection in its own, so the innermost cause is read.
export function neverConnected(error: unknown): boolean {
  let at: unknown = error;
  // Bounded: a cause can name its own error.
  for (let depth = 0; depth < 8 && at instanceof Error && at.cause !== undefined; depth += 1) at = at.cause;
  const code = typeof at === 'object' && at !== null ? (at as { code?: unknown }).code : undefined;
  return typeof code === 'string' && NEVER_CONNECTED.includes(code);
}
