import { expect } from "../expect.js";

/**
 * Shared expectation evaluation for backend HTTP assertions (v1.4.0).
 *
 * Every behavioral backend assertion (request, crud steps, the
 * authenticated "then" request) captures the same response shape —
 * { status, headers, body, parsedJson, ... } — and evaluates
 * expectations against it through evaluateResponseExpectation().
 * Expectations are evaluated in a fixed order (status, json, body,
 * headers) and failures identify exactly which expectation failed:
 *
 *   "Expected status 201 but received 400."
 *
 * rather than a generic "Request failed".
 */

function fail(requirement, message) {
  return expect({ requirement, condition: false, message });
}

function pass(requirement) {
  return expect({ requirement, condition: true });
}

/**
 * Deep partial match: every property of `expected` must exist on
 * `actual` with an equal value. Objects match partially (extra actual
 * keys are allowed); arrays match with the same length and matching
 * elements (each element compared with partial semantics). Prototypes
 * are ignored so JSON-parsed response bodies compare against plain
 * JSON expectations.
 *
 * @param {*} actual   - The response value (parsed JSON).
 * @param {*} expected - The expected value from the requirement.
 * @returns {boolean}
 */
export function partialMatch(actual, expected) {
  if (actual === expected) {
    return true;
  }
  if (
    typeof actual !== "object" ||
    actual === null ||
    typeof expected !== "object" ||
    expected === null
  ) {
    return false;
  }
  const actualIsArray = Array.isArray(actual);
  const expectedIsArray = Array.isArray(expected);
  if (actualIsArray !== expectedIsArray) {
    return false;
  }
  if (expectedIsArray) {
    if (actual.length !== expected.length) {
      return false;
    }
    return expected.every((entry, index) => partialMatch(actual[index], entry));
  }
  for (const key of Object.keys(expected)) {
    if (!Object.prototype.hasOwnProperty.call(actual, key)) {
      return false;
    }
    if (!partialMatch(actual[key], expected[key])) {
      return false;
    }
  }
  return true;
}

/**
 * Compares a single response header value against the expectation.
 * Header names are case-insensitive; values are compared case-
 * insensitively and tolerate trailing parameters such as
 * "application/json; charset=utf-8".
 *
 * @param {string} actualValue - The received header value (or undefined).
 * @param {string} expectedValue - The expected value from the requirement.
 * @returns {boolean}
 */
export function headerValueMatches(actualValue, expectedValue) {
  if (actualValue === undefined || actualValue === null) {
    return false;
  }
  const actual = String(actualValue).toLowerCase().trim();
  const expected = String(expectedValue).toLowerCase().trim();
  if (actual === expected) {
    return true;
  }
  return actual.startsWith(`${expected};`);
}

/**
 * Evaluates a full expect object against a captured response.
 *
 * @param {object} response - { status, headers, body, parsedJson, bodyText }.
 * @param {object} expected - { status, json, body, headers }.
 * @returns {{ ok: boolean, message?: string }}
 */
export function evaluateResponseExpectation(response, expected) {
  if (!expected || typeof expected !== "object") {
    return { ok: true };
  }

  if (expected.status !== undefined) {
    if (response.status !== expected.status) {
      return {
        ok: false,
        message: `Expected status ${expected.status} but received ${response.status}.`,
      };
    }
  }

  if (expected.json === true) {
    if (!response.parsedJson) {
      const contentType = response.headers?.["content-type"] ?? "none";
      return {
        ok: false,
        message: `Expected a JSON response, but the body could not be parsed as JSON (content-type: ${contentType}).`,
      };
    }
  }

  if (expected.body !== undefined) {
    if (!response.parsedJson) {
      return {
        ok: false,
        message: `Expected the response body to contain ${JSON.stringify(expected.body)}, but the response was not JSON. Received: ${JSON.stringify(response.bodyText ?? "")}`,
      };
    }
    if (!partialMatch(response.body, expected.body)) {
      return {
        ok: false,
        message: `Expected the response body to contain ${JSON.stringify(expected.body)} but received ${JSON.stringify(response.body)}.`,
      };
    }
  }

  if (expected.headers !== undefined) {
    for (const [name, expectedValue] of Object.entries(expected.headers)) {
      const key = String(name).toLowerCase();
      const actualValue = response.headers?.[key];
      if (!headerValueMatches(actualValue, expectedValue)) {
        return {
          ok: false,
          message:
            actualValue === undefined
              ? `Expected response header "${name}" to be "${expectedValue}" but it was not present.`
              : `Expected response header "${name}" to be "${expectedValue}" but received "${actualValue}".`,
        };
      }
    }
  }

  return { ok: true };
}

export { fail, pass };
