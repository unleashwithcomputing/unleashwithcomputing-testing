import { fail, pass, evaluateResponseExpectation } from "./expect.js";

/**
 * Behavioral HTTP assertions (v1.4.0).
 *
 *   - server    — the student application starts and begins listening.
 *   - request   — one HTTP request with method/path/query/headers/body
 *                 plus expectations (status, json, body, headers).
 *   - crud      — a multi-step workflow (create → read → update →
 *                 delete) where responses can capture values (e.g. an
 *                 id) that later steps interpolate into paths and
 *                 bodies via {name} templates.
 *
 * All three run against the real student process through the backend
 * engine's HTTP client — never against source text.
 */

/**
 * Asserts the student server starts and becomes reachable.
 *
 * check fields:
 *   - command            — optional full command line (e.g. "node server.js",
 *                          "npm start"); defaults to "node <entry>".
 *   - entry              — optional entry file override (relative to the lab).
 *   - env                — optional extra environment variables.
 *   - startupTimeoutMs   — optional startup timeout override.
 */
export async function serverAssertion(engine, requirement) {
  const { check } = requirement;
  const started = await engine.ensureStarted(check);
  if (!started.ok) {
    return fail(requirement, started.error);
  }
  return pass(requirement);
}

/**
 * Asserts a single HTTP request against the student server.
 *
 * check fields:
 *   - method   — GET (default), POST, PUT, PATCH, or DELETE.
 *   - path     — request path, e.g. "/users/42" or "/users?role=admin".
 *   - query    — optional query parameters object (appended to path).
 *   - body     — optional JSON request body (object or array).
 *   - headers  — optional extra request headers.
 *   - expect   — optional { status, json, body, headers } expectations.
 *   - timeout  — optional request timeout in milliseconds.
 */
export async function requestAssertion(engine, requirement) {
  const { check } = requirement;
  const response = await engine.request(check);
  if (!response.ok) {
    return fail(requirement, response.error);
  }
  const evaluation = evaluateResponseExpectation(response, check.expect);
  if (!evaluation.ok) {
    return fail(requirement, evaluation.message);
  }
  return pass(requirement);
}

/**
 * Extracts a value from a parsed JSON response using a dotted path
 * expression such as "id" or "body.users[0].name". A leading "body."
 * segment is optional and ignored — the value being searched is
 * already the response body.
 *
 * @param {*} value - The response body (or header object).
 * @param {string} expression - The path expression.
 * @returns {*} The extracted value, or undefined.
 */
export function extractByPath(value, expression) {
  const segments = String(expression)
    .replace(/\[(\d+)\]/g, ".$1")
    .split(".")
    .filter(Boolean);
  if (segments[0] === "body") {
    segments.shift();
  }
  let current = value;
  for (const segment of segments) {
    if (current === null || current === undefined) {
      return undefined;
    }
    if (!Object.prototype.hasOwnProperty.call(current, segment)) {
      return undefined;
    }
    current = current[segment];
  }
  return current;
}

function interpolate(text, variables) {
  return String(text).replace(/\{([A-Za-z0-9_]+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(variables, name)
      ? String(variables[name])
      : match
  );
}

function interpolateValue(value, variables) {
  return typeof value === "string" ? interpolate(value, variables) : value;
}

function interpolateDeep(value, variables) {
  if (typeof value === "string") {
    return interpolate(value, variables);
  }
  if (Array.isArray(value)) {
    return value.map((entry) => interpolateDeep(entry, variables));
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, entry] of Object.entries(value)) {
      out[key] = interpolateDeep(entry, variables);
    }
    return out;
  }
  return value;
}

/**
 * Applies captured-variable substitution to a step definition.
 * Templates like {id} inside paths, bodies, query values, and header
 * values are replaced with captured values from earlier steps.
 *
 * @param {object} step - The step definition.
 * @param {object} variables - The captured variables map.
 * @returns {object} A shallow copy with interpolated values.
 */
export function applyStepSubstitutions(step, variables) {
  const substituted = { ...step };
  if (typeof step.path === "string") {
    substituted.path = interpolate(step.path, variables);
  }
  if (step.body !== undefined) {
    substituted.body = interpolateDeep(step.body, variables);
  }
  if (step.query) {
    substituted.query = {};
    for (const [key, value] of Object.entries(step.query)) {
      substituted.query[key] = interpolateValue(value, variables);
    }
  }
  if (step.headers) {
    substituted.headers = {};
    for (const [key, value] of Object.entries(step.headers)) {
      substituted.headers[key] = interpolateValue(value, variables);
    }
  }
  return substituted;
}

/**
 * Asserts a full CRUD workflow through ordered request steps.
 *
 * check.steps — non-empty array of request definitions. Each step
 * supports the request fields plus an optional "capture" map:
 *
 *   "capture": { "id": "body.id" }
 *
 * which stores a value from the step's JSON response body (dotted
 * path expression) into a variable usable by later steps as {id}.
 *
 * The first step that fails reports the step number, the request that
 * was made, and the exact expectation that failed.
 */
export async function crudAssertion(engine, requirement) {
  const { check } = requirement;
  const variables = {};

  for (let index = 0; index < check.steps.length; index++) {
    const step = applyStepSubstitutions(check.steps[index], variables);
    const label = `${step.method || "GET"} ${step.path}`;

    const response = await engine.request(step);
    if (!response.ok) {
      return fail(
        requirement,
        `CRUD step ${index + 1} (${label}) failed: ${response.error}`
      );
    }

    const evaluation = evaluateResponseExpectation(response, step.expect);
    if (!evaluation.ok) {
      return fail(
        requirement,
        `CRUD step ${index + 1} (${label}) failed: ${evaluation.message}`
      );
    }

    if (step.capture && typeof step.capture === "object") {
      for (const [name, expression] of Object.entries(step.capture)) {
        const captured = extractByPath(response.body, expression);
        if (captured !== undefined) {
          variables[name] = captured;
        }
      }
    }
  }

  return pass(requirement);
}
