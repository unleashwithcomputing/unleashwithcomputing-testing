/**
 * Backend assertion constants (v1.4.0).
 *
 * Kept in a dedicated constants module so future framework versions
 * can adjust timeouts and port ranges without changing any assertion
 * schema.
 */

/**
 * How long to wait for a student backend to start listening on the
 * test port before failing with a startup timeout.
 */
export const STARTUP_TIMEOUT_MS = 15000;

/**
 * How long a single HTTP request may take before it is aborted.
 */
export const REQUEST_TIMEOUT_MS = 10000;

/**
 * How long to wait for a student module to finish loading (the
 * "module" assertion) before giving up.
 */
export const MODULE_LOAD_TIMEOUT_MS = 5000;

/**
 * Interval between readiness probes while polling the test port.
 */
export const READY_POLL_INTERVAL_MS = 100;

/**
 * Grace period between SIGTERM and SIGKILL when stopping a server.
 */
export const SHUTDOWN_GRACE_MS = 2000;

/**
 * The HTTP methods backend assertions can issue and verify.
 */
export const SUPPORTED_HTTP_METHODS = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
]);

/**
 * Environment variable injected into every spawned server so labs do
 * not need a hard-coded production port. The framework always manages
 * this value; check.env can never override it.
 */
export const PORT_ENV_VAR = "PORT";

/**
 * Number of output chunks kept per spawned server for failure
 * diagnostics. Bound so a chatty student app cannot exhaust memory.
 */
export const MAX_OUTPUT_CHUNKS = 200;

/**
 * Maximum characters of server output shown in a failure message.
 */
export const MAX_DIAGNOSTIC_CHARS = 2000;
