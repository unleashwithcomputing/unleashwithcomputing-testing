import {
  backendProjectAssertion,
  dependencyAssertion,
  scriptAssertion,
  fileExistsAssertion,
  folderExistsAssertion,
  exportAssertion,
  moduleAssertion,
  passwordHashAssertion,
} from "./static-assertions.js";
import {
  routeAssertion,
  routerAssertion,
  middlewareAssertion,
} from "./express-assertions.js";
import {
  serverAssertion,
  requestAssertion,
  crudAssertion,
} from "./request-assertions.js";
import { authenticationAssertion } from "./authentication-assertions.js";

/**
 * All backend assertion functions (v1.4.0), keyed by requirement check
 * subtype. Every function has the signature:
 *
 *   async (engine, requirement) => result
 *
 * and returns the result of expect() from src/assertions/expect.js.
 * Static subtypes receive the backend engine's file-inspection API;
 * behavioral subtypes spawn the student server through the engine's
 * lifecycle and exercise it over real HTTP requests.
 */
export const backendAssertions = {
  // Project / structure (static).
  backendProject: backendProjectAssertion,
  dependency: dependencyAssertion,
  script: scriptAssertion,
  fileExists: fileExistsAssertion,
  folderExists: folderExistsAssertion,
  export: exportAssertion,
  module: moduleAssertion,
  passwordHash: passwordHashAssertion,

  // Express registration (static source analysis).
  route: routeAssertion,
  router: routerAssertion,
  middleware: middlewareAssertion,

  // Behavioral HTTP.
  server: serverAssertion,
  request: requestAssertion,
  crud: crudAssertion,

  // Authentication / authorization workflows.
  authentication: authenticationAssertion,
};
