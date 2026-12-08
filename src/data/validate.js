// ============================================================================
// validate.js — schema validation for the RAW data.
//
// Validates the raw parsed objects (before mapping) against the single JSON
// Schema in data/ (prices.schema.json). This is a *structural* check: it
// catches malformed files early. Semantic checks (e.g. "is this item id in the
// catalog?") live in mapping.js, because they need the catalog, not just the
// schema.
//
// The new data standard is FILE-CENTRIC: each prices-*.yaml is validated as a
// whole against one schema. The schema's anyOf dispatches on the first present
// top-level key (stores > entries > inflation_only), mirroring validate.py's
// first-match behaviour, so a single compiled validator handles all three file
// classes.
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
 * Validate the raw dataset against the prices schema.
 *
 * @param {object} raw — { files: [{ file, raw }] } from loadRawData
 * @param {object} [opts]
 * @param {string} [opts.schemaDir] — directory holding prices.schema.json
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateRaw(raw, { schemaDir = config.schemaDir } = {}) {
  const ajv = makeAjv();
  const errors = [];

  const schema = JSON.parse(readFileSync(join(schemaDir, "prices.schema.json")));
  const validate = ajv.compile(schema);

  for (const { file, raw: doc } of raw.files) {
    if (!validate(doc)) {
      for (const e of validate.errors) {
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

  console.log(`Checked ${raw.files.length} price file(s) against prices.schema.json.`);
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
