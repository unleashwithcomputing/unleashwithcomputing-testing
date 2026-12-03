import { loadTests } from "../providers/local-provider.js";
import { loadRequirements } from "./load-requirements.js";
import { loadHTML } from "./load-html.js";
import { executeRequirement } from "./execute-requirements.js";
import { createResultCollection } from "./results.js";
import { loadLab } from "./lab.js";
import { createJSEngine, createJSEngineFromHTML } from "./js-execution-engine.js";
import { createReactEngine } from "./react-engine.js";
import { createBackendEngine } from "./backend-engine.js";
import {
  isJSType,
  isReactType,
  isBackendType,
} from "../constants/assertion-types.js";
import fs from "fs";
import path from "path";

export async function run(labDirectory) {
    const lab = loadLab(labDirectory);

    const testsDirectory = path.join(
        labDirectory,
        "private-tests"
    );

    const requirementsFile = loadTests(testsDirectory);

    const labDefinition = loadRequirements(requirementsFile);

    const requirements = labDefinition.requirements;

    const entryFilePath = path.join(
        labDirectory,
        lab.entry
    );

    const entryExists = fs.existsSync(entryFilePath);
    const entryExt = path.extname(lab.entry).toLowerCase();

    const hasJSRequirements = requirements.some(
      r => isJSType(r.check.type)
    );

    const hasReactRequirements = requirements.some(
      r => isReactType(r.check.type)
    );

    const hasBackendRequirements = requirements.some(
      r => isBackendType(r.check.type)
    );

    // Backend labs test a Node.js server; the entry file (and therefore
    // its content) is only needed when JavaScript/React assertions are
    // also present. A missing entry is not fatal for pure backend labs
    // (static assertions like fileExists are entry-independent), so the
    // HTML load is skipped instead of crashing the run.
    let entryContent = null;
    if (entryExists) {
      entryContent = loadHTML(entryFilePath);
    } else if (!hasBackendRequirements) {
      throw new Error(
        `Entry file not found: ${lab.entry}`
      );
    }

    let html = entryContent ?? "";
    let jsEngine = null;
    let reactEngine = null;
    let backendEngine = null;

    // Whenever at least one JavaScript assertion exists, the execution
    // engine is initialized from the lab entry. HTML entries always
    // produce an engine — jsdom loads the markup and runs any linked or
    // inline scripts exactly once — so DOM assertions work even for
    // entries that contain no JavaScript at all.
    if (hasJSRequirements) {
      if (entryExt === ".html") {
        jsEngine = createJSEngineFromHTML({
          html: entryContent,
          htmlFilePath: entryFilePath,
        });
      } else if (entryExt === ".js") {
        const code = entryContent;
        html = "<!DOCTYPE html><html><head><meta charset=\"UTF-8\"></head><body></body></html>";
        jsEngine = createJSEngine({ code, html });
      }
    }

    // React assertions bundle and render JSX modules, so they get the
    // React execution engine instead of the plain JavaScript engine.
    if (hasReactRequirements) {
      reactEngine = createReactEngine({
        labDirectory,
        entry: lab.entry,
      });
    }

    // Backend assertions inspect the Node.js project and — for
    // behavioral assertions — spawn the student server as a child
    // process and exercise it over real HTTP requests. The server is
    // started lazily on first use and always stopped in the finally
    // block below so no student process survives a test run.
    if (hasBackendRequirements) {
      backendEngine = createBackendEngine({
        labDirectory,
        entry: lab.entry,
      });
    }

    const results = createResultCollection();

    try {
      for (const requirement of requirements) {
          results.add(
              await executeRequirement(
                  requirement,
                  html,
                  entryFilePath,
                  jsEngine,
                  reactEngine,
                  backendEngine
              )
          );
      }
    } finally {
      if (backendEngine) {
        await backendEngine.stop();
      }
    }

    return results;
}
