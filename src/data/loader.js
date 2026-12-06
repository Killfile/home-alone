// ============================================================================
// loader.js — RAW DATA ACCESS (file I/O only).
//
// This module knows how to *find and read* the YAML files and turn them into
// plain JS objects. It has ZERO domain knowledge: it does not interpret
// prices, compute totals, or know what a "catalog item" is. It returns the
// raw parsed objects exactly as they appear in the files.
//
// The interpretation of those raw objects is the job of mapping.js (the seam).
// ============================================================================

import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

// Parse with the JSON schema so unquoted ISO dates (e.g. `date: 2026-01-15`)
// stay STRINGS rather than being auto-coerced into Date objects. The data
// contract (schema + README) treats `date` as an ISO 8601 string, and this
// keeps the raw layer faithful to that contract. Numbers/booleans/nulls still
// parse normally.
const YAML_OPTIONS = { schema: yaml.JSON_SCHEMA };

/**
 * Read and parse the catalog YAML into a raw object.
 * @param {string} dataDir
 * @returns {Promise<object>} the raw catalog object
 */
export async function loadCatalogRaw(dataDir) {
  const path = join(dataDir, "catalog.yaml");
  const text = await readFile(path, "utf8");
  const raw = yaml.load(text, YAML_OPTIONS);
  if (raw === null || typeof raw !== "object") {
    throw new Error(`catalog.yaml did not parse to an object: ${path}`);
  }
  return raw;
}

/**
 * Read and parse every location YAML file in `dataDir/locations/`.
 *
 * Files matching `*.example.yaml` are templates; they are included only when
 * `includeExamples` is true so the demo map isn't empty before real data
 * exists.
 *
 * @param {object} opts
 * @param {string} opts.dataDir
 * @param {boolean} [opts.includeExamples=true]
 * @returns {Promise<Array<{file: string, raw: object}>>}
 *   One entry per location file, with its raw parsed object.
 */
export async function loadLocationsRaw({ dataDir, includeExamples = true } = {}) {
  const dir = join(dataDir, "locations");

  let entries;
  try {
    entries = await readdir(dir);
  } catch (err) {
    if (err.code === "ENOENT") return []; // no locations yet — that's fine
    throw err;
  }

  const results = [];
  for (const entry of entries) {
    if (!entry.endsWith(".yaml") && !entry.endsWith(".yml")) continue;

    const isExample = entry.endsWith(".example.yaml") || entry.endsWith(".example.yml");
    if (isExample && !includeExamples) continue;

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
 * Load the full raw dataset: catalog + all location files.
 * @param {object} config — from config.js
 * @returns {Promise<{catalog: object, locations: Array<{file: string, raw: object}>}>}
 */
export async function loadRawData(config) {
  const [catalog, locations] = await Promise.all([
    loadCatalogRaw(config.dataDir),
    loadLocationsRaw({ dataDir: config.dataDir, includeExamples: config.includeExamples }),
  ]);
  return { catalog, locations };
}
