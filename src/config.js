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

  // Where the JSON Schema lives. The new data standard (prices.schema.json)
  // lives in data/ alongside the files it describes, so this defaults to the
  // data directory. Overridable via SCHEMA_DIR.
  schemaDir: resolve(env.SCHEMA_DIR || join(ROOT, "data")),

  // Where the static frontend lives.
  publicDir: resolve(env.PUBLIC_DIR || join(ROOT, "public")),

  // Port to listen on. Railway injects PORT; default to 3000 locally.
  port: Number(env.PORT || 3000),

  // Validate raw YAML against the JSON Schema at load time.
  validate: (env.VALIDATE || "true").toLowerCase() === "true",
};

export function assertDataExists() {
  if (!existsSync(config.dataDir)) {
    throw new Error(`data directory not found: ${config.dataDir}`);
  }
}

export { ROOT };
