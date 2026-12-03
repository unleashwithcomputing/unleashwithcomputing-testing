import { createBackendEngine } from "../src/core/backend-engine.js";
import { backendAssertions } from "../src/assertions/backend/index.js";
import {
  createBackendLab,
  removeBackendLab,
  BASIC_SERVER_JS,
  ROUTER_SERVER_JS,
  USERS_ROUTER_JS,
} from "./helpers/backend-lab-fixtures.js";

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

console.log("\nBackend Express Source Assertion Tests (v1.4.0)\n");

test("route passes for a registered GET route", async () => {
  const lab = createBackendLab({ files: { "server.js": BASIC_SERVER_JS } });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.route(
      engine,
      requirement({ type: "backend", subtype: "route", path: "/users" })
    );
    assert(resultOf(result).passed, "should pass for /users");
  } finally {
    removeBackendLab(lab);
  }
});

test("route matches a method-specific registration", async () => {
  const lab = createBackendLab({ files: { "server.js": BASIC_SERVER_JS } });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const post = await backendAssertions.route(
      engine,
      requirement({ type: "backend", subtype: "route", path: "/users", method: "POST" })
    );
    assert(resultOf(post).passed, "POST /users should pass");
    const patch = await backendAssertions.route(
      engine,
      requirement({ type: "backend", subtype: "route", path: "/users", method: "PATCH" })
    );
    assert(!resultOf(patch).passed, "PATCH /users should fail");
  } finally {
    removeBackendLab(lab);
  }
});

test("route matches dynamic parameters positionally", async () => {
  const lab = createBackendLab({ files: { "server.js": BASIC_SERVER_JS } });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.route(
      engine,
      requirement({ type: "backend", subtype: "route", path: "/users/:id" })
    );
    assert(resultOf(result).passed, ":id should match :id positionally");
  } finally {
    removeBackendLab(lab);
  }
});

test("route fails for a missing route", async () => {
  const lab = createBackendLab({ files: { "server.js": BASIC_SERVER_JS } });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.route(
      engine,
      requirement({ type: "backend", subtype: "route", path: "/admin" })
    );
    assert(!resultOf(result).passed, "should fail for /admin");
    assert(resultOf(result).message.includes("/admin"), "should mention the missing path");
  } finally {
    removeBackendLab(lab);
  }
});

test("route supports an explicit file", async () => {
  const lab = createBackendLab({
    files: {
      "server.js": BASIC_SERVER_JS,
      "src/app.js": `
        const express = require("express");
        const app = express();
        app.get("/health", (req, res) => res.json({ ok: true }));
        module.exports = app;
      `,
    },
  });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.route(
      engine,
      requirement({ type: "backend", subtype: "route", file: "src/app.js", path: "/health" })
    );
    assert(resultOf(result).passed, "should find /health in src/app.js");
  } finally {
    removeBackendLab(lab);
  }
});

test("router passes for a file creating express.Router()", async () => {
  const lab = createBackendLab({
    files: {
      "server.js": ROUTER_SERVER_JS,
      "users-router.js": USERS_ROUTER_JS,
    },
  });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.router(
      engine,
      requirement({ type: "backend", subtype: "router", path: "users-router.js" })
    );
    assert(resultOf(result).passed, "should pass");
  } finally {
    removeBackendLab(lab);
  }
});

test("router verifies expected routes on the router", async () => {
  const lab = createBackendLab({
    files: {
      "server.js": ROUTER_SERVER_JS,
      "users-router.js": USERS_ROUTER_JS,
    },
  });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const pass = await backendAssertions.router(
      engine,
      requirement({
        type: "backend",
        subtype: "router",
        path: "users-router.js",
        routes: [
          { method: "GET", path: "/" },
          { method: "GET", path: "/:id" },
        ],
      })
    );
    assert(resultOf(pass).passed, "should pass for declared routes");
    const fail = await backendAssertions.router(
      engine,
      requirement({
        type: "backend",
        subtype: "router",
        path: "users-router.js",
        routes: [{ method: "POST", path: "/" }],
      })
    );
    assert(!resultOf(fail).passed, "should fail for an undeclared route");
  } finally {
    removeBackendLab(lab);
  }
});

test("router fails for a file without express.Router()", async () => {
  const lab = createBackendLab({ files: { "server.js": BASIC_SERVER_JS } });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.router(
      engine,
      requirement({ type: "backend", subtype: "router", path: "server.js" })
    );
    assert(!resultOf(result).passed, "should fail");
    assert(resultOf(result).message.includes("express.Router()"), "should suggest express.Router()");
  } finally {
    removeBackendLab(lab);
  }
});

test("middleware passes for express.json()", async () => {
  const lab = createBackendLab({ files: { "server.js": BASIC_SERVER_JS } });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.middleware(
      engine,
      requirement({ type: "backend", subtype: "middleware", module: "express.json" })
    );
    assert(resultOf(result).passed, "should pass for express.json()");
  } finally {
    removeBackendLab(lab);
  }
});

test("middleware fails for a module that is not used", async () => {
  const lab = createBackendLab({ files: { "server.js": BASIC_SERVER_JS } });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.middleware(
      engine,
      requirement({ type: "backend", subtype: "middleware", module: "cors" })
    );
    assert(!resultOf(result).passed, "should fail for cors");
  } finally {
    removeBackendLab(lab);
  }
});

test("middleware verifies ordering with before", async () => {
  const lab = createBackendLab({ files: { "server.js": BASIC_SERVER_JS } });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const pass = await backendAssertions.middleware(
      engine,
      requirement({ type: "backend", subtype: "middleware", before: "/users" })
    );
    assert(resultOf(pass).passed, "json middleware should be before /users route");
  } finally {
    removeBackendLab(lab);
  }
});

test("middleware fails when registered after the route", async () => {
  const lab = createBackendLab({
    files: {
      "server.js": `
        const express = require("express");
        const app = express();
        app.get("/users", (req, res) => res.json([]));
        app.use(express.json());
        app.listen(process.env.PORT, () => {});
      `,
    },
  });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.middleware(
      engine,
      requirement({ type: "backend", subtype: "middleware", before: "/users" })
    );
    assert(!resultOf(result).passed, "middleware is after the route, should fail");
  } finally {
    removeBackendLab(lab);
  }
});

test("middleware matches a named custom function", async () => {
  const lab = createBackendLab({
    files: {
      "server.js": `
        const express = require("express");
        const app = express();
        function logger(req, res, next) { console.log(req.method); next(); }
        app.use(logger);
        app.get("/", (req, res) => res.json({ ok: true }));
        app.listen(process.env.PORT, () => {});
      `,
    },
  });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.middleware(
      engine,
      requirement({ type: "backend", subtype: "middleware", function: "logger" })
    );
    assert(resultOf(result).passed, "should pass for logger");
  } finally {
    removeBackendLab(lab);
  }
});

test("middleware passes for a router-mounted file", async () => {
  const lab = createBackendLab({
    files: {
      "server.js": `
        const express = require("express");
        const app = express();
        app.use(express.json());
        app.get("/", (req, res) => res.json({ ok: true }));
        app.listen(process.env.PORT, () => {});
      `,
    },
  });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.middleware(
      engine,
      requirement({ type: "backend", subtype: "middleware", module: "express.json" })
    );
    assert(resultOf(result).passed, "should pass");
  } finally {
    removeBackendLab(lab);
  }
});

runTests();
