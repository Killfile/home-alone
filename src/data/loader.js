// ============================================================================
// loader.js — RAW DATA ACCESS (file I/O only).
//
// This module knows how to *find and read* the price YAML files and turn them
// into plain JS objects. It has ZERO domain knowledge: it does not interpret
// prices, compute totals, or know what a "catalog item" is. It returns the raw
// parsed objects exactly as they appear in the files.
//
// The new data standard (data/prices.schema.json) is FILE-CENTRIC: each
// `prices-*.yaml` in data/locations/ describes either a price-check
// (stores[]), a historic price point (entries[]), or an inflation series
// (inflation_only[]). Classifying which of the three a file is — and interpreting
// its contents — is the job of mapping.js (the seam).
//
// There is no catalog.yaml: the 10-item basket is fixed by BASKET_SPEC.md /
// METHODOLOGY.md and lives statically in catalog.js.
// ============================================================================

import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

// Parse with the JSON schema so unquoted ISO dates (e.g. `date: 2026-01-15`)
// stay STRINGS rather than being auto-coerced into Date objects. The data
// contract (schema) treats `date` as an ISO 8601 string, and this keeps the raw
// layer faithful to that contract. Numbers/booleans/nulls still parse normally.
const YAML_OPTIONS = { schema: yaml.JSON_SCHEMA };

/**
 * Read and parse every `prices-*.yaml` file in `dataDir/locations/`.
 *
 * Each file is returned as `{ file, raw }` where `raw` is the parsed object.
 * The loader does NOT classify files (price-check / historic / inflation) — that
 * dispatch happens in the mapping seam. Restricting to the `prices-` prefix keeps
 * stray files out of the dataset; the old `*.example.yaml` / `catalog.yaml` are
 * gone, so this glob is the whole data contract.
 *
 * @param {object} opts
 * @param {string} opts.dataDir
 * @returns {Promise<Array<{file: string, raw: object}>>}
 */
export async function loadFiles({ dataDir } = {}) {
  const dir = join(dataDir, "locations");

  let entries;
  try {
    entries = await readdir(dir);
  } catch (err) {
    if (err.code === "ENOENT") return []; // no data yet — that's fine
    throw err;
  }

  const results = [];
  for (const entry of entries) {
    // Only the new standard's price files.
    if (!entry.startsWith("prices-")) continue;
    if (!entry.endsWith(".yaml") && !entry.endsWith(".yml")) continue;

    // Skip anything that isn't a regular file (e.g. a nested dir).
    const full = join(dir, entry);
    const info = await stat(full).catch(() => null);
    if (!info || !info.isFile()) continue;

    const text = await readFile(full, "utf8");
    let raw;
    try {
      raw = yaml.load(text, YAML_OPTIONS);
    } catch (parseErr) {
      throw new Error(`Failed to parse ${entry}: ${parseErr.message}`);
    }
    if (raw === null || typeof raw !== "object") {
      throw new Error(`${entry} did not parse to an object`);
    }
    results.push({ file: entry, raw });
  }

  // Deterministic order (by filename) so output is stable for tests/diffs.
  results.sort((a, b) => a.file.localeCompare(b.file));
  return results;
}

/**
 * Load the full raw dataset: every price file. The catalog is static
 * (catalog.js), so it is not loaded here.
 * @param {object} config — from config.js
 * @returns {Promise<{files: Array<{file: string, raw: object}>}>}
 */
export async function loadRawData(config) {
  const files = await loadFiles({ dataDir: config.dataDir });
  return { files };
}
