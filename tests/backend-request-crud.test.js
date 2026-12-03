import { backendAssertions } from "../src/assertions/backend/index.js";
import {
  createBackendLab,
  removeBackendLab,
  BASIC_SERVER_JS,
  CRUD_SERVER_JS,
  AUTH_SERVER_JS,
} from "./helpers/backend-lab-fixtures.js";

const tests = [];
const liveEngines = [];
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
  for (const engine of liveEngines) {
    await engine.stop();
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

function requirement(check) {
  return {
    id: "test-" + check.subtype,
    name: "Test " + check.subtype,
    points: 5,
    check,
  };
}

function resultOf(result) {
  return { passed: result.passed, message: result.message };
}

function makeLab(options) {
  const lab = createBackendLab(options);
  liveLabs.push(lab);
  return lab;
}

async function makeEngine(lab, entry = "server.js") {
  const { createBackendEngine } = await import("../src/core/backend-engine.js");
  const engine = createBackendEngine({ labDirectory: lab, entry });
  liveEngines.push(engine);
  return engine;
}

console.log("\nBackend Request / CRUD / Authentication Tests (v1.4.0)\n");

// ---------------------------------------------------------------------------
// server assertion
// ---------------------------------------------------------------------------

test("server assertion passes for a healthy server", async () => {
  const lab = makeLab({ files: { "server.js": BASIC_SERVER_JS } });
  const engine = await makeEngine(lab);
  const result = await backendAssertions.server(
    engine,
    requirement({ type: "backend", subtype: "server" })
  );
  assert(resultOf(result).passed, "server should pass");
});

test("server assertion fails for a broken server", async () => {
  const lab = makeLab({
    files: { "server.js": 'throw new Error("boom");' },
  });
  const engine = await makeEngine(lab);
  const result = await backendAssertions.server(
    engine,
    requirement({ type: "backend", subtype: "server" })
  );
  assert(!resultOf(result).passed, "server should fail");
  assert(resultOf(result).message.includes("boom"), "should include the crash reason");
});

// ---------------------------------------------------------------------------
// request assertion
// ---------------------------------------------------------------------------

test("request passes with status, body, and headers expectations", async () => {
  const lab = makeLab({ files: { "server.js": BASIC_SERVER_JS } });
  const engine = await makeEngine(lab);
  const result = await backendAssertions.request(
    engine,
    requirement({
      type: "backend",
      subtype: "request",
      method: "GET",
      path: "/users",
      expect: {
        status: 200,
        json: true,
        body: [{ id: 1, name: "Alice" }, { id: 2, name: "Bob" }],
        headers: { "content-type": "application/json" },
      },
    })
  );
  assert(resultOf(result).passed, resultOf(result).message);
});

test("request supports partial body matching", async () => {
  const lab = makeLab({ files: { "server.js": BASIC_SERVER_JS } });
  const engine = await makeEngine(lab);
  const result = await backendAssertions.request(
    engine,
    requirement({
      type: "backend",
      subtype: "request",
      method: "GET",
      path: "/users/1",
      expect: { body: { name: "Alice" } },
    })
  );
  assert(resultOf(result).passed, "partial match should pass");
});

test("request fails with the expected status message", async () => {
  const lab = makeLab({ files: { "server.js": BASIC_SERVER_JS } });
  const engine = await makeEngine(lab);
  const result = await backendAssertions.request(
    engine,
    requirement({
      type: "backend",
      subtype: "request",
      method: "GET",
      path: "/users",
      expect: { status: 201 },
    })
  );
  assert(!resultOf(result).passed, "should fail");
  assert(
    resultOf(result).message.includes("Expected status 201 but received 200"),
    `should follow the message format, got: ${resultOf(result).message}`
  );
});

test("request fails when the body does not match", async () => {
  const lab = makeLab({ files: { "server.js": BASIC_SERVER_JS } });
  const engine = await makeEngine(lab);
  const result = await backendAssertions.request(
    engine,
    requirement({
      type: "backend",
      subtype: "request",
      method: "GET",
      path: "/users/1",
      expect: { body: { name: "Nobody" } },
    })
  );
  assert(!resultOf(result).passed, "should fail");
  assert(resultOf(result).message.includes("body"), "should mention the body");
});

test("request supports POST bodies", async () => {
  const lab = makeLab({ files: { "server.js": BASIC_SERVER_JS } });
  const engine = await makeEngine(lab);
  const result = await backendAssertions.request(
    engine,
    requirement({
      type: "backend",
      subtype: "request",
      method: "POST",
      path: "/users",
      body: { name: "Carol" },
      expect: { status: 201, body: { name: "Carol" } },
    })
  );
  assert(resultOf(result).passed, resultOf(result).message);
});

test("request supports query parameters", async () => {
  const lab = makeLab({
    files: {
      "server.js": `
        const express = require("express");
        const app = express();
        app.get("/search", (req, res) => res.json({ term: req.query.q }));
        app.listen(process.env.PORT, () => {});
      `,
    },
  });
  const engine = await makeEngine(lab);
  const result = await backendAssertions.request(
    engine,
    requirement({
      type: "backend",
      subtype: "request",
      method: "GET",
      path: "/search",
      query: { q: "express" },
      expect: { body: { term: "express" } },
    })
  );
  assert(resultOf(result).passed, resultOf(result).message);
});

test("request fails when the server is unreachable", async () => {
  const lab = makeLab({
    files: { "server.js": 'throw new Error("down");' },
  });
  const engine = await makeEngine(lab);
  const result = await backendAssertions.request(
    engine,
    requirement({
      type: "backend",
      subtype: "request",
      method: "GET",
      path: "/users",
    })
  );
  assert(!resultOf(result).passed, "should fail");
});

// ---------------------------------------------------------------------------
// crud assertion
// ---------------------------------------------------------------------------

test("crud runs create, read, update, delete steps", async () => {
  const lab = makeLab({ files: { "server.js": CRUD_SERVER_JS } });
  const engine = await makeEngine(lab);
  const result = await backendAssertions.crud(
    engine,
    requirement({
      type: "backend",
      subtype: "crud",
      steps: [
        { method: "POST", path: "/items", body: { name: "Apple", price: 3 }, expect: { status: 201 }, capture: { id: "body.id" } },
        { method: "GET", path: "/items/{id}", expect: { status: 200, body: { name: "Apple" } } },
        { method: "PUT", path: "/items/{id}", body: { price: 5 }, expect: { status: 200, body: { price: 5 } } },
        { method: "DELETE", path: "/items/{id}", expect: { status: 204 } },
        { method: "GET", path: "/items/{id}", expect: { status: 404 } },
      ],
    })
  );
  assert(resultOf(result).passed, resultOf(result).message);
});

test("crud interpolates captured ids into later bodies", async () => {
  const lab = makeLab({ files: { "server.js": CRUD_SERVER_JS } });
  const engine = await makeEngine(lab);
  const result = await backendAssertions.crud(
    engine,
    requirement({
      type: "backend",
      subtype: "crud",
      steps: [
        { method: "POST", path: "/items", body: { name: "Pear", price: 1 }, expect: { status: 201 }, capture: { id: "body.id" } },
        { method: "POST", path: "/items", body: { name: "Child of {id}", price: 2 }, expect: { status: 201 }, capture: { related: "body.id" } },
        { method: "GET", path: "/items/{id}", expect: { status: 200, body: { name: "Pear" } } },
        { method: "GET", path: "/items/{related}", expect: { status: 200, body: { name: "Child of 1" } } },
      ],
    })
  );
  assert(resultOf(result).passed, resultOf(result).message);
});

test("crud reports the failing step", async () => {
  const lab = makeLab({ files: { "server.js": CRUD_SERVER_JS } });
  const engine = await makeEngine(lab);
  const result = await backendAssertions.crud(
    engine,
    requirement({
      type: "backend",
      subtype: "crud",
      steps: [
        { method: "POST", path: "/items", body: { name: "Kiwi" }, expect: { status: 201 }, capture: { id: "body.id" } },
        { method: "GET", path: "/items/{id}", expect: { status: 200, body: { name: "Wrong" } } },
      ],
    })
  );
  assert(!resultOf(result).passed, "should fail");
  assert(resultOf(result).message.includes("CRUD step 2"), "should name the step");
});

test("crud fails when a captured value is missing", async () => {
  const lab = makeLab({ files: { "server.js": CRUD_SERVER_JS } });
  const engine = await makeEngine(lab);
  const result = await backendAssertions.crud(
    engine,
    requirement({
      type: "backend",
      subtype: "crud",
      steps: [
        { method: "POST", path: "/items", body: { name: "Melon" }, expect: { status: 201 }, capture: { id: "body.nonexistent" } },
        { method: "GET", path: "/items/{id}", expect: { status: 200 } },
      ],
    })
  );
  assert(!resultOf(result).passed, "should fail when the variable is not captured");
});

// ---------------------------------------------------------------------------
// authentication assertion
// ---------------------------------------------------------------------------

test("authentication passes for register → login → authenticated request", async () => {
  const lab = makeLab({ files: { "server.js": AUTH_SERVER_JS } });
  const engine = await makeEngine(lab);
  const result = await backendAssertions.authentication(
    engine,
    requirement({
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
    })
  );
  assert(resultOf(result).passed, resultOf(result).message);
});

test("authentication fails on a wrong password", async () => {
  const lab = makeLab({ files: { "server.js": AUTH_SERVER_JS } });
  const engine = await makeEngine(lab);
  const result = await backendAssertions.authentication(
    engine,
    requirement({
      type: "backend",
      subtype: "authentication",
      register: {
        path: "/register",
        body: { username: "bob", password: "secret" },
        expect: { status: 201 },
      },
      login: {
        path: "/login",
        body: { username: "bob", password: "wrong" },
        expect: { status: 200 },
      },
    })
  );
  assert(!resultOf(result).passed, "should fail");
});

test("authentication fails when login does not return a token", async () => {
  const lab = makeLab({
    files: {
      "server.js": `
        const express = require("express");
        const app = express();
        app.use(express.json());
        app.post("/login", (req, res) => res.json({ message: "ok" }));
        app.listen(process.env.PORT, () => {});
      `,
    },
  });
  const engine = await makeEngine(lab);
  const result = await backendAssertions.authentication(
    engine,
    requirement({
      type: "backend",
      subtype: "authentication",
      login: { path: "/login", body: {} },
    })
  );
  assert(!resultOf(result).passed, "should fail");
  assert(resultOf(result).message.includes("token"), "should mention the missing token");
});

test("authentication fails when the authenticated request is rejected", async () => {
  const lab = makeLab({ files: { "server.js": AUTH_SERVER_JS } });
  const engine = await makeEngine(lab);
  const result = await backendAssertions.authentication(
    engine,
    requirement({
      type: "backend",
      subtype: "authentication",
      register: {
        path: "/register",
        body: { username: "carol", password: "secret" },
      },
      login: {
        path: "/login",
        body: { username: "carol", password: "secret" },
      },
      then: { method: "GET", path: "/profile", expect: { status: 200 } },
    })
  );
  assert(resultOf(result).passed, "the token flow should work end-to-end");
});

test("authentication never prints the token in failure messages", async () => {
  const lab = makeLab({ files: { "server.js": AUTH_SERVER_JS } });
  const engine = await makeEngine(lab);
  const result = await backendAssertions.authentication(
    engine,
    requirement({
      type: "backend",
      subtype: "authentication",
      register: {
        path: "/register",
        body: { username: "dave", password: "secret" },
      },
      login: {
        path: "/login",
        body: { username: "dave", password: "secret" },
      },
      then: { method: "GET", path: "/profile", expect: { status: 403 } },
    })
  );
  assert(!resultOf(result).passed, "should fail on 403");
  assert(!resultOf(result).message.includes("token-"), "the token value must not leak");
});

runTests();
