import { createBackendEngine } from "../src/core/backend-engine.js";
import {
  createBackendLab,
  removeBackendLab,
  BASIC_SERVER_JS,
  BROKEN_SERVER_JS,
  NO_LISTEN_SERVER_JS,
} from "./helpers/backend-lab-fixtures.js";
import net from "net";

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

function makeLab(options) {
  const lab = createBackendLab(options);
  liveLabs.push(lab);
  return lab;
}

function makeEngine(labDirectory) {
  const engine = createBackendEngine({ labDirectory, entry: "server.js" });
  liveEngines.push(engine);
  return engine;
}

function assert(condition, msg) {
  if (!condition) throw new Error(msg || "Assertion failed");
}

function canConnect(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    const finish = (result) => {
      socket.removeListener("connect", onConnect);
      socket.removeListener("error", onError);
      socket.destroy();
      resolve(result);
    };
    const onConnect = () => finish(true);
    const onError = () => finish(false);
    socket.once("connect", onConnect);
    socket.once("error", onError);
  });
}

console.log("\nBackend Engine Tests (v1.4.0)\n");

test("engine reports project facts", async () => {
  const lab = createBackendLab({
    files: { "server.js": BASIC_SERVER_JS },
    packageJson: {
      dependencies: { express: "^5.1.0", cors: "^2.8.5" },
      scripts: { start: "node server.js", dev: "node --watch server.js" },
    },
  });
    const engine = makeEngine(lab);
    assert(engine.packageJsonPresent, "package.json should be present");
    assert(engine.hasDependency("express"), "should have express");
    assert(engine.hasDependency("cors"), "should have cors");
    assert(!engine.hasDependency("mongoose"), "should not have mongoose");
    assert(engine.hasScript("start"), "should have start script");
    assert(engine.hasScript("dev"), "should have dev script");
    assert(!engine.hasScript("deploy"), "should not have deploy script");
    assert(engine.entryFile === "server.js", "entry should resolve to server.js");

});

test("engine auto-detects the entry file", async () => {
  const lab = createBackendLab({
    files: { "index.js": BASIC_SERVER_JS },
    entry: "index.js",
  });
    const engine = createBackendEngine({ labDirectory: lab });
    assert(engine.entryFile === "index.js", "should detect index.js");

});

test("server starts and becomes reachable", async () => {
    const lab = makeLab({ files: { "server.js": BASIC_SERVER_JS } });
    const engine = makeEngine(lab);
    const started = await engine.ensureStarted({});
    assert(started.ok, `server should start: ${started.error}`);
    assert(engine.getServerStatus() === "running", "status should be running");
    assert(typeof engine.getTestPort() === "number", "should have a test port");
    assert(await canConnect(engine.getTestPort()), "port should accept connections");
    await engine.stop();
    assert(engine.getServerStatus() === "stopped", "status should be stopped after stop");

});

test("server is actually killed on stop", async () => {
    const lab = makeLab({ files: { "server.js": BASIC_SERVER_JS } });
    const engine = makeEngine(lab);
    const started = await engine.ensureStarted({});
    assert(started.ok, "server should start");
    const port = engine.getTestPort();
    await engine.stop();
    // The port should free up shortly after the process is killed.
    let reachable = true;
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      if (!(await canConnect(port))) {
        reachable = false;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    assert(!reachable, "port should be closed after stop");

});

test("server start failure is reported with output", async () => {
  const lab = createBackendLab({ files: { "server.js": BROKEN_SERVER_JS } });
    const engine = makeEngine(lab);
    const started = await engine.ensureStarted({});
    assert(!started.ok, "should fail to start");
    assert(started.error.includes("crashed on startup"), "should include the crash message");
    assert(engine.getServerStatus() === "stopped" || engine.getServerStatus() === "failed", "engine should not be running");

});

test("server that never listens times out", async () => {
  const lab = createBackendLab({ files: { "server.js": NO_LISTEN_SERVER_JS } });
    const engine = makeEngine(lab);
    const started = await engine.ensureStarted({ startupTimeoutMs: 1500 });
    assert(!started.ok, "should fail after timeout");
    assert(started.error.includes("did not start listening"), "should mention listening timeout");

});

test("server start is lazy and cached", async () => {
    const lab = makeLab({ files: { "server.js": BASIC_SERVER_JS } });
    const engine = makeEngine(lab);
    assert(engine.getServerStatus() === "stopped", "should not start eagerly");
    const first = await engine.ensureStarted({});
    const second = await engine.ensureStarted({});
    assert(first.ok && second.ok, "both starts should succeed");
    const port = engine.getTestPort();
    const afterSecond = engine.getTestPort();
    assert(port === afterSecond, "the same server should be reused");

});

test("startup failure is cached and not retried", async () => {
  const lab = createBackendLab({ files: { "server.js": BROKEN_SERVER_JS } });
    const engine = makeEngine(lab);
    const first = await engine.ensureStarted({});
    const second = await engine.ensureStarted({});
    assert(!first.ok && !second.ok, "both attempts should fail");
    assert(first.error === second.error, "failure should be cached");

});

test("request returns status, headers, and body", async () => {
    const lab = makeLab({ files: { "server.js": BASIC_SERVER_JS } });
    const engine = makeEngine(lab);
    const response = await engine.request({ method: "GET", path: "/" });
    assert(response.ok, `request should succeed: ${response.error}`);
    assert(response.status === 200, "status should be 200");
    assert(response.parsedJson, "body should be JSON");
    assert(response.body.message === "Hello, world!", "body should contain the message");
    assert(typeof response.headers["content-type"] === "string", "should capture content-type");
    assert(engine.getServerStatus() === "running", "server should still be running");
    await engine.stop();

});

test("request supports query parameters", async () => {
  const lab = makeLab({
    files: {
      "server.js": `
        const express = require("express");
        const app = express();
        app.get("/echo", (req, res) => res.json({ query: req.query }));
        app.listen(process.env.PORT, () => {});
      `,
    },
  });
    const engine = makeEngine(lab);
    const response = await engine.request({ method: "GET", path: "/echo", query: { role: "admin", page: "2" } });
    assert(response.ok, `request should succeed: ${response.error}`);
    assert(response.body.query.role === "admin", "role query should arrive");
    assert(response.body.query.page === "2", "page query should arrive");

});

test("request sends JSON bodies", async () => {
  const lab = makeLab({
    files: {
      "server.js": `
        const express = require("express");
        const app = express();
        app.use(express.json());
        app.post("/echo", (req, res) => res.status(201).json({ received: req.body }));
        app.listen(process.env.PORT, () => {});
      `,
    },
  });
    const engine = makeEngine(lab);
    const response = await engine.request({
      method: "POST",
      path: "/echo",
      body: { name: "Alice", tags: ["a", "b"] },
    });
    assert(response.ok, `request should succeed: ${response.error}`);
    assert(response.status === 201, "status should be 201");
    assert(response.body.received.name === "Alice", "body should round-trip");
    assert(response.body.received.tags.length === 2, "array should round-trip");

});

test("request honors PORT env and check.env", async () => {
  const lab = makeLab({
    files: {
      "server.js": `
        const express = require("express");
        const app = express();
        app.get("/env", (req, res) => res.json({ mode: process.env.NODE_ENV, custom: process.env.MY_FLAG, port: process.env.PORT }));
        app.listen(process.env.PORT, () => {});
      `,
    },
  });
    const engine = makeEngine(lab);
    const response = await engine.request({ method: "GET", path: "/env", env: { MY_FLAG: "yes" } });
    assert(response.ok, `request should succeed: ${response.error}`);
    assert(response.body.mode === "test", "NODE_ENV should be test");
    assert(response.body.custom === "yes", "check.env should be injected");
    assert(String(response.body.port) === String(engine.getTestPort()), "PORT should be the test port");

});

test("request fails cleanly when the server crashed", async () => {
  const lab = createBackendLab({ files: { "server.js": BROKEN_SERVER_JS } });
    const engine = makeEngine(lab);
    const response = await engine.request({ method: "GET", path: "/" });
    assert(!response.ok, "should fail");
    assert(response.error.includes("crashed"), "should include crash details");

});

test("getSourceAst caches parsed sources", async () => {
    const lab = makeLab({ files: { "server.js": BASIC_SERVER_JS } });
    const engine = makeEngine(lab);
    const first = engine.getSourceAst("server.js");
    const second = engine.getSourceAst("server.js");
    assert(first.ast && !first.error, "should parse");
    assert(first.ast === second.ast, "should be cached");
    const missing = engine.getSourceAst("ghost.js");
    assert(missing.error, "missing file should report an error");

});

runTests();
