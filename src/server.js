// ============================================================================
// server.js — application entry point.
//
// Wires together the API router and the static frontend. The server itself
// knows nothing about data shapes: it delegates to api.js, which delegates to
// the domain layer, which consumes the normalized dataset from the seam.
// ============================================================================

import express from "express";
import rateLimit from "express-rate-limit";
import { resolve } from "node:path";
import { config, assertDataExists } from "./config.js";
import { createApiRouter, HttpError } from "./api.js";
import { createAdminRouter } from "./admin.js";

export function createServer() {
  const app = express();

  app.use(express.json({ limit: "5mb" }));

  // Public API rate limit: max 60 requests per minute per IP. Admin routes
  // are skipped (they have their own auth session and login backoff).
  const apiRateLimiter = rateLimit({
    windowMs: 60_000,
    limit: 60,
    standardHeaders: "draft-7",
    legacyHeaders: false,
  });
  app.use((req, res, next) => {
    if (!req.path.startsWith("/api/admin")) {
      return apiRateLimiter(req, res, next);
    }
    next();
  });

  // Simple request log (log only API traffic; call next() exactly once).
  app.use((req, _res, next) => {
    if (req.path.startsWith("/api/")) {
      console.log(`${new Date().toISOString()}  ${req.method} ${req.path}`);
    }
    next();
  });

  // API under /api.
  app.use("/api", createApiRouter());
  app.use("/api/admin", createAdminRouter());

  // Static frontend and admin pages.
  app.use(express.static(config.publicDir));
  app.get("/admin", (req, res) => {
    res.sendFile(resolve(config.publicDir, "admin.html"));
  });

  // 404 for unknown API routes.
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "not found" });
  });

  // Error handler.
  app.use((err, _req, res, _next) => {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error("unhandled error:", err);
    res.status(500).json({ error: "internal error", detail: err.message });
  });

  return app;
}

// Boot when run directly.
const invokedDirectly = process.argv[1] && process.argv[1].endsWith("server.js");
if (invokedDirectly) {
  try {
    assertDataExists();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  const app = createServer();
  app.listen(config.port, () => {
    console.log(`\n  Home Alone — grocery cost map`);
    console.log(`  http://localhost:${config.port}`);
    console.log(`  data dir: ${config.dataDir}`);
    console.log(`  validate: ${config.validate ? "on" : "off"}\n`);
  });
}
