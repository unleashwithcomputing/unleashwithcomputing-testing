import { fail, pass, evaluateResponseExpectation } from "./expect.js";
import { extractByPath, applyStepSubstitutions } from "./request-assertions.js";

/**
 * Authentication workflow assertion (v1.4.0).
 *
 * Runs a real authentication flow against the student server:
 *
 *   1. Optionally registers a user (POST check.register).
 *   2. Logs in (POST check.login) and captures the returned token.
 *   3. Optionally sends an authenticated request (check.then) with the
 *      captured token, e.g. GET /profile → 200, or PUT /users/2 → 403.
 *
 * check fields:
 *   - register — optional { path, body, expect } registration request.
 *   - login    — required { path, body, expect } login request.
 *   - token    — optional token extraction config:
 *       { from: "body" | "header", path: <dotted path or header name>,
 *         header: <header to send on the authenticated request>,
 *         scheme: <auth scheme, default "Bearer"> }
 *     Defaults to reading response body property "token" and sending
 *     "Authorization: Bearer <token>".
 *   - then     — optional authenticated request: a standard request
 *                definition ({ method, path, body, query, headers,
 *                expect }) executed with the captured token attached.
 *
 * No JWT-specific assumptions are made: the token is whatever value
 * the login response returns at the configured location.
 *
 * The captured token is never printed in failure messages.
 */
export async function authenticationAssertion(engine, requirement) {
  const { check } = requirement;

  // -------------------------------------------------------------------------
  // 1. Optional registration.
  // -------------------------------------------------------------------------

  if (check.register) {
    const registerStep = applyStepSubstitutions(check.register, {});
    const registration = await engine.request({
      ...registerStep,
      method: registerStep.method || "POST",
    });
    if (!registration.ok) {
      return fail(
        requirement,
        `Registration request failed: ${registration.error}`
      );
    }
    const registrationExpectation = evaluateResponseExpectation(
      registration,
      registerStep.expect ?? { status: 201 }
    );
    if (!registrationExpectation.ok) {
      return fail(
        requirement,
        `Registration (${registerStep.method || "POST"} ${registerStep.path}) failed: ${registrationExpectation.message}`
      );
    }
  }

  // -------------------------------------------------------------------------
  // 2. Login.
  // -------------------------------------------------------------------------

  const loginStep = applyStepSubstitutions(check.login, {});
  const login = await engine.request({
    ...loginStep,
    method: loginStep.method || "POST",
  });
  if (!login.ok) {
    return fail(requirement, `Login request failed: ${login.error}`);
  }

  const loginExpectation = evaluateResponseExpectation(
    login,
    loginStep.expect ?? { status: 200 }
  );
  if (!loginExpectation.ok) {
    return fail(
      requirement,
      `Login (${loginStep.method || "POST"} ${loginStep.path}) failed: ${loginExpectation.message}`
    );
  }

  // -------------------------------------------------------------------------
  // 3. Capture the authentication token.
  //
  // A token is only required when the login is expected to succeed. For
  // negative requirements (e.g. wrong password → 401) the login response
  // legitimately has no token, and the authenticated request cannot run.
  // -------------------------------------------------------------------------

  const loginExpectedStatus = loginStep.expect?.status;
  const loginExpectedSuccess = loginExpectedStatus === undefined || loginExpectedStatus < 400;
  const tokenConfig = check.token && typeof check.token === "object" ? check.token : {};
  const tokenFrom = tokenConfig.from === "header" ? "header" : "body";
  const tokenPath = tokenConfig.path ?? "token";

  let token;
  if (loginExpectedSuccess) {
    if (tokenFrom === "header") {
      const key = String(tokenPath).toLowerCase();
      token = login.headers?.[key];
    } else {
      token = extractByPath(login.body, tokenPath);
    }

    if (token === undefined || token === null || token === "") {
      const location =
        tokenFrom === "header"
          ? `the "${tokenPath}" response header`
          : `the response body property "${tokenPath}"`;
      return fail(
        requirement,
        `Login (${loginStep.method || "POST"} ${loginStep.path}) did not return an authentication token. ` +
          `Expected to find it in ${location}. Check that your login endpoint returns a token after a successful login.`
      );
    }
  }

  // -------------------------------------------------------------------------
  // 4. Optional authenticated request.
  // -------------------------------------------------------------------------

  if (check.then && loginExpectedSuccess) {
    const headerName = tokenConfig.header ?? "Authorization";
    const scheme = tokenConfig.scheme ?? "Bearer";

    const thenStep = applyStepSubstitutions(check.then, {});
    const thenHeaders = {
      ...(thenStep.headers ?? {}),
      [headerName]: `${scheme} ${token}`,
    };

    const response = await engine.request({
      ...thenStep,
      headers: thenHeaders,
    });
    if (!response.ok) {
      return fail(
        requirement,
        `Authenticated request (${thenStep.method || "GET"} ${thenStep.path}) failed: ${response.error}`
      );
    }

    const evaluation = evaluateResponseExpectation(response, thenStep.expect);
    if (!evaluation.ok) {
      return fail(
        requirement,
        `Authenticated request (${thenStep.method || "GET"} ${thenStep.path}) failed: ${evaluation.message}`
      );
    }
  }

  return pass(requirement);
}
