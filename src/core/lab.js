import fs from "fs";
import path from "path";
import { validateLab } from "./validate-lab.js";


/**
 * Loads a UNLEASHWITHCOMPUTING lab.
 *
 * @param {string} labDirectory
 * @returns {object}
 */
export function loadLab(labDirectory) {

  const configPath = path.resolve(
  labDirectory,
  "unleashwithcomputing.json"
);


  if (!fs.existsSync(configPath)) {
    throw new Error(
      "unleashwithcomputing.json not found."
    );
  }


  const config = JSON.parse(
    fs.readFileSync(
      configPath,
      "utf-8"
    )
  );

  validateLab(config);

  return {
    ...config,
    directory: labDirectory,
  };
}