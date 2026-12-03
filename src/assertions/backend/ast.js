import { parse } from "@babel/parser";
import traverse from "@babel/traverse";

/**
 * Backend source analysis helpers (v1.4.0).
 *
 * Every static backend assertion inspects student source through an
 * Abstract Syntax Tree produced by @babel/parser instead of string
 * matching, so formatting differences (whitespace, quotes, line
 * breaks) never affect the outcome. @babel/traverse walks the tree.
 *
 * Backend files are typically CommonJS, so files are parsed with
 * `sourceType: "unambiguous"` — Babel detects ESM versus CJS and
 * parses accordingly (which also permits top-level `return` in
 * CommonJS modules).
 *
 * All helpers return plain data — they never throw. Parse failures are
 * surfaced as { ast: null, error } so assertions can turn them into
 * descriptive failure messages.
 */

/** HTTP methods express exposes as route-registration members. */
const HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

/**
 * Parses a source string into an AST.
 *
 * @param {string} source - The file content.
 * @returns {{ ast: object|null, error: Error|null }}
 */
export function parseSource(source) {
  try {
    return {
      ast: parse(source, {
        sourceType: "unambiguous",
        plugins: [],
      }),
      error: null,
    };
  } catch (error) {
    return { ast: null, error };
  }
}

/**
 * Extracts the object name from a member expression's object.
 *
 * Handles identifiers (`app.use(...)`), nested members
 * (`express.json()` → "express.json") and call results
 * (`someFactory().use(...)` → null).
 *
 * @param {object} node - The MemberExpression's object node.
 * @returns {string|null}
 */
function objectNameOf(node) {
  if (node.type === "Identifier") {
    return node.name;
  }
  if (node.type === "MemberExpression") {
    const base = objectNameOf(node.object);
    if (base && node.property.type === "Identifier") {
      return `${base}.${node.property.name}`;
    }
  }
  return null;
}

/**
 * Collects every member-call in the tree that matches the given
 * property name (e.g. "use", "get", "json"). For each match it
 * records the call site, the callee object name, and the property.
 *
 * @param {object} ast - The parsed AST.
 * @param {string} propertyName - The member property (e.g. "use").
 * @returns {Array<{ objectName: string|null, propertyName: string, start: number }>}
 */
export function getMemberCalls(ast, propertyName) {
  const calls = [];
  traverse(ast, {
    CallExpression(path) {
      const { callee } = path.node;
      if (!callee || callee.type !== "MemberExpression") {
        return;
      }
      const property = callee.property;
      if (
        !property ||
        property.type !== "Identifier" ||
        property.name !== propertyName
      ) {
        return;
      }
      calls.push({
        objectName: objectNameOf(callee.object),
        propertyName,
        start: path.node.start ?? 0,
      });
    },
  });
  return calls;
}

/**
 * Collects express route registrations (`app.get("/users", ...)`,
 * `router.post(...)`, ...) with their HTTP method, literal path, the
 * callee object name, and the source position (used for ordering
 * checks such as "middleware registered before routes").
 *
 * @param {object} ast - The parsed AST.
 * @returns {Array<{ method: string, path: string|null, objectName: string|null, start: number }>}
 */
export function getRouteRegistrations(ast) {
  const routes = [];
  traverse(ast, {
    CallExpression(path) {
      const { callee } = path.node;
      if (!callee || callee.type !== "MemberExpression") {
        return;
      }
      const property = callee.property;
      if (!property || property.type !== "Identifier") {
        return;
      }
      const method = property.name.toUpperCase();
      if (!HTTP_METHODS.has(method)) {
        return;
      }
      const firstArgument = path.node.arguments[0];
      const routePath =
        firstArgument && firstArgument.type === "StringLiteral"
          ? firstArgument.value
          : null;
      routes.push({
        method,
        path: routePath,
        objectName: objectNameOf(callee.object),
        start: path.node.start ?? 0,
      });
    },
  });
  return routes;
}

/**
 * Collects `express.Router()` creations: member calls whose object is
 * `express` (or an alias bound to the express module) and whose
 * property is `Router`.
 *
 * @param {object} ast - The parsed AST.
 * @param {Set<string>} [expressAliases] - Local names bound to the
 *   express module (from imports/requires); defaults to {"express"}.
 * @returns {Array<{ start: number }>}
 */
export function getRouterCreations(ast, expressAliases = null) {
  const aliases = expressAliases || new Set(["express"]);
  const creations = [];
  traverse(ast, {
    CallExpression(path) {
      const { callee } = path.node;
      if (!callee || callee.type !== "MemberExpression") {
        return;
      }
      const property = callee.property;
      if (!property || property.type !== "Identifier" || property.name !== "Router") {
        return;
      }
      const objectName = objectNameOf(callee.object);
      if (objectName && aliases.has(objectName)) {
        creations.push({ start: path.node.start ?? 0 });
      }
    },
  });
  return creations;
}

/**
 * Collects every module binding the file imports or requires, mapped
 * from module specifier to the local binding names.
 *
 * Handles both `import express from "express"` / `import { Router }`
 * and `const express = require("express")` /
 * `const { hashSync } = require("bcryptjs")`.
 *
 * @param {object} ast - The parsed AST.
 * @returns {Map<string, string[]>} module specifier → local binding names.
 */
export function getModuleBindings(ast) {
  const bindings = new Map();
  const addBinding = (source, localName) => {
    if (!bindings.has(source)) {
      bindings.set(source, []);
    }
    bindings.get(source).push(localName);
  };

  traverse(ast, {
    ImportDeclaration(path) {
      const source = path.node.source.value;
      for (const specifier of path.node.specifiers) {
        const localName = specifier.local && specifier.local.name;
        if (localName) {
          addBinding(source, localName);
        }
      }
    },
    VariableDeclarator(path) {
      const { id, init } = path.node;
      if (!init || init.type !== "CallExpression") {
        return;
      }
      const { callee } = init;
      const source =
        callee.type === "Identifier" && callee.name === "require"
          ? init.arguments[0]
          : null;
      if (!source || source.type !== "StringLiteral") {
        return;
      }
      if (id.type === "Identifier") {
        addBinding(source.value, id.name);
      } else if (id.type === "ObjectPattern") {
        for (const prop of id.properties) {
          if (
            prop.type === "ObjectProperty" &&
            prop.value.type === "Identifier"
          ) {
            addBinding(source.value, prop.value.name);
          }
        }
      }
    },
  });

  return bindings;
}

/**
 * Returns the local binding names for a module specifier.
 *
 * The requested name is matched against the module source exactly
 * ("express" vs "express") or by its final path segment, so a
 * relative require such as "./middleware" matches a request of
 * "middleware", and "express" matches "express". Scoped packages
 * keep their scope ("@scope/name" never matches plain "name").
 *
 * @param {object} ast - The parsed AST.
 * @param {string} source - The module specifier (e.g. "express").
 * @returns {string[]}
 */
export function getBindingsForModule(ast, source) {
  const bindings = getModuleBindings(ast);
  const matches = [];
  for (const [moduleSource, names] of bindings) {
    const isExact = moduleSource === source;
    const lastSegment = moduleSource.split("/").pop();
    const isBasenameMatch =
      !moduleSource.startsWith("@") && lastSegment === source;
    if (isExact || isBasenameMatch) {
      matches.push(...names);
    }
  }
  return matches;
}

/**
 * Collects the file's exports.
 *
 * Handles both ESM (`export default`, `export const x`) and CommonJS
 * (`module.exports = { a, b }`, `module.exports.foo = ...`,
 * `exports.foo = ...`). A CommonJS module whose export is a function
 * (or any non-object value) counts as a default export, mirroring how
 * the module loader reports it at runtime.
 *
 * @param {object} ast - The parsed AST.
 * @returns {{ default: boolean, names: string[] }}
 */
export function getExports(ast) {
  const result = { default: false, names: [] };
  const addName = (name) => {
    if (name && name !== "default" && !result.names.includes(name)) {
      result.names.push(name);
    }
  };

  traverse(ast, {
    ExportDefaultDeclaration() {
      result.default = true;
    },
    ExportNamedDeclaration(path) {
      const { node } = path;
      if (node.declaration) {
        if (node.declaration.type === "VariableDeclaration") {
          for (const declarator of node.declaration.declarations) {
            if (declarator.id.type === "Identifier") {
              addName(declarator.id.name);
            }
          }
        } else if (node.declaration.id) {
          addName(node.declaration.id.name);
        }
      } else {
        for (const specifier of node.specifiers) {
          if (specifier.exported.type === "Identifier") {
            addName(specifier.exported.name);
          }
        }
      }
    },
    ExportAllDeclaration() {
      addName("*");
    },
    AssignmentExpression(path) {
      const { node } = path;
      const { left, right } = node;

      // module.exports = { a, b }  (or any direct module.exports value)
      if (
        left.type === "MemberExpression" &&
        !left.computed &&
        left.object.type === "Identifier" &&
        left.object.name === "module" &&
        left.property.type === "Identifier" &&
        left.property.name === "exports"
      ) {
        if (right.type === "ObjectExpression") {
          for (const property of right.properties) {
            if (property.type === "ObjectProperty" && property.key.type === "Identifier") {
              addName(property.key.name);
            }
          }
        } else if (
          right.type === "FunctionExpression" ||
          right.type === "ArrowFunctionExpression" ||
          right.type === "ClassExpression"
        ) {
          result.default = true;
        }
        return;
      }

      // module.exports.foo = ...  or  exports.foo = ...
      const object = left.type === "MemberExpression" ? left.object : null;
      const isModuleExports =
        object &&
        object.type === "MemberExpression" &&
        !object.computed &&
        object.object.type === "Identifier" &&
        object.object.name === "module" &&
        object.property.type === "Identifier" &&
        object.property.name === "exports";
      const isExports =
        left.type === "MemberExpression" &&
        !left.computed &&
        object &&
        object.type === "Identifier" &&
        object.name === "exports";
      if (
        (isModuleExports || isExports) &&
        !left.computed &&
        left.property.type === "Identifier"
      ) {
        addName(left.property.name);
      }
    },
  });
  return result;
}

/**
 * Password-hashing APIs accepted by the passwordHash assertion.
 * Member calls are matched on any object name so both
 * `bcrypt.hash(...)` and an aliased `bcryptjs.hash(...)` are found.
 */
const PASSWORD_HASH_PROPERTIES = new Set([
  "hash",
  "hashSync",
  "scrypt",
  "scryptSync",
  "pbkdf2",
  "pbkdf2Sync",
]);

/**
 * Detects a password-hashing call in the file: a member call whose
 * property is a known hashing API (bcrypt.hash, crypto.scrypt, ...)
 * or a bare call to a destructured hashing helper (hashSync).
 *
 * @param {object} ast - The parsed AST.
 * @returns {boolean}
 */
export function hasPasswordHashCall(ast) {
  let found = false;
  traverse(ast, {
    CallExpression(path) {
      if (found) {
        return;
      }
      const { callee } = path.node;
      if (callee.type === "MemberExpression") {
        const property = callee.property;
        if (
          property &&
          property.type === "Identifier" &&
          PASSWORD_HASH_PROPERTIES.has(property.name)
        ) {
          found = true;
        }
      } else if (callee.type === "Identifier") {
        if (PASSWORD_HASH_PROPERTIES.has(callee.name)) {
          found = true;
        }
      }
    },
  });
  return found;
}
