import traverse from "@babel/traverse";
import { fail, pass } from "./expect.js";
import {
  getRouteRegistrations,
  getMemberCalls,
  getRouterCreations,
  getBindingsForModule,
} from "./ast.js";

/**
 * Express source assertions (v1.4.0).
 *
 * These assertions inspect the Express application's source through an
 * AST — never string matching — so formatting differences cannot
 * change results. They verify *registration*:
 *
 *   - route      — the app registers a route for a path (and method).
 *   - router     — a file creates an express.Router() and registers routes.
 *   - middleware — the app registers middleware via app.use()/router.use().
 *
 * Behavioral route and middleware requirements (status codes, JSON
 * responses, 401/403 behavior, middleware rejection) are verified with
 * the request/authentication assertions instead, which exercise the
 * real running server.
 */

/**
 * Asserts the Express application registers a route.
 *
 * check fields:
 *   - file    — the app file (relative to the lab); defaults to the lab entry.
 *   - path    — the route path, e.g. "/users/:id" (required).
 *   - method  — optional HTTP method (GET, POST, PUT, PATCH, DELETE).
 *
 * Path matching: dynamic segments are compared positionally — a
 * requirement of "/users/:id" matches a student route of
 * "/users/:userId", because both are parameterized in the same
 * position. Static segments must match exactly.
 */
export function routeAssertion(engine, requirement) {
  const { check } = requirement;
  const file = check.file || engine.entryFile;

  if (!file || !engine.fileExists(file)) {
    return fail(
      requirement,
      `Expected the app file "${file ?? check.file}" to exist so routes can be verified. Create it in the lab.`
    );
  }

  const { ast, error } = engine.getSourceAst(file);
  if (error) {
    return fail(requirement, error.message);
  }

  const registrations = getRouteRegistrations(ast);
  const wantedMethod = check.method ? check.method.toUpperCase() : null;

  const matches = registrations.filter(
    (registration) =>
      routePathsMatch(registration.path, check.path) &&
      (!wantedMethod || registration.method === wantedMethod)
  );

  if (matches.length === 0) {
    const methodLabel = wantedMethod ? `${wantedMethod} ` : "";
    const found = registrations.map(
      (registration) => `${registration.method} ${registration.path ?? "(dynamic path)"}`
    );
    const detail =
      found.length > 0
        ? ` The routes found in "${file}" were: ${found.join(", ")}.`
        : ` No routes were found in "${file}".`;
    return fail(
      requirement,
      `Expected "${file}" to register a ${methodLabel}route for "${check.path}".${detail}`
    );
  }

  return pass(requirement);
}

/**
 * Compares a registered route path against the required path.
 * Dynamic segments (".../:id") match any parameter name in the same
 * position; literal segments must be equal. A non-literal (dynamic)
 * registered path cannot match a literal requirement.
 *
 * @param {string|null} actual - The registered path literal.
 * @param {string} expected - The required path.
 * @returns {boolean}
 */
function routePathsMatch(actual, expected) {
  if (typeof actual !== "string") {
    return false;
  }
  if (actual === expected) {
    return true;
  }
  const actualSegments = actual.split("/");
  const expectedSegments = expected.split("/");
  if (actualSegments.length !== expectedSegments.length) {
    return false;
  }
  return expectedSegments.every((segment, index) => {
    const actualSegment = actualSegments[index];
    if (segment.startsWith(":")) {
      return actualSegment.startsWith(":");
    }
    return actualSegment === segment;
  });
}

/**
 * Asserts a file creates an express.Router() and (optionally)
 * registers routes on it.
 *
 * check fields:
 *   - path    — the router file (relative to the lab, required).
 *   - routes  — optional array of { method, path } registrations the
 *               router file must declare.
 */
export function routerAssertion(engine, requirement) {
  const { check } = requirement;

  if (!engine.fileExists(check.path)) {
    return fail(
      requirement,
      `Expected the router file "${check.path}" to exist, but it was not found. Create it in the lab.`
    );
  }

  const { ast, error } = engine.getSourceAst(check.path);
  if (error) {
    return fail(requirement, error.message);
  }

  const expressBindings = getBindingsForModule(ast, "express");
  const aliases = new Set(expressBindings.length > 0 ? expressBindings : ["express"]);
  const creations = getRouterCreations(ast, aliases);

  if (creations.length === 0) {
    return fail(
      requirement,
      `Expected "${check.path}" to create a router with express.Router().`
    );
  }

  if (check.routes && check.routes.length > 0) {
    const registrations = getRouteRegistrations(ast);
    for (const expected of check.routes) {
      const method = String(expected.method).toUpperCase();
      const matched = registrations.some(
        (registration) =>
          routePathsMatch(registration.path, expected.path) &&
          registration.method === method
      );
      if (!matched) {
        const found = registrations.map(
          (registration) => `${registration.method} ${registration.path ?? "(dynamic path)"}`
        );
        const detail =
          found.length > 0
            ? ` The routes found in "${check.path}" were: ${found.join(", ")}.`
            : ` No routes were found in "${check.path}".`;
        return fail(
          requirement,
          `Expected "${check.path}" to register a ${method} route for "${expected.path}".${detail}`
        );
      }
    }
  }

  return pass(requirement);
}

/**
 * Asserts the app registers middleware through app.use() (or a
 * router's use()).
 *
 * check fields:
 *   - file      — the app file (relative to the lab); defaults to the
 *                 lab entry.
 *   - module    — optional middleware source, e.g. "express.json",
 *                 "express.urlencoded", "cors", "helmet". Matches a
 *                 use() argument that is the module's middleware (a
 *                 call like express.json() / cors(), or a binding
 *                 imported/required from that module).
 *   - function  — optional custom middleware function name that must
 *                 be passed to use().
 *   - before    — optional route path; the middleware must be
 *                 registered before a route for this path in source
 *                 order.
 *
 * At least one of module/function/before is recommended; with none,
 * the assertion verifies that the app registers *some* middleware.
 */
export function middlewareAssertion(engine, requirement) {
  const { check } = requirement;
  const file = check.file || engine.entryFile;

  if (!file || !engine.fileExists(file)) {
    return fail(
      requirement,
      `Expected the app file "${file ?? check.file}" to exist so middleware can be verified. Create it in the lab.`
    );
  }

  const { ast, error } = engine.getSourceAst(file);
  if (error) {
    return fail(requirement, error.message);
  }

  const useCalls = getMemberCalls(ast, "use");
  if (useCalls.length === 0) {
    return fail(
      requirement,
      `No app.use() or router.use() calls were found in "${file}". Register middleware to configure the app (e.g. app.use(express.json())).`
    );
  }

  if (check.function) {
    const matches = useCalls.some((call) =>
      callHasArgumentNamed(ast, call, check.function)
    );
    if (!matches) {
      return fail(
        requirement,
        `Expected "${file}" to register the "${check.function}" middleware with app.use() or router.use().`
      );
    }
  }

  if (check.module) {
    const matches = useCalls.some((call) =>
      callUsesModule(ast, call, check.module)
    );
    if (!matches) {
      return fail(
        requirement,
        `Expected "${file}" to register middleware from "${check.module}" with app.use() or router.use().`
      );
    }
  }

  if (check.before) {
    const registrations = getRouteRegistrations(ast);
    const targetRoute = registrations.find(
      (registration) =>
        routePathsMatch(registration.path, check.before) &&
        (check.method ? registration.method === check.method.toUpperCase() : true)
    );
    if (!targetRoute) {
      return fail(
        requirement,
        `Could not verify middleware ordering: no route for "${check.before}" was found in "${file}".`
      );
    }
    const middlewareBeforeRoute = useCalls.some(
      (call) => call.start < targetRoute.start
    );
    if (!middlewareBeforeRoute) {
      return fail(
        requirement,
        `Expected middleware to be registered before the "${check.before}" route in "${file}" (app.use() must come before route handlers).`
      );
    }
  }

  return pass(requirement);
}

/**
 * Collects the identifiers of every argument passed to a member call.
 *
 * @param {object} ast - The parsed AST.
 * @param {object} call - { start } of the member call.
 * @returns {string[]} Identifier names used as arguments.
 */
function callArgumentNames(ast, call) {
  const names = [];
  let found = false;
  traverseSource(ast, (path) => {
    if (
      !found &&
      path.node.type === "CallExpression" &&
      (path.node.start ?? 0) === call.start
    ) {
      found = true;
      for (const argument of path.node.arguments) {
        if (argument.type === "Identifier") {
          names.push(argument.name);
        } else if (argument.type === "CallExpression") {
          if (argument.callee.type === "Identifier") {
            names.push(argument.callee.name);
          } else if (argument.callee.type === "MemberExpression") {
            names.push(memberCallPropertyName(argument.callee));
          }
        }
      }
      path.stop();
    }
  });
  return names;
}

function memberCallPropertyName(callee) {
  const property = callee.property;
  return property && property.type === "Identifier" ? property.name : null;
}

/**
 * Checks whether a use() call passes the named function.
 *
 * @param {object} ast - The parsed AST.
 * @param {object} call - { start } of the use() call.
 * @param {string} name - The function name.
 * @returns {boolean}
 */
function callHasArgumentNamed(ast, call, name) {
  return callArgumentNames(ast, call).includes(name);
}

/**
 * Checks whether a use() call passes middleware coming from the given
 * module.
 *
 * The module specifier may include a member ("express.json"): the call
 * must then pass `express.json()` (or `alias.json()` where alias is
 * bound to express). Without a member ("cors"), the call must pass an
 * identifier bound from that module, or a call of it (`cors()`).
 *
 * @param {object} ast - The parsed AST.
 * @param {object} call - { start } of the use() call.
 * @param {string} moduleSpecifier - e.g. "express.json" or "cors".
 * @returns {boolean}
 */
function callUsesModule(ast, call, moduleSpecifier) {
  const parts = moduleSpecifier.split(".");
  const moduleName = parts[0];
  const member = parts.length > 1 ? parts[1] : null;

  const bindings = getBindingsForModule(ast, moduleName);
  const boundNames = new Set(bindings.length > 0 ? bindings : [moduleName]);

  const argumentNames = callArgumentNames(ast, call);

  if (member) {
    // express.json() / alias.json() — the member call property name
    // appears in the argument names, and the object must be bound to
    // the module.
    if (!argumentNames.includes(member)) {
      return false;
    }
    return useCallHasMemberObject(ast, call, boundNames, member);
  }

  return argumentNames.some((name) => boundNames.has(name));
}

/**
 * Checks that a use() call passes `alias.member(...)` where alias is
 * one of the given bound names.
 *
 * @param {object} ast - The parsed AST.
 * @param {object} call - { start } of the use() call.
 * @param {Set<string>} boundNames - Names bound to the module.
 * @param {string} member - The member property name.
 * @returns {boolean}
 */
function useCallHasMemberObject(ast, call, boundNames, member) {
  let result = false;
  let found = false;
  traverseSource(ast, (path) => {
    if (found) {
      return;
    }
    if (
      path.node.type === "CallExpression" &&
      (path.node.start ?? 0) === call.start
    ) {
      found = true;
      for (const argument of path.node.arguments) {
        if (argument.type === "CallExpression") {
          const { callee } = argument;
          if (
            callee.type === "MemberExpression" &&
            callee.property.type === "Identifier" &&
            callee.property.name === member
          ) {
            const objectName =
              callee.object.type === "Identifier" ? callee.object.name : null;
            if (objectName && boundNames.has(objectName)) {
              result = true;
            }
          }
        }
      }
      path.stop();
    }
  });
  return result;
}

/**
 * Walks the AST calling the visitor for every node.
 */
function traverseSource(ast, visitor) {
  traverse(ast, { enter: visitor });
}
