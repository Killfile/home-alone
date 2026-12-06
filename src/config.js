// ============================================================================
// config.js — runtime configuration and paths.
//
// This is the only place that knows *where* the data lives and *how* the app
// is wired. Nothing downstream of the mapping seam should hard-code paths or
// options.
// ============================================================================

import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { existsSync } from "node:fs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

// Environment overrides (Railway sets these; local dev uses defaults).
const env = process.env;

export const config = {
  // Where the raw YAML dataset lives.
  dataDir: resolve(env.DATA_DIR || join(ROOT, "data")),
  schemaDir: resolve(env.SCHEMA_DIR || join(ROOT, "schema")),

  // Where the static frontend lives.
  publicDir: resolve(env.PUBLIC_DIR || join(ROOT, "public")),

  // Port to listen on. Railway injects PORT; default to 3000 locally.
  port: Number(env.PORT || 3000),

  // Whether to load *.example.yaml templates as if they were real data.
  // Off by default (the spec says the app ignores examples), but on in the
  // demo so the map isn't empty before real data is gathered.
  includeExamples: (env.INCLUDE_EXAMPLES || "true").toLowerCase() === "true",

  // Validate raw YAML against the JSON Schemas at load time.
  validate: (env.VALIDATE || "true").toLowerCase() === "true",
};

export function assertDataExists() {
  if (!existsSync(config.dataDir)) {
    throw new Error(`data directory not found: ${config.dataDir}`);
  }
}

export { ROOT };
