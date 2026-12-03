import { fail, pass } from "./expect.js";
import { getExports, getBindingsForModule, hasPasswordHashCall } from "./ast.js";

/**
 * Static backend assertions (v1.4.0).
 *
 * These assertions inspect the project on disk — no server is started:
 *
 *   - backendProject — the submission looks like a Node.js backend project.
 *   - dependency     — required packages are listed in package.json.
 *   - script         - package.json declares a script (e.g. "start").
 *   - fileExists     — a file exists relative to the lab root.
 *   - folderExists   — a folder exists relative to the lab root.
 *   - export         — a source file exports something (or a named export).
 *   - module         — a source file loads at runtime and exports something.
 *   - passwordHash   — auth code hashes passwords instead of storing them
 *                      in plaintext.
 *
 * Source checks (export, passwordHash) run through the AST helpers in
 * ast.js — never string matching — so formatting differences cannot
 * change results.
 */

/**
 * Asserts the submission is a Node.js backend project.
 *
 * check fields:
 *   - entry    — optional required entry file (relative to the lab).
 */
export function backendProjectAssertion(engine, requirement) {
  const { check } = requirement;

  if (!engine.packageJsonPresent) {
    return fail(
      requirement,
      "No package.json was found. A Node.js backend project must have a package.json (created by \"npm init\")."
    );
  }

  if (check.entry) {
    if (!engine.fileExists(check.entry)) {
      return fail(
        requirement,
        `Expected the entry file "${check.entry}" to exist, but it was not found. Create it at the lab root.`
      );
    }
  } else if (!engine.entryFile) {
    return fail(
      requirement,
      "This does not look like a Node.js backend project. Create a server entry file such as server.js or index.js."
    );
  }

  return pass(requirement);
}

/**
 * Asserts required backend dependencies are present in package.json.
 *
 * check.dependencies — array of package names (e.g. ["express"]).
 */
export function dependencyAssertion(engine, requirement) {
  const { check } = requirement;

  if (!engine.packageJsonPresent) {
    return fail(
      requirement,
      "No package.json was found, so dependencies cannot be verified. Create a package.json first."
    );
  }

  const missing = check.dependencies.filter(
    (dependency) => !engine.hasDependency(dependency)
  );

  if (missing.length > 0) {
    const quoted = missing.map((dependency) => `"${dependency}"`).join(", ");
    const label = missing.length === 1 ? "dependency is" : "dependencies are";
    return fail(
      requirement,
      `The required ${label} missing from package.json: ${quoted}. Install them with "npm install ${missing[0]}" (or the full list).`
    );
  }

  return pass(requirement);
}

/**
 * Asserts package.json declares a script with the given name.
 *
 * check.name — script name, e.g. "start" or "dev".
 */
export function scriptAssertion(engine, requirement) {
  const { check } = requirement;

  if (!engine.packageJsonPresent) {
    return fail(
      requirement,
      "No package.json was found, so scripts cannot be verified. Create a package.json first."
    );
  }

  if (!engine.hasScript(check.name)) {
    const available = [...engine.getScriptNames()];
    const detail =
      available.length > 0
        ? ` The scripts in package.json are: ${available.join(", ")}.`
        : "";
    return fail(
      requirement,
      `Expected package.json to declare a "${check.name}" script.${detail}`
    );
  }

  return pass(requirement);
}

/**
 * Asserts a file exists relative to the lab root.
 *
 * check.path — file path (e.g. "src/routes/users.js").
 */
export function fileExistsAssertion(engine, requirement) {
  const { check } = requirement;

  if (!engine.fileExists(check.path)) {
    return fail(
      requirement,
      `Expected the file "${check.path}" to exist, but it was not found. Create it in the lab.`
    );
  }

  return pass(requirement);
}

/**
 * Asserts a folder exists relative to the lab root.
 *
 * check.path — folder path (e.g. "src/controllers").
 */
export function folderExistsAssertion(engine, requirement) {
  const { check } = requirement;

  if (!engine.directoryExists(check.path)) {
    const isFile = engine.fileExists(check.path);
    return fail(
      requirement,
      isFile
        ? `"${check.path}" exists but it is a file, not a folder. Create a directory at that path.`
        : `Expected the folder "${check.path}" to exist, but it was not found. Create it in the lab.`
    );
  }

  return pass(requirement);
}

/**
 * Asserts a source file exports something (or a specific export).
 *
 * check fields:
 *   - path  — the module file (relative to the lab).
 *   - name  — optional export name; "default" matches a default export.
 */
export function exportAssertion(engine, requirement) {
  const { check } = requirement;
  const { ast, error } = engine.getSourceAst(check.path);

  if (error) {
    return fail(requirement, error.message);
  }

  const exports = getExports(ast);

  if (check.name) {
    const expected = check.name === "default" ? "default" : check.name;
    const hasExpected =
      expected === "default"
        ? exports.default
        : exports.names.includes(expected);
    if (!hasExpected) {
      const available = [
        ...(exports.default ? ["default"] : []),
        ...exports.names,
      ];
      const detail =
        available.length > 0
          ? ` The exports are: ${available.join(", ")}.`
          : " The file does not export anything.";
      return fail(
        requirement,
        `Expected "${check.path}" to export "${expected}".${detail}`
      );
    }
  } else if (!exports.default && exports.names.length === 0) {
    return fail(
      requirement,
      `Expected "${check.path}" to export something. Add an export (e.g. "module.exports = ..." or "export default ...").`
    );
  }

  return pass(requirement);
}

/**
 * Asserts a source file loads at runtime and exports something (or a
 * specific export).
 *
 * The module is loaded in a child process (so CommonJS and ES modules
 * both work and dependencies resolve), never parsed as text.
 *
 * check fields:
 *   - path  — the module file (relative to the lab).
 *   - name  — optional export name; "default" matches a default export.
 */
export async function moduleAssertion(engine, requirement) {
  const { check } = requirement;

  const result = await engine.inspectModule(check.path, check.name);
  if (!result.ok) {
    const prefix =
      result.error && result.error.includes("does not export")
        ? `Module "${check.path}" ${result.error}`
        : `Module "${check.path}" did not load: ${result.error}`;
    return fail(requirement, prefix);
  }

  return pass(requirement);
}

/**
 * Asserts the authentication code hashes passwords instead of storing
 * them in plaintext.
 *
 * The check inspects the file's source through an AST for calls to a
 * password-hashing API: bcrypt/bcryptjs (hash, hashSync) or
 * node:crypto (scrypt, scryptSync, pbkdf2, pbkdf2Sync). This is a
 * static check by design — hashing behavior cannot be observed through
 * HTTP alone. The framework never prints or inspects stored hashes.
 *
 * check fields:
 *   - path  — the auth module file to inspect (e.g. "src/auth.js").
 */
export function passwordHashAssertion(engine, requirement) {
  const { check } = requirement;
  const { ast, error } = engine.getSourceAst(check.path);

  if (error) {
    return fail(requirement, error.message);
  }

  if (!hasPasswordHashCall(ast)) {
    const bindings = getBindingsForModule(ast, "bcrypt");
    const dependencyHint = engine.hasDependency("bcrypt") ||
      engine.hasDependency("bcryptjs");
    const hint = dependencyHint
      ? " You already declare bcrypt or bcryptjs in package.json — call its hash function when creating a user."
      : "";
    return fail(
      requirement,
      `No password hashing call was found in "${check.path}". ` +
        `Hash passwords with bcrypt.hash()/hashSync() (or crypto.scrypt(), crypto.pbkdf2()) before storing them.` +
        hint
    );
  }

  return pass(requirement);
}
