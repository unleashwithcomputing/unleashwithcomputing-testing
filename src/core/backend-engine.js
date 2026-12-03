import fs from "fs";
import net from "net";
import os from "os";
import path from "path";
import { spawn, spawnSync } from "child_process";
import { fileURLToPath } from "url";
import { parseSource } from "../assertions/backend/ast.js";
import {
  STARTUP_TIMEOUT_MS,
  REQUEST_TIMEOUT_MS,
  MODULE_LOAD_TIMEOUT_MS,
  READY_POLL_INTERVAL_MS,
  SHUTDOWN_GRACE_MS,
  PORT_ENV_VAR,
  MAX_OUTPUT_CHUNKS,
  MAX_DIAGNOSTIC_CHARS,
} from "../constants/backend.js";

/**
 * Backend execution environment (v1.4.0).
 *
 * Backend labs differ from HTML/CSS/JS/React labs: the student
 * submission is a Node.js/Express application that must be *run*
 * before most assertions can evaluate. The engine:
 *
 *   1. Reads the lab's package.json to expose dependencies and scripts.
 *   2. Inspects the project on disk (files, folders, source ASTs).
 *   3. Spawns the student's server as a child process with a
 *      framework-chosen test port injected as process.env.PORT (plus
 *      NODE_PATH pointing at the framework's node_modules, so a lab
 *      that has not run `npm install` can still resolve express).
 *   4. Polls the test port until the server accepts connections.
 *   5. Issues real HTTP requests (global fetch) against the server
 *      and captures status, headers, and body.
 *   6. Shuts the server down cleanly (process group kill, then force
 *      kill), so no orphaned Node processes survive a test run.
 *
 * The server is started lazily on first use and shared by every
 * backend requirement in the run. The runner always calls stop() in a
 * finally block, so a broken server can never leave processes behind.
 */

const FRAMEWORK_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  ".."
);
const FRAMEWORK_NODE_MODULES = path.join(FRAMEWORK_ROOT, "node_modules");

const DEFAULT_ENTRY_CANDIDATES = [
  "server.js",
  "index.js",
  "app.js",
  "src/server.js",
  "src/index.js",
  "src/app.js",
];

const LOADER_SCRIPT = `
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

(async () => {
  const file = process.argv[2];
  const wantName = process.argv[3] || null;
  try {
    const abs = path.resolve(file);
    const pkgPath = path.join(process.cwd(), "package.json");
    let type = "commonjs";
    if (fs.existsSync(pkgPath)) {
      try { type = JSON.parse(fs.readFileSync(pkgPath, "utf-8")).type || "commonjs"; } catch {}
    }
    let mod;
    if (type === "module") {
      mod = await import(pathToFileURL(abs).href + "?ltnc=" + Date.now());
    } else {
      const resolved = require.resolve(abs);
      delete require.cache[resolved];
      mod = require(abs);
    }
    const names = Object.keys(mod);
    if (names.length === 0 && mod !== null && typeof mod === "function") {
      // module.exports = function ... — a single default-style export.
      names.push("default");
    }
    let ok = true;
    let error = null;
    if (wantName) {
      if (wantName === "default") {
        ok = names.includes("default");
      } else {
        ok = names.includes(wantName);
      }
      if (!ok) {
        error = 'does not export "' + wantName + '" (exports: ' + (names.join(", ") || "none") + ")";
      }
    } else if (names.length === 0) {
      ok = false;
      error = "does not export anything";
    }
    console.log(JSON.stringify({ ok, names, error }));
    process.exit(0);
  } catch (error) {
    console.log(JSON.stringify({ ok: false, names: [], error: error.message }));
    process.exit(0);
  }
})();
`;

/**
 * Creates a backend execution engine for a lab directory.
 *
 * @param {object} options
 * @param {string} options.labDirectory - Absolute path of the lab.
 * @param {string} [options.entry] - Entry file from unleashwithcomputing.json
 *   (relative to the lab); auto-detected when absent.
 * @returns {object} The backend execution engine.
 */
export function createBackendEngine({ labDirectory, entry }) {
  const packageJsonPath = path.join(labDirectory, "package.json");
  const packageJson = fs.existsSync(packageJsonPath)
    ? JSON.parse(fs.readFileSync(packageJsonPath, "utf-8"))
    : null;

  const dependencyNames = new Set(
    Object.keys(packageJson?.dependencies ?? {}).concat(
      Object.keys(packageJson?.devDependencies ?? {}),
      Object.keys(packageJson?.peerDependencies ?? {})
    )
  );

  const scriptNames = new Set(Object.keys(packageJson?.scripts ?? {}));

  const entryFile = resolveEntryFile(labDirectory, entry);

  const astCache = new Map();

  // -------------------------------------------------------------------------
  // Server lifecycle state.
  // -------------------------------------------------------------------------

  let child = null;
  let status = "stopped"; // "stopped" | "starting" | "running" | "failed"
  let startError = null;
  let testPort = null;
  let spawnError = null;
  let exitInfo = null;
  let outputChunks = [];
  let runningCommand = null;

  const loaderPath = path.join(
    os.tmpdir(),
    `ltnc-module-loader-${process.pid}-${Date.now()}.cjs`
  );
  fs.writeFileSync(loaderPath, LOADER_SCRIPT);

  const recordChunk = (chunk) => {
    outputChunks.push(chunk.toString());
    if (outputChunks.length > MAX_OUTPUT_CHUNKS) {
      outputChunks.shift();
    }
  };

  function getOutputTail(maxChars = MAX_DIAGNOSTIC_CHARS) {
    const text = outputChunks.join("");
    return text.length > maxChars
      ? `...${text.slice(-maxChars)}`
      : text;
  }

  function describeExit() {
    if (!exitInfo) {
      return null;
    }
    const reason =
      exitInfo.code !== null
        ? `exit code ${exitInfo.code}`
        : `signal ${exitInfo.signal}`;
    return `The server process exited (${reason}) before the request could complete.`;
  }

  function buildStartupFailure(reason) {
    const output = getOutputTail();
    const details = output ? `\nServer output:\n${output}` : "";
    return new Error(`${reason}${details}`);
  }

  /**
   * Stops the running server (if any): graceful signal to the process
   * group first, then a force kill after the grace period.
   */
  async function stopServer() {
    if (!child) {
      return;
    }
    const proc = child;
    child = null;
    if (proc.exitCode === null && proc.signalCode === null) {
      killProcess(proc, "SIGTERM", false);
      const exited = await waitForExit(proc, SHUTDOWN_GRACE_MS);
      if (!exited) {
        killProcess(proc, "SIGKILL", true);
        await waitForExit(proc, SHUTDOWN_GRACE_MS);
      }
    }
    status = "stopped";
    testPort = null;
    spawnError = null;
    exitInfo = null;
  }

  function killProcess(proc, signal, force) {
    if (!proc || proc.exitCode !== null || proc.signalCode !== null) {
      return;
    }
    try {
      if (process.platform === "win32") {
        const args = ["/pid", String(proc.pid), "/T"];
        if (force) {
          args.push("/F");
        }
        spawnSync("taskkill", args, { stdio: "ignore" });
      } else {
        try {
          process.kill(-proc.pid, signal);
        } catch {
          proc.kill(signal);
        }
      }
    } catch {
      // The process is already gone; nothing to do.
    }
  }

  function waitForExit(proc, timeoutMs) {
    if (proc.exitCode !== null || proc.signalCode !== null) {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        proc.removeListener("exit", onExit);
        resolve(false);
      }, timeoutMs);
      const onExit = () => {
        clearTimeout(timer);
        resolve(true);
      };
      proc.once("exit", onExit);
    });
  }

  function findFreePort() {
    return new Promise((resolve, reject) => {
      const server = net.createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const port = server.address().port;
        server.close(() => resolve(port));
      });
    });
  }

  function canConnect(port, host = "127.0.0.1") {
    return new Promise((resolve) => {
      const socket = net.connect({ port, host });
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

  async function startServer(check) {
    // -----------------------------------------------------------------------
    // Determine the command to run.
    // -----------------------------------------------------------------------

    let commandLine = check.command;
    if (!commandLine) {
      const candidates = check.entry
        ? [check.entry]
        : entryFile
          ? [entryFile]
          : DEFAULT_ENTRY_CANDIDATES;
      const found = candidates.find((candidate) =>
        fs.existsSync(path.resolve(labDirectory, candidate))
      );
      if (!found) {
        throw new Error(
          `No server entry file was found in the lab. Create one of: ${candidates.join(", ")} (or point "entry" at your server file).`
        );
      }
      commandLine = `node ${found}`;
    }

    const parts = commandLine.trim().split(/\s+/);
    const command = parts[0];
    const args = parts.slice(1);
    if (!command) {
      throw new Error(
        `Invalid backend "command": "${commandLine}". Use e.g. "node server.js" or "npm start".`
      );
    }

    // -----------------------------------------------------------------------
    // Port and environment. PORT is always framework-managed so labs can
    // rely on process.env.PORT; check.env adds extra variables on top.
    // -----------------------------------------------------------------------

    testPort = await findFreePort();

    const env = {
      ...process.env,
      [PORT_ENV_VAR]: String(testPort),
      NODE_ENV: "test",
    };
    if (check.env && typeof check.env === "object") {
      for (const [key, value] of Object.entries(check.env)) {
        if (key !== PORT_ENV_VAR) {
          env[key] = String(value);
        }
      }
    }
    env.NODE_PATH = [FRAMEWORK_NODE_MODULES, process.env.NODE_PATH]
      .filter(Boolean)
      .join(path.delimiter);

    // -----------------------------------------------------------------------
    // Spawn. On POSIX the child gets its own process group so the whole
    // tree can be terminated; npm on Windows needs a shell.
    // -----------------------------------------------------------------------

    const useShell =
      process.platform === "win32" &&
      (command === "npm" || command === "npm.cmd");

    outputChunks = [];
    spawnError = null;
    exitInfo = null;
    runningCommand = commandLine;

    try {
      child = spawn(command, args, {
        cwd: labDirectory,
        env,
        stdio: ["ignore", "pipe", "pipe"],
        shell: useShell,
        detached: process.platform !== "win32" && !useShell,
      });
    } catch (error) {
      throw new Error(
        `Failed to start the server process: ${error.message}`
      );
    }

    child.stdout.on("data", recordChunk);
    child.stderr.on("data", recordChunk);
    child.on("error", (error) => {
      spawnError = error;
    });
    child.on("exit", (code, signal) => {
      exitInfo = { code, signal };
    });

    // -----------------------------------------------------------------------
    // Wait for the server to accept connections.
    // -----------------------------------------------------------------------

    const startupTimeoutMs =
      typeof check.startupTimeoutMs === "number"
        ? check.startupTimeoutMs
        : STARTUP_TIMEOUT_MS;
    const deadline = Date.now() + startupTimeoutMs;

    while (Date.now() < deadline) {
      if (spawnError) {
        throw buildStartupFailure(
          `Failed to start the server process: ${spawnError.message}.`
        );
      }
      if (child.exitCode !== null || child.signalCode !== null) {
        throw buildStartupFailure(
          `The server process exited before it started listening (exit code ${child.exitCode ?? "signal " + child.signalCode}).`
        );
      }
      if (await canConnect(testPort)) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, READY_POLL_INTERVAL_MS));
    }

    if (spawnError) {
      throw buildStartupFailure(
        `Failed to start the server process: ${spawnError.message}.`
      );
    }
    throw buildStartupFailure(
      `The server did not start listening on the test port (${testPort}) within ${startupTimeoutMs}ms. ` +
        `Make sure your server calls app.listen(process.env.PORT, ...) or server.listen(process.env.PORT, ...).`
    );
  }

  async function ensureStarted(check) {
    if (status === "running") {
      return { ok: true };
    }
    if (status === "failed") {
      return { ok: false, error: startError };
    }
    if (status === "starting") {
      return {
        ok: false,
        error: "The server is still starting; this should not happen. Please report this as a framework bug.",
      };
    }
    status = "starting";
    try {
      await startServer(check);
      status = "running";
      return { ok: true };
    } catch (error) {
      status = "failed";
      startError = error.message;
      await stopServer();
      return { ok: false, error: error.message };
    }
  }

  function buildUrl(check) {
    let url = `http://127.0.0.1:${testPort}${check.path || "/"}`;
    if (check.query && Object.keys(check.query).length > 0) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(check.query)) {
        params.append(key, String(value));
      }
      url += `${url.includes("?") ? "&" : "?"}${params.toString()}`;
    }
    return url;
  }

  function buildRequestHeaders(check) {
    const headers = {};
    if (check.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (check.headers && typeof check.headers === "object") {
      Object.assign(headers, check.headers);
    }
    return headers;
  }

  /**
   * Sends one HTTP request against the running student server.
   *
   * @param {object} check - { method, path, query, headers, body, timeout }.
   * @returns {Promise<object>} Either { ok: true, status, headers, bodyText,
   *   body, parsedJson, timeMs, url } or { ok: false, error }.
   */
  async function request(check) {
    const started = await ensureStarted(check);
    if (!started.ok) {
      return { ok: false, error: started.error };
    }

    const url = buildUrl(check);
    const timeoutMs =
      typeof check.timeout === "number" ? check.timeout : REQUEST_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const beganAt = Date.now();

    try {
      const response = await fetch(url, {
        method: (check.method || "GET").toUpperCase(),
        headers: buildRequestHeaders(check),
        body:
          check.body !== undefined ? JSON.stringify(check.body) : undefined,
        signal: controller.signal,
      });
      const timeMs = Date.now() - beganAt;
      const bodyText = await response.text();

      let body = null;
      let parsedJson = false;
      if (bodyText) {
        try {
          body = JSON.parse(bodyText);
          parsedJson = true;
        } catch {
          body = null;
        }
      }

      const headers = {};
      for (const [name, value] of response.headers.entries()) {
        headers[name] = value;
      }

      return {
        ok: true,
        status: response.status,
        headers,
        bodyText,
        body,
        parsedJson,
        timeMs,
        url,
      };
    } catch (error) {
      if (controller.signal.aborted) {
        return {
          ok: false,
          error: `Request to ${url} timed out after ${timeoutMs}ms.`,
        };
      }
      const exitReason = describeExit();
      const output = getOutputTail();
      const outputDetail = output ? `\nServer output:\n${output}` : "";
      return {
        ok: false,
        error: `Could not reach the server at ${url}: ${error.message}.${
          exitReason ? ` ${exitReason}` : ""
        }${outputDetail}`,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Loads a student module in a child process and reports its exports.
   * The child inherits NODE_PATH, so modules that require express (or
   * other framework-provided packages) resolve even when the lab has
   * not run `npm install`.
   *
   * @param {string} file - Module file relative to the lab.
   * @param {string} [exportName] - Optional export to verify.
   * @returns {Promise<{ ok: boolean, names?: string[], error?: string }>}
   */
  function inspectModule(file, exportName) {
    const absolute = path.resolve(labDirectory, file);
    if (!fs.existsSync(absolute)) {
      return Promise.resolve({
        ok: false,
        error: `Module file "${file}" was not found in the lab.`,
      });
    }
    return new Promise((resolve) => {
      const proc = spawn(
        process.execPath,
        [loaderPath, absolute, exportName || ""],
        {
          cwd: labDirectory,
          env: {
            ...process.env,
            NODE_PATH: [FRAMEWORK_NODE_MODULES, process.env.NODE_PATH]
              .filter(Boolean)
              .join(path.delimiter),
          },
          stdio: ["ignore", "pipe", "pipe"],
        }
      );
      let stdout = "";
      let stderr = "";
      proc.stdout.on("data", (chunk) => {
        stdout += chunk.toString();
      });
      proc.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
      });
      const timer = setTimeout(() => {
        killProcess(proc, "SIGKILL", true);
        resolve({
          ok: false,
          error: `Module "${file}" did not finish loading within ${MODULE_LOAD_TIMEOUT_MS}ms. It may start a server or block at the top level.`,
        });
      }, MODULE_LOAD_TIMEOUT_MS);
      proc.on("error", (error) => {
        clearTimeout(timer);
        resolve({
          ok: false,
          error: `Could not load module "${file}": ${error.message}`,
        });
      });
      proc.on("exit", () => {
        clearTimeout(timer);
        try {
          const parsed = JSON.parse(stdout.trim());
          if (parsed.ok) {
            resolve({ ok: true, names: parsed.names });
          } else {
            resolve({ ok: false, error: parsed.error });
          }
        } catch {
          const detail = (stderr || stdout).trim().slice(-MAX_DIAGNOSTIC_CHARS);
          resolve({
            ok: false,
            error: `Module "${file}" did not load: ${detail || "unknown error"}`,
          });
        }
      });
    });
  }

  /**
   * Parses a source file into an AST (cached per file).
   *
   * @param {string} file - File relative to the lab.
   * @returns {{ ast: object|null, error: Error|null, source: string|null }}
   */
  function getSourceAst(file) {
    if (astCache.has(file)) {
      return astCache.get(file);
    }
    const result = (() => {
      const absolute = path.resolve(labDirectory, file);
      if (!fs.existsSync(absolute)) {
        return {
          ast: null,
          error: new Error(`File "${file}" was not found in the lab.`),
          source: null,
        };
      }
      let source;
      try {
        source = fs.readFileSync(absolute, "utf-8");
      } catch (error) {
        return { ast: null, error, source: null };
      }
      const parsed = parseSource(source);
      return { ast: parsed.ast, error: parsed.error, source };
    })();
    astCache.set(file, result);
    return result;
  }

  return {
    labDirectory,
    entryFile,
    packageJson,

    // -----------------------------------------------------------------------
    // Project inspection (used by static assertions).
    // -----------------------------------------------------------------------

    get packageJsonPresent() {
      return packageJson !== null;
    },

    resolve(relativePath) {
      return path.resolve(labDirectory, relativePath);
    },

    fileExists(relativePath) {
      return fs.existsSync(path.resolve(labDirectory, relativePath));
    },

    directoryExists(relativePath) {
      const absolutePath = path.resolve(labDirectory, relativePath);
      return (
        fs.existsSync(absolutePath) &&
        fs.statSync(absolutePath).isDirectory()
      );
    },

    readFile(relativePath) {
      return fs.readFileSync(path.resolve(labDirectory, relativePath), "utf-8");
    },

    hasDependency(name) {
      return dependencyNames.has(name);
    },

    getDependencyNames() {
      return dependencyNames;
    },

    hasScript(name) {
      return scriptNames.has(name);
    },

    getScriptNames() {
      return scriptNames;
    },

    // -----------------------------------------------------------------------
    // Server lifecycle.
    // -----------------------------------------------------------------------

    getServerStatus() {
      return status;
    },

    getTestPort() {
      return testPort;
    },

    getRunningCommand() {
      return runningCommand;
    },

    ensureStarted,
    request,
    stop: stopServer,

    // -----------------------------------------------------------------------
    // Module and source inspection.
    // -----------------------------------------------------------------------

    inspectModule,
    getSourceAst,
  };
}

/**
 * Resolves the project entry file: the lab's `entry` wins when it
 * points to an existing file, otherwise common server filenames are
 * probed in order.
 *
 * @param {string} labDirectory
 * @param {string|undefined} entry - Entry from unleashwithcomputing.json.
 * @returns {string|null} Relative entry path, or null.
 */
function resolveEntryFile(labDirectory, entry) {
  if (entry && fs.existsSync(path.resolve(labDirectory, entry))) {
    return entry;
  }
  for (const candidate of DEFAULT_ENTRY_CANDIDATES) {
    if (fs.existsSync(path.resolve(labDirectory, candidate))) {
      return candidate;
    }
  }
  return null;
}
