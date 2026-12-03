import fs from "fs";
import path from "path";


/**
 * Detects whether the current working directory is a UNLEASHWITHCOMPUTING lab
 * by looking for a `unleashwithcomputing.json` configuration file.
 *
 * Learners are expected to run `unleashwithcomputing-test run` from inside
 * their lab directory (the one that contains unleashwithcomputing.json).
 *
 * @returns {string} The absolute path to the detected lab directory.
 * @throws {Error} If unleashwithcomputing.json is not found in the current directory.
 */
export function detectLab() {
  const currentDirectory = process.cwd();

  // A lab directory is identified by the presence of unleashwithcomputing.json
  const configPath = path.join(
    currentDirectory,
    "unleashwithcomputing.json"
  );

  if (!fs.existsSync(configPath)) {
    throw new Error(
      "This directory is not a UNLEASHWITHCOMPUTING lab."
    );
  }

  return currentDirectory;
}