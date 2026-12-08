// ============================================================================
// dataset.js — the data service.
//
// This is the ONLY place that wires the pipeline together:
//
//     loadRawData()  ->  validateRaw()  ->  buildDataset()
//        (loader)        (validate)         (mapping seam)
//
// Everything downstream of this (the domain layer, the API, the UI) consumes
// the normalized dataset returned by buildDataset(). None of them touch the
// raw YAML or know about the load/validate/map steps.
//
// The result is cached so repeated API calls don't re-read the disk. Call
// `reloadDataset()` to force a refresh (e.g. after new data lands).
// ============================================================================

import { loadRawData } from "./loader.js";
import { getCatalog } from "./catalog.js";
import { buildDataset, normalizeCatalog } from "./mapping.js";
import { validateRaw } from "./validate.js";
import { config } from "../config.js";

let cache = null;

/**
 * Build (and cache) the normalized dataset.
 *
 * The catalog is static (the 10-item basket is fixed by the spec, not read from
 * disk), so it is normalized once here and handed to the seam. The raw files
 * carry no catalog of their own.
 *
 * @param {object} [opts]
 * @param {boolean} [opts.validate] — override config.validate
 * @returns {Promise<object>} the normalized dataset
 */
export async function getDataset(opts = {}) {
  if (cache && !opts.force) return cache;

  const raw = await loadRawData(config);

  if (opts.validate ?? config.validate) {
    const { ok, errors } = validateRaw(raw);
    if (!ok) {
      throw new Error(
        `Data validation failed with ${errors.length} error(s):\n` +
          errors.map((e) => "  - " + e).join("\n")
      );
    }
  }

  const catalog = normalizeCatalog(getCatalog());
  cache = buildDataset(raw, catalog);
  return cache;
}

/**
 * Force a fresh read from disk on the next getDataset() call.
 */
export function reloadDataset() {
  cache = null;
}
