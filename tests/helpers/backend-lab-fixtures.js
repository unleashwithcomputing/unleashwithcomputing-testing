import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const FRAMEWORK_NODE_MODULES = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "node_modules"
);

/**
 * Picks the node_modules directory a test lab should link to. When the
 * framework runs from a Windows UNC path (WSL mount), Node module
 * resolution across the bridge is very slow, so a local mirror of the
 * installed dependencies is preferred when one is available. The
 * choice can be pinned with LTNC_NODE_MODULES.
 */
export function resolveFastNodeModules() {
  if (process.env.LTNC_NODE_MODULES) {
    return process.env.LTNC_NODE_MODULES;
  }
  const localMirror = path.join(
    os.tmpdir(),
    "opencode",
    "exprs",
    "node_modules"
  );
  if (process.platform === "win32" && fs.existsSync(localMirror)) {
    return localMirror;
  }
  return FRAMEWORK_NODE_MODULES;
}

/**
 * Links <lab>/node_modules to a real install (junction on Windows,
 * symlink elsewhere) so the student server can require express
 * without running npm install itself. Best effort: when the link
 * cannot be created, the lab still works via the engine's NODE_PATH.
 */
function linkNodeModules(labDir, nodeModules) {
  const linkPath = path.join(labDir, "node_modules");
  try {
    fs.symlinkSync(
      nodeModules,
      linkPath,
      process.platform === "win32" ? "junction" : "dir"
    );
  } catch {
    // Best effort only.
  }
}

/**
 * Creates a temporary backend lab directory on disk for end-to-end tests.
 *
 * Layout:
 *   <tmp>/unleashwithcomputing.json
 *   <tmp>/package.json
 *   <tmp>/server.js            (or any student files, relative to the lab root)
 *   <tmp>/private-tests/requirements.json
 *
 * @param {object} options
 * @param {string} [options.entry] - Entry path (defaults to "server.js").
 * @param {object} [options.files] - Student files (relative path -> content).
 * @param {object[]} options.requirements - The requirements array.
 * @param {object} [options.packageJson] - Overrides for package.json.
 * @param {boolean} [options.withPackageJson] - Write a package.json (default true).
 * @param {string} [options.nodeModules] - Directory to link as the lab's
 *   node_modules; defaults to resolveFastNodeModules().
 * @returns {string} The absolute path of the temporary lab directory.
 */
export function createBackendLab({
  entry = "server.js",
  files = {},
  requirements,
  packageJson = {},
  withPackageJson = true,
  nodeModules = resolveFastNodeModules(),
}) {
  const labDir = fs.mkdtempSync(path.join(os.tmpdir(), "ltnc-backend-lab-"));

  if (withPackageJson) {
    linkNodeModules(labDir, nodeModules);
  }

  fs.writeFileSync(
    path.join(labDir, "unleashwithcomputing.json"),
    JSON.stringify({
      id: "temp-backend-lab",
      title: "Temporary Backend Lab",
      lesson: "lesson-temp-backend",
      language: "javascript",
      entry,
      version: "1.0.0",
    })
  );

  if (withPackageJson) {
    const pkg = {
      name: "temp-backend-lab",
      version: "0.0.1",
      private: true,
      dependencies: {
        express: "^5.1.0",
      },
      scripts: {
        start: "node server.js",
      },
      ...packageJson,
    };
    fs.writeFileSync(
      path.join(labDir, "package.json"),
      JSON.stringify(pkg, null, 2)
    );
  }

  for (const [name, content] of Object.entries(files)) {
    const filePath = path.join(labDir, name);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
  }

  fs.mkdirSync(path.join(labDir, "private-tests"), { recursive: true });
  fs.writeFileSync(
    path.join(labDir, "private-tests", "requirements.json"),
    JSON.stringify({ requirements: requirements || [] })
  );

  return labDir;
}

/**
 * Removes a temporary backend lab directory created by createBackendLab().
 *
 * @param {string} labDir
 */
export function removeBackendLab(labDir) {
  fs.rmSync(labDir, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Shared student fixtures (kept inline to survive temp-lab removal).
// ---------------------------------------------------------------------------

export const BASIC_SERVER_JS = `
const express = require("express");
const app = express();
app.use(express.json());

const users = [
  { id: 1, name: "Alice" },
  { id: 2, name: "Bob" },
];

app.get("/", (req, res) => {
  res.json({ message: "Hello, world!" });
});

app.get("/users", (req, res) => {
  res.json(users);
});

app.get("/users/:id", (req, res) => {
  const user = users.find((u) => u.id === Number(req.params.id));
  if (!user) {
    return res.status(404).json({ error: "Not found" });
  }
  res.json(user);
});

app.post("/users", (req, res) => {
  const user = { id: users.length + 1, ...req.body };
  users.push(user);
  res.status(201).json(user);
});

app.listen(process.env.PORT, () => {
  console.log("Server listening");
});
`;

export const CRUD_SERVER_JS = `
const express = require("express");
const app = express();
app.use(express.json());

let nextId = 1;
const items = [];

app.get("/items", (req, res) => {
  res.json(items);
});

app.get("/items/:id", (req, res) => {
  const item = items.find((entry) => entry.id === Number(req.params.id));
  if (!item) {
    return res.status(404).json({ error: "Not found" });
  }
  res.json(item);
});

app.post("/items", (req, res) => {
  const item = { id: nextId++, name: req.body.name, price: req.body.price };
  items.push(item);
  res.status(201).json(item);
});

app.put("/items/:id", (req, res) => {
  const item = items.find((entry) => entry.id === Number(req.params.id));
  if (!item) {
    return res.status(404).json({ error: "Not found" });
  }
  Object.assign(item, req.body);
  res.json(item);
});

app.delete("/items/:id", (req, res) => {
  const index = items.findIndex((entry) => entry.id === Number(req.params.id));
  if (index === -1) {
    return res.status(404).json({ error: "Not found" });
  }
  items.splice(index, 1);
  res.status(204).end();
});

app.listen(process.env.PORT, () => {
  console.log("CRUD server listening");
});
`;

export const AUTH_SERVER_JS = `
const express = require("express");
const bcrypt = require("bcryptjs");
const app = express();
app.use(express.json());

const users = [];
const sessions = new Map();

app.post("/register", (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: "username and password are required" });
  }
  const hash = bcrypt.hashSync(password, 10);
  users.push({ username, hash });
  res.status(201).json({ message: "User created" });
});

app.post("/login", (req, res) => {
  const { username, password } = req.body;
  const user = users.find((entry) => entry.username === username);
  if (!user || !bcrypt.compareSync(password, user.hash)) {
    return res.status(401).json({ error: "Invalid credentials" });
  }
  const token = "token-" + username + "-" + Date.now();
  sessions.set(token, username);
  res.json({ token });
});

app.get("/profile", (req, res) => {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token || !sessions.has(token)) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  res.json({ username: sessions.get(token) });
});

app.listen(process.env.PORT, () => {
  console.log("Auth server listening");
});
`;

export const BROKEN_SERVER_JS = `
const express = require("express");
throw new Error("server crashed on startup");
`;

export const NO_LISTEN_SERVER_JS = `
const express = require("express");
const app = express();
app.get("/", (req, res) => {
  res.json({ ok: true });
});
// Intentionally never calls app.listen(); keep the process alive so
// the engine's startup timeout (not a clean exit) is exercised.
setInterval(() => {}, 1000);
`;

export const ROUTER_SERVER_JS = `
const express = require("express");
const usersRouter = require("./users-router");

const app = express();
app.use(express.json());
app.use("/users", usersRouter);

app.get("/", (req, res) => {
  res.json({ message: "Hello, world!" });
});

app.listen(process.env.PORT, () => {
  console.log("Router server listening");
});
`;

export const USERS_ROUTER_JS = `
const express = require("express");
const router = express.Router();

router.get("/", (req, res) => {
  res.json([]);
});

router.get("/:id", (req, res) => {
  res.json({ id: Number(req.params.id) });
});

module.exports = router;
`;

export const AUTH_WITH_HASH_SERVER_JS = `
const express = require("express");
const bcrypt = require("bcryptjs");
const { hashPassword } = require("./auth");

const app = express();
app.use(express.json());

app.post("/register", (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: "username and password are required" });
  }
  const hash = hashPassword(password);
  res.status(201).json({ username, hash });
});

app.listen(process.env.PORT, () => {
  console.log("Hash server listening");
});
`;

export const AUTH_HELPER_WITH_BCRYPT_JS = `
const bcrypt = require("bcryptjs");

function hashPassword(password) {
  return bcrypt.hashSync(password, 10);
}

module.exports = { hashPassword };
`;

export const AUTH_HELPER_PLAINTEXT_JS = `
function hashPassword(password) {
  return password;
}

module.exports = { hashPassword };
`;
