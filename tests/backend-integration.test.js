import { run } from "../src/core/runner.js";
import {
  createBackendLab,
  removeBackendLab,
  BASIC_SERVER_JS,
  CRUD_SERVER_JS,
  AUTH_SERVER_JS,
  AUTH_WITH_HASH_SERVER_JS,
  AUTH_HELPER_WITH_BCRYPT_JS,
  USERS_ROUTER_JS,
} from "./helpers/backend-lab-fixtures.js";

const tests = [];
const liveLabs = [];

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
  for (const lab of liveLabs) {
    removeBackendLab(lab);
  }
  if (failed > 0) {
    process.exitCode = 1;
  }
}

function assert(condition, msg) {
  if (!condition) throw new Error(msg || "Assertion failed");
}

function makeLab(options) {
  const lab = createBackendLab(options);
  liveLabs.push(lab);
  return lab;
}

async function summarize(labDir) {
  const results = await run(labDir);
  const outcomes = results.results;
  return {
    total: outcomes.length,
    passed: outcomes.filter((entry) => entry.passed).length,
    failed: outcomes.filter((entry) => !entry.passed).length,
    messages: outcomes.map((entry) => entry.message).filter(Boolean),
  };
}

console.log("\nBackend Integration Tests (full runner, v1.4.0)\n");

test("a complete backend lab passes end to end", async () => {
  const lab = makeLab({
    files: { "server.js": BASIC_SERVER_JS },
    requirements: [
      {
        id: "bk-01",
        name: "Is a backend project",
        points: 5,
        check: { type: "backend", subtype: "backendProject" },
      },
      {
        id: "bk-02",
        name: "Uses express",
        points: 5,
        check: {
          type: "backend",
          subtype: "dependency",
          dependencies: ["express"],
        },
      },
      {
        id: "bk-03",
        name: "Has a start script",
        points: 5,
        check: { type: "backend", subtype: "script", name: "start" },
      },
      {
        id: "bk-04",
        name: "Registers a users route",
        points: 10,
        check: {
          type: "backend",
          subtype: "route",
          path: "/users",
          method: "GET",
        },
      },
      {
        id: "bk-05",
        name: "Parses JSON bodies",
        points: 10,
        check: {
          type: "backend",
          subtype: "middleware",
          module: "express.json",
        },
      },
      {
        id: "bk-06",
        name: "Server starts",
        points: 10,
        check: { type: "backend", subtype: "server" },
      },
      {
        id: "bk-07",
        name: "GET / returns a message",
        points: 10,
        check: {
          type: "backend",
          subtype: "request",
          method: "GET",
          path: "/",
          expect: { status: 200, body: { message: "Hello, world!" } },
        },
      },
      {
        id: "bk-08",
        name: "POST /users creates a user",
        points: 10,
        check: {
          type: "backend",
          subtype: "request",
          method: "POST",
          path: "/users",
          body: { name: "Carol" },
          expect: { status: 201, body: { name: "Carol" } },
        },
      },
    ],
  });
  const summary = await summarize(lab);
  assert(summary.total === 8, `expected 8 requirements, got ${summary.total}`);
  assert(summary.failed === 0, `expected no failures: ${summary.messages.join(" | ")}`);
});

test("failing requirements are reported individually", async () => {
  const lab = makeLab({
    files: { "server.js": BASIC_SERVER_JS },
    requirements: [
      {
        id: "bk-10",
        name: "Missing admin route",
        points: 10,
        check: { type: "backend", subtype: "route", path: "/admin" },
      },
      {
        id: "bk-11",
        name: "Wrong status",
        points: 10,
        check: {
          type: "backend",
          subtype: "request",
          method: "GET",
          path: "/",
          expect: { status: 500 },
        },
      },
      {
        id: "bk-12",
        name: "Missing dependency",
        points: 5,
        check: {
          type: "backend",
          subtype: "dependency",
          dependencies: ["mongoose"],
        },
      },
    ],
  });
  const summary = await summarize(lab);
  assert(summary.total === 3, `expected 3 requirements, got ${summary.total}`);
  assert(summary.passed === 0, "all three should fail");
});

test("a broken server fails behavioral checks but passes static ones", async () => {
  const lab = makeLab({
    files: { "server.js": 'throw new Error("boom");' },
    requirements: [
      {
        id: "bk-20",
        name: "File exists",
        points: 5,
        check: { type: "backend", subtype: "fileExists", path: "server.js" },
      },
      {
        id: "bk-21",
        name: "Server starts",
        points: 10,
        check: { type: "backend", subtype: "server" },
      },
      {
        id: "bk-22",
        name: "GET / works",
        points: 10,
        check: {
          type: "backend",
          subtype: "request",
          method: "GET",
          path: "/",
          expect: { status: 200 },
        },
      },
    ],
  });
  const summary = await summarize(lab);
  assert(summary.total === 3, `expected 3 requirements, got ${summary.total}`);
  assert(summary.failed === 2, "server + request should fail");
  assert(summary.passed === 1, "fileExists should pass");
});

test("CRUD lab runs the full lifecycle through the runner", async () => {
  const lab = makeLab({
    files: { "server.js": CRUD_SERVER_JS },
    requirements: [
      {
        id: "bk-30",
        name: "Full CRUD lifecycle",
        points: 20,
        check: {
          type: "backend",
          subtype: "crud",
          steps: [
            { method: "POST", path: "/items", body: { name: "Apple", price: 3 }, expect: { status: 201 }, capture: { id: "body.id" } },
            { method: "GET", path: "/items/{id}", expect: { status: 200, body: { name: "Apple" } } },
            { method: "PUT", path: "/items/{id}", body: { price: 5 }, expect: { status: 200, body: { price: 5 } } },
            { method: "DELETE", path: "/items/{id}", expect: { status: 204 } },
            { method: "GET", path: "/items/{id}", expect: { status: 404 } },
          ],
        },
      },
    ],
  });
  const summary = await summarize(lab);
  assert(summary.total === 1, `expected 1 requirement, got ${summary.total}`);
  assert(summary.failed === 0, `crud should pass: ${summary.messages.join(" | ")}`);
});

test("authentication lab passes through the runner", async () => {
  const lab = makeLab({
    files: { "server.js": AUTH_SERVER_JS },
    packageJson: {
      dependencies: { express: "^5.1.0", bcryptjs: "^3.0.2" },
    },
    requirements: [
      {
        id: "bk-40",
        name: "Hashes passwords",
        points: 15,
        check: {
          type: "backend",
          subtype: "passwordHash",
          path: "server.js",
        },
      },
      {
        id: "bk-41",
        name: "Register, login, and use the token",
        points: 20,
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
    ],
  });
  const summary = await summarize(lab);
  assert(summary.total === 2, `expected 2 requirements, got ${summary.total}`);
  assert(summary.failed === 0, `auth should pass: ${summary.messages.join(" | ")}`);
});

test("passwordHash via a separate auth helper file", async () => {
  const lab = makeLab({
    files: {
      "server.js": AUTH_WITH_HASH_SERVER_JS,
      "auth.js": AUTH_HELPER_WITH_BCRYPT_JS,
    },
    packageJson: {
      dependencies: { express: "^5.1.0", bcryptjs: "^3.0.2" },
    },
    requirements: [
      {
        id: "bk-50",
        name: "Hashes passwords in auth.js",
        points: 15,
        check: {
          type: "backend",
          subtype: "passwordHash",
          path: "auth.js",
        },
      },
      {
        id: "bk-51",
        name: "auth.js exports a hashing function",
        points: 5,
        check: {
          type: "backend",
          subtype: "export",
          path: "auth.js",
          name: "hashPassword",
        },
      },
      {
        id: "bk-52",
        name: "auth.js loads at runtime",
        points: 5,
        check: {
          type: "backend",
          subtype: "module",
          path: "auth.js",
        },
      },
    ],
  });
  const summary = await summarize(lab);
  assert(summary.total === 3, `expected 3 requirements, got ${summary.total}`);
  assert(summary.failed === 0, `should pass: ${summary.messages.join(" | ")}`);
});

test("router requirement checks a mounted router file", async () => {
  const lab = makeLab({
    files: {
      "server.js": `
        const express = require("express");
        const usersRouter = require("./users-router");
        const app = express();
        app.use(express.json());
        app.use("/users", usersRouter);
        app.get("/", (req, res) => res.json({ message: "Hello, world!" }));
        app.listen(process.env.PORT, () => {});
      `,
      "users-router.js": USERS_ROUTER_JS,
    },
    requirements: [
      {
        id: "bk-60",
        name: "Uses a router",
        points: 10,
        check: {
          type: "backend",
          subtype: "router",
          path: "users-router.js",
          routes: [
            { method: "GET", path: "/" },
            { method: "GET", path: "/:id" },
          ],
        },
      },
      {
        id: "bk-61",
        name: "Server still starts",
        points: 5,
        check: { type: "backend", subtype: "server" },
      },
    ],
  });
  const summary = await summarize(lab);
  assert(summary.total === 2, `expected 2 requirements, got ${summary.total}`);
  assert(summary.failed === 0, `should pass: ${summary.messages.join(" | ")}`);
});

test("backend requirements can mix with JavaScript assertions", async () => {
  const lab = makeLab({
    entry: "server.js",
    files: {
      "server.js": BASIC_SERVER_JS,
    },
    requirements: [
      {
        id: "bk-70",
        name: "Server starts",
        points: 5,
        check: { type: "backend", subtype: "server" },
      },
      {
        id: "bk-71",
        name: "A helper variable exists",
        points: 5,
        check: { type: "variable", name: "users" },
      },
    ],
  });
  const summary = await summarize(lab);
  assert(summary.total === 2, `expected 2 requirements, got ${summary.total}`);
  assert(summary.passed === 1, "only the backend one should pass");
  assert(summary.failed === 1, "the JS variable should fail (server.js has no global)");
});

runTests();
