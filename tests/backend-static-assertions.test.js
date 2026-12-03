import { createBackendEngine } from "../src/core/backend-engine.js";
import { backendAssertions } from "../src/assertions/backend/index.js";
import {
  createBackendLab,
  removeBackendLab,
  BASIC_SERVER_JS,
  AUTH_HELPER_WITH_BCRYPT_JS,
  AUTH_HELPER_PLAINTEXT_JS,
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
  return {
    passed: result.passed,
    message: result.message,
  };
}

console.log("\nBackend Static Assertion Tests (v1.4.0)\n");

test("backendProject passes with package.json and entry file", async () => {
  const lab = createBackendLab({ files: { "server.js": BASIC_SERVER_JS } });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.backendProject(engine, requirement({ type: "backend", subtype: "backendProject" }));
    assert(resultOf(result).passed, "should pass");
  } finally {
    removeBackendLab(lab);
  }
});

test("backendProject fails without package.json", async () => {
  const lab = createBackendLab({ files: { "server.js": BASIC_SERVER_JS }, withPackageJson: false });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.backendProject(engine, requirement({ type: "backend", subtype: "backendProject" }));
    assert(!resultOf(result).passed, "should fail");
    assert(resultOf(result).message.includes("package.json"), "should mention package.json");
  } finally {
    removeBackendLab(lab);
  }
});

test("backendProject honors an explicit entry requirement", async () => {
  const lab = createBackendLab({ files: { "server.js": BASIC_SERVER_JS } });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const missing = await backendAssertions.backendProject(
      engine,
      requirement({ type: "backend", subtype: "backendProject", entry: "app.js" })
    );
    assert(!resultOf(missing).passed, "should fail when entry missing");
    const present = await backendAssertions.backendProject(
      engine,
      requirement({ type: "backend", subtype: "backendProject", entry: "server.js" })
    );
    assert(resultOf(present).passed, "should pass when entry present");
  } finally {
    removeBackendLab(lab);
  }
});

test("dependency passes for declared dependencies", async () => {
  const lab = createBackendLab({ files: { "server.js": BASIC_SERVER_JS } });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.dependency(
      engine,
      requirement({ type: "backend", subtype: "dependency", dependencies: ["express"] })
    );
    assert(resultOf(result).passed, "should pass");
  } finally {
    removeBackendLab(lab);
  }
});

test("dependency fails for undeclared dependencies", async () => {
  const lab = createBackendLab({ files: { "server.js": BASIC_SERVER_JS } });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.dependency(
      engine,
      requirement({ type: "backend", subtype: "dependency", dependencies: ["mongoose", "cors"] })
    );
    assert(!resultOf(result).passed, "should fail");
    assert(resultOf(result).message.includes("mongoose"), "should mention missing package");
  } finally {
    removeBackendLab(lab);
  }
});

test("script passes when declared", async () => {
  const lab = createBackendLab({ files: { "server.js": BASIC_SERVER_JS } });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.script(
      engine,
      requirement({ type: "backend", subtype: "script", name: "start" })
    );
    assert(resultOf(result).passed, "should pass");
  } finally {
    removeBackendLab(lab);
  }
});

test("script fails when not declared", async () => {
  const lab = createBackendLab({ files: { "server.js": BASIC_SERVER_JS } });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.script(
      engine,
      requirement({ type: "backend", subtype: "script", name: "deploy" })
    );
    assert(!resultOf(result).passed, "should fail");
  } finally {
    removeBackendLab(lab);
  }
});

test("fileExists passes and fails", async () => {
  const lab = createBackendLab({
    files: {
      "server.js": BASIC_SERVER_JS,
      "src/routes/users.js": "module.exports = [];",
    },
  });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const pass = await backendAssertions.fileExists(
      engine,
      requirement({ type: "backend", subtype: "fileExists", path: "src/routes/users.js" })
    );
    assert(resultOf(pass).passed, "should pass for existing file");
    const fail = await backendAssertions.fileExists(
      engine,
      requirement({ type: "backend", subtype: "fileExists", path: "src/missing.js" })
    );
    assert(!resultOf(fail).passed, "should fail for missing file");
  } finally {
    removeBackendLab(lab);
  }
});

test("folderExists passes and fails", async () => {
  const lab = createBackendLab({
    files: {
      "server.js": BASIC_SERVER_JS,
      "src/controllers/users.js": "module.exports = [];",
    },
  });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const pass = await backendAssertions.folderExists(
      engine,
      requirement({ type: "backend", subtype: "folderExists", path: "src/controllers" })
    );
    assert(resultOf(pass).passed, "should pass for existing folder");
    const fail = await backendAssertions.folderExists(
      engine,
      requirement({ type: "backend", subtype: "folderExists", path: "src/missing" })
    );
    assert(!resultOf(fail).passed, "should fail for missing folder");
    const file = await backendAssertions.folderExists(
      engine,
      requirement({ type: "backend", subtype: "folderExists", path: "server.js" })
    );
    assert(!resultOf(file).passed, "should fail when a file is at the path");
  } finally {
    removeBackendLab(lab);
  }
});

test("export detects named exports in source", async () => {
  const lab = createBackendLab({
    files: {
      "server.js": BASIC_SERVER_JS,
      "src/utils.js": `
        export function greet(name) {
          return "Hello, " + name;
        }
        export const VERSION = "1.0";
      `,
    },
  });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const named = await backendAssertions.export(
      engine,
      requirement({ type: "backend", subtype: "export", path: "src/utils.js", name: "greet" })
    );
    assert(resultOf(named).passed, "named export should pass");
    const missing = await backendAssertions.export(
      engine,
      requirement({ type: "backend", subtype: "export", path: "src/utils.js", name: "nope" })
    );
    assert(!resultOf(missing).passed, "missing export should fail");
  } finally {
    removeBackendLab(lab);
  }
});

test("export detects commonjs module.exports", async () => {
  const lab = createBackendLab({
    files: {
      "server.js": BASIC_SERVER_JS,
      "src/tools.js": `
        const add = (a, b) => a + b;
        module.exports = { add };
      `,
    },
  });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.export(
      engine,
      requirement({ type: "backend", subtype: "export", path: "src/tools.js", name: "add" })
    );
    assert(resultOf(result).passed, "commonjs named export should pass");
  } finally {
    removeBackendLab(lab);
  }
});

test("module loads in a child process and reports exports", async () => {
  const lab = createBackendLab({
    files: {
      "server.js": BASIC_SERVER_JS,
      "src/tools.js": `
        const add = (a, b) => a + b;
        module.exports = { add };
      `,
    },
  });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const pass = await backendAssertions.module(
      engine,
      requirement({ type: "backend", subtype: "module", path: "src/tools.js" })
    );
    assert(resultOf(pass).passed, "module should load and export");
    const named = await backendAssertions.module(
      engine,
      requirement({ type: "backend", subtype: "module", path: "src/tools.js", name: "add" })
    );
    assert(resultOf(named).passed, "named module export should pass");
    const missing = await backendAssertions.module(
      engine,
      requirement({ type: "backend", subtype: "module", path: "src/tools.js", name: "subtract" })
    );
    assert(!resultOf(missing).passed, "missing module export should fail");
  } finally {
    removeBackendLab(lab);
  }
});

test("module fails for a file that does not exist", async () => {
  const lab = createBackendLab({ files: { "server.js": BASIC_SERVER_JS } });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.module(
      engine,
      requirement({ type: "backend", subtype: "module", path: "src/ghost.js" })
    );
    assert(!resultOf(result).passed, "should fail for missing file");
  } finally {
    removeBackendLab(lab);
  }
});

test("passwordHash passes when bcrypt hashSync is called", async () => {
  const lab = createBackendLab({
    files: {
      "server.js": BASIC_SERVER_JS,
      "src/auth.js": AUTH_HELPER_WITH_BCRYPT_JS,
    },
    packageJson: { dependencies: { express: "^5.1.0", bcryptjs: "^3.0.2" } },
  });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.passwordHash(
      engine,
      requirement({ type: "backend", subtype: "passwordHash", path: "src/auth.js" })
    );
    assert(resultOf(result).passed, "should pass");
  } finally {
    removeBackendLab(lab);
  }
});

test("passwordHash fails when password is stored in plaintext", async () => {
  const lab = createBackendLab({
    files: {
      "server.js": BASIC_SERVER_JS,
      "src/auth.js": AUTH_HELPER_PLAINTEXT_JS,
    },
  });
  try {
    const engine = createBackendEngine({ labDirectory: lab, entry: "server.js" });
    const result = await backendAssertions.passwordHash(
      engine,
      requirement({ type: "backend", subtype: "passwordHash", path: "src/auth.js" })
    );
    assert(!resultOf(result).passed, "should fail");
    assert(resultOf(result).message.includes("hash"), "should mention hashing");
  } finally {
    removeBackendLab(lab);
  }
});

runTests();
