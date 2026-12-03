import { loadRequirements } from "../src/core/load-requirements.js";
import fs from "fs";
import os from "os";
import path from "path";
import { createBackendLab, removeBackendLab } from "./helpers/backend-lab-fixtures.js";

const tests = [];

function test(description, fn) {
  tests.push({ description, fn });
}

async function runTests() {
  let failed = 0;
  for (const { description, fn } of tests) {
    try {
      await fn();
      console.log(`  ✔ ${description}`);
    } catch (e) {
      failed++;
      console.log(`  ✘ ${description}: ${e.message}`);
    }
  }
  if (failed > 0) {
    process.exitCode = 1;
  }
}

function assert(condition, msg) {
  if (!condition) throw new Error(msg || "Assertion failed");
}

function loadRequirementsFromArray(requirements) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ltnc-req-")), "requirements.json");
  fs.writeFileSync(file, JSON.stringify({ requirements }));
  try {
    return loadRequirements(file);
  } finally {
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  }
}

function assertThrows(fn, messagePart) {
  let thrown = null;
  try {
    fn();
  } catch (error) {
    thrown = error;
  }
  assert(thrown, `Expected an error but none was thrown`);
  if (messagePart) {
    assert(
      thrown.message.includes(messagePart),
      `Expected error to include "${messagePart}" but got: ${thrown.message}`
    );
  }
}

console.log("\nBackend Validation Tests (v1.4.0)\n");

test("accepts a minimal valid request requirement", () => {
  const definition = loadRequirementsFromArray([
    {
      name: "List users",
      points: 5,
      check: {
        type: "backend",
        subtype: "request",
        method: "GET",
        path: "/users",
        expect: { status: 200 },
      },
    },
  ]);
  assert(definition.requirements.length === 1, "should load one requirement");
});

test("request requires method and path", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "Missing everything",
          points: 5,
          check: { type: "backend", subtype: "request" },
        },
      ]),
    'Backend assertion "request" requires "method" and "path".'
  );
});

test("rejects unknown subtype", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "Bad subtype",
          points: 5,
          check: { type: "backend", subtype: "database" },
        },
      ]),
    'Backend assertion "subtype" must be one of'
  );
});

test("request requires a valid method", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "Bad method",
          points: 5,
          check: {
            type: "backend",
            subtype: "request",
            method: "BANANA",
            path: "/users",
          },
        },
      ]),
    'Backend assertion "request" "method" must be one of'
  );
});

test("request path must start with a slash", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "Bad path",
          points: 5,
          check: {
            type: "backend",
            subtype: "request",
            method: "GET",
            path: "users",
          },
        },
      ]),
    'requires "path" to start with "/"'
  );
});

test("rejects unsupported expect keys", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "Bad expect",
          points: 5,
          check: {
            type: "backend",
            subtype: "request",
            method: "GET",
            path: "/users",
            expect: { status: 200, bananas: true },
          },
        },
      ]),
    'contains an unsupported key "bananas"'
  );
});

test("rejects out-of-range expect.status", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "Bad status",
          points: 5,
          check: {
            type: "backend",
            subtype: "request",
            method: "GET",
            path: "/users",
            expect: { status: 99 },
          },
        },
      ]),
    "numeric \"expect.status\" between 100 and 599"
  );
});

test("rejects non-object expect.body", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "Bad body",
          points: 5,
          check: {
            type: "backend",
            subtype: "request",
            method: "POST",
            path: "/users",
            body: { name: "Alice" },
            expect: { body: "not-an-object" },
          },
        },
      ]),
    '"expect.body" must be an object or array'
  );
});

test("accepts request with query, headers, body, timeout, expect", () => {
  const definition = loadRequirementsFromArray([
    {
      name: "Full request",
      points: 5,
      check: {
        type: "backend",
        subtype: "request",
        method: "POST",
        path: "/users",
        query: { role: "admin" },
        body: { name: "Alice" },
        headers: { "X-Token": "abc" },
        timeout: 2000,
        expect: { status: 201, json: true, body: { name: "Alice" }, headers: { "content-type": "application/json" } },
      },
    },
  ]);
  assert(definition.requirements.length === 1, "should load one requirement");
});

test("crud requires a non-empty steps array", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "Empty steps",
          points: 5,
          check: { type: "backend", subtype: "crud", steps: [] },
        },
      ]),
    '"crud" requires "steps"'
  );
});

test("crud validates each step as a request", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "Bad step",
          points: 5,
          check: {
            type: "backend",
            subtype: "crud",
            steps: [{ method: "GET", path: "/items" }, { method: "GET" }],
          },
        },
      ]),
    'Backend assertion "crud step 2" requires "path".'
  );
});

test("crud validates capture entries", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "Bad capture",
          points: 5,
          check: {
            type: "backend",
            subtype: "crud",
            steps: [
              { method: "POST", path: "/items", capture: { id: "items.0.id" } },
            ],
          },
        },
      ]),
    'must be dotted body paths starting with "body."'
  );
});

test("authentication requires a login object", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "No login",
          points: 5,
          check: { type: "backend", subtype: "authentication" },
        },
      ]),
    'requires a "login" object'
  );
});

test("authentication validates register and login", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "Bad login path",
          points: 5,
          check: {
            type: "backend",
            subtype: "authentication",
            register: { path: "/register", body: { username: "alice", password: "secret" } },
            login: { path: "login", body: { username: "alice", password: "secret" } },
          },
        },
      ]),
    'requires "login" to start with "/"'
  );
});

test("authentication rejects invalid token.from", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "Bad token",
          points: 5,
          check: {
            type: "backend",
            subtype: "authentication",
            login: { path: "/login", body: {} },
            token: { from: "cookie" },
          },
        },
      ]),
    '"token.from" must be "body" or "header"'
  );
});

test("accepts a full authentication requirement", () => {
  const definition = loadRequirementsFromArray([
    {
      name: "Full auth",
      points: 5,
      check: {
        type: "backend",
        subtype: "authentication",
        register: {
          path: "/register",
          body: { username: "alice", password: "secret" },
          expect: { status: 201 },
        },
        login: {
          path: "/login",
          body: { username: "alice", password: "secret" },
          expect: { status: 200 },
        },
        token: { from: "body", path: "token" },
        then: { method: "GET", path: "/profile", expect: { status: 200 } },
      },
    },
  ]);
  assert(definition.requirements.length === 1, "should load one requirement");
});

test("dependency requires a non-empty dependencies array", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "No deps",
          points: 5,
          check: { type: "backend", subtype: "dependency", dependencies: [] },
        },
      ]),
    '"dependency" must include "dependencies"'
  );
});

test("script requires a name", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "No script name",
          points: 5,
          check: { type: "backend", subtype: "script" },
        },
      ]),
    '"script" must include "name"'
  );
});

test("fileExists and folderExists require a path", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "No file path",
          points: 5,
          check: { type: "backend", subtype: "fileExists" },
        },
      ]),
    '"fileExists" must include "path"'
  );
});

test("export and module require a path", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "No module path",
          points: 5,
          check: { type: "backend", subtype: "module" },
        },
      ]),
    '"module" must include "path"'
  );
});

test("route requires a path starting with a slash", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "Bad route path",
          points: 5,
          check: { type: "backend", subtype: "route", path: "users" },
        },
      ]),
    '"route" must include "path"'
  );
});

test("router requires a path and validates routes", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "Bad router routes",
          points: 5,
          check: {
            type: "backend",
            subtype: "router",
            path: "users-router.js",
            routes: [{ method: "GET", path: "/" }, { method: "GET", path: "no-slash" }],
          },
        },
      ]),
    'requires a "path" starting with "/"'
  );
});

test("middleware accepts module, function, and before", () => {
  const definition = loadRequirementsFromArray([
    {
      name: "Middleware",
      points: 5,
      check: {
        type: "backend",
        subtype: "middleware",
        file: "server.js",
        module: "express.json",
        before: "/users",
      },
    },
  ]);
  assert(definition.requirements.length === 1, "should load one requirement");
});

test("backend env values must be primitives", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "Bad env",
          points: 5,
          check: {
            type: "backend",
            subtype: "server",
            env: { TOKEN: { nested: true } },
          },
        },
      ]),
    '"env" value for "TOKEN" must be a string, number, or boolean'
  );
});

test("startupTimeoutMs must be positive", () => {
  assertThrows(
    () =>
      loadRequirementsFromArray([
        {
          name: "Bad timeout",
          points: 5,
          check: {
            type: "backend",
            subtype: "server",
            startupTimeoutMs: -5,
          },
        },
      ]),
    '"startupTimeoutMs" must be a positive number'
  );
});

test("server subtype requires nothing extra", () => {
  const definition = loadRequirementsFromArray([
    {
      name: "Server starts",
      points: 5,
      check: { type: "backend", subtype: "server" },
    },
  ]);
  assert(definition.requirements.length === 1, "should load one requirement");
});

runTests();
