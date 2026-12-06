// ============================================================================
// validate.js — schema validation for the RAW data.
//
// Validates the raw parsed objects (before mapping) against the JSON Schemas in
// schema/. This is a *structural* check: it catches malformed files early.
// Semantic checks (e.g. "is this item id in the catalog?") live in mapping.js,
// because they need the catalog, not just the schema.
//
// Also runnable as a CLI: `npm run validate`.
// ============================================================================

import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadRawData } from "./loader.js";
import { config } from "../config.js";

/**
 * Build a configured Ajv instance.
 */
function makeAjv() {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  return ajv;
}

/**
 * Validate a raw catalog + raw locations against the JSON Schemas.
 *
 * @param {object} raw — { catalog, locations } from loadRawData
 * @param {object} [opts]
 * @param {string} [opts.schemaDir]
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateRaw(raw, { schemaDir = config.schemaDir } = {}) {
  const ajv = makeAjv();
  const errors = [];

  const catalogSchema = JSON.parse(readFileSync(join(schemaDir, "catalog.schema.json")));
  const locationSchema = JSON.parse(readFileSync(join(schemaDir, "location.schema.json")));

  const validateCatalog = ajv.compile(catalogSchema);
  const validateLocation = ajv.compile(locationSchema);

  if (!validateCatalog(raw.catalog)) {
    for (const e of validateCatalog.errors) {
      errors.push(`catalog.yaml: ${e.instancePath || "(root)"} ${e.message}`);
    }
  }

  for (const { file, raw: loc } of raw.locations) {
    if (!validateLocation(loc)) {
      for (const e of validateLocation.errors) {
        errors.push(`${file}: ${e.instancePath || "(root)"} ${e.message}`);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * CLI entry point: load + validate the dataset and print a report.
 */
async function main() {
  const raw = await loadRawData(config);
  const { ok, errors } = validateRaw(raw);

  console.log(`Checked ${raw.locations.length} location file(s) + catalog.`);
  if (ok) {
    console.log("All files are valid. ✓");
    process.exit(0);
  } else {
    console.error(`\n${errors.length} validation error(s):`);
    for (const e of errors) console.error("  - " + e);
    process.exit(1);
  }
}

// Run as CLI only when invoked directly.
const invokedDirectly = process.argv[1] && process.argv[1].endsWith("validate.js");
if (invokedDirectly) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
