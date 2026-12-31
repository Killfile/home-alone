// ============================================================================
// admin.js — Backend file management & authentication API for data/locations
// ============================================================================

import { Router } from "express";
import { readdir, readFile, writeFile, unlink, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import yaml from "js-yaml";
import multer from "multer";
import { config } from "./config.js";
import { verifyPassword, loadUsers } from "./auth.js";
import { validateRaw } from "./data/validate.js";
import { reloadDataset } from "./data/dataset.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 }, // 2MB limit for YAML files
});

// Multer instance for bulk uploads: field "files", up to 500 files.
// Same 2MB per-file limit as the single upload; a file over the limit
// aborts the whole request (multer-level limit).
const uploadBulk = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
});

// Total request size cap for bulk uploads. Representative data files are
// ~6.6KB each; allow a generous total (10MB) so normal batches pass while
// preventing memory exhaustion from many large files in one request.
const MAX_BULK_TOTAL_BYTES = 10 * 1024 * 1024;

const YAML_OPTIONS = { schema: yaml.JSON_SCHEMA };

export function createAdminRouter() {
  const router = Router();

  // Simple token-based session store in memory
  const sessions = new Map(); // token -> username

  // Brute force backoff tracking: IP -> { attempts, lockedUntil }
  const loginAttempts = new Map();

  // Middleware to check authentication
  function requireAuth(req, res, next) {
    const authHeader = req.headers.authorization;
    let token = null;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      token = authHeader.substring(7);
    } else if (req.cookies && req.cookies.session_token) {
      token = req.cookies.session_token;
    }
    // Also support query param or simple header x-session-token
    if (!token && req.headers["x-session-token"]) {
      token = req.headers["x-session-token"];
    }

    if (token && sessions.has(token)) {
      req.user = sessions.get(token);
      return next();
    }
    res.status(401).json({ error: "Unauthorized" });
  }

  // POST /api/admin/login
  router.post("/login", (req, res) => {
    const ip = req.ip || req.headers["x-forwarded-for"] || "unknown";
    const now = Date.now();

    const record = loginAttempts.get(ip);
    if (record && record.lockedUntil > now) {
      const waitSec = Math.ceil((record.lockedUntil - now) / 1000);
      return res.status(429).json({ error: `Too many failed login attempts. Please try again in ${waitSec} seconds.` });
    }

    const { username, password } = req.body || {};
    const user = loadUsers();
    if (!user || user.username !== username || !verifyPassword(password || "", user.password_hash)) {
      const attempts = (record ? record.attempts : 0) + 1;
      // Exponential backoff: e.g., 2s, 4s, 8s, 16s, 32s, capped at 60s
      const delayMs = Math.min(60000, 1000 * Math.pow(2, attempts));
      loginAttempts.set(ip, { attempts, lockedUntil: now + delayMs });
      return res.status(401).json({ error: "Invalid username or password" });
    }

    // Successful login — clear failure count for IP
    loginAttempts.delete(ip);

    const token = crypto.randomUUID();
    sessions.set(token, username);
    res.json({ token, username });
  });

  // POST /api/admin/logout
  router.post("/logout", (req, res) => {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      sessions.delete(authHeader.substring(7));
    }
    res.json({ success: true });
  });

  // GET /api/admin/check
  router.get("/check", requireAuth, (req, res) => {
    res.json({ authenticated: true, username: req.user });
  });

  // --- CRUD Operations on data/locations/*.yaml ---

  const locationsDir = resolve(config.dataDir, "locations");

  // Helper to validate a parsed YAML document object
  function validateDoc(filename, rawDoc) {
    const testRaw = {
      files: [{ file: filename, raw: rawDoc }]
    };
    return validateRaw(testRaw, { schemaDir: config.schemaDir });
  }

  // Ingest one uploaded file (filename + content): parse, validate against
  // the schema, and write it into data/locations. Returns { ok: true,
  // filename } on success, or { ok: false, error, details? } on failure.
  // Shared by the single-file and bulk upload endpoints.
  async function ingestUploadedFile({ filename, content }) {
    if (!filename || (!filename.endsWith(".yaml") && !filename.endsWith(".yml"))) {
      return { ok: false, error: "Filename must end with .yaml or .yml" };
    }
    if (filename.includes("..") || filename.includes("/") || filename.includes("\\")) {
      return { ok: false, error: "Invalid filename" };
    }
    let parsed;
    try {
      parsed = yaml.load(content, YAML_OPTIONS);
    } catch (err) {
      return { ok: false, error: `YAML parse error: ${err.message}` };
    }
    if (!parsed || typeof parsed !== "object") {
      return { ok: false, error: "YAML content must be an object mapping" };
    }
    const val = validateDoc(filename, parsed);
    if (!val.ok) {
      return { ok: false, error: "Schema validation failed", details: val.errors };
    }
    const full = join(locationsDir, filename);
    await writeFile(full, content, "utf8");
    return { ok: true, filename };
  }

  // GET /api/admin/files — list all files in data/locations
  router.get("/files", requireAuth, async (req, res, next) => {
    try {
      const entries = await readdir(locationsDir).catch(() => []);
      const files = [];
      for (const entry of entries) {
        if (!entry.endsWith(".yaml") && !entry.endsWith(".yml")) continue;
        const full = join(locationsDir, entry);
        const info = await stat(full).catch(() => null);
        if (!info || !info.isFile()) continue;
        
        let parsed = null;
        let valid = false;
        let parseError = null;
        try {
          const content = await readFile(full, "utf8");
          parsed = yaml.load(content, YAML_OPTIONS);
          const valRes = validateDoc(entry, parsed);
          valid = valRes.ok;
        } catch (err) {
          parseError = err.message;
        }

        files.push({
          filename: entry,
          size: info.size,
          mtime: info.mtime,
          valid,
          parseError,
          title: parsed && typeof parsed === "object" ? (parsed.region || parsed.store || entry) : entry
        });
      }
      files.sort((a, b) => a.filename.localeCompare(b.filename));
      res.json({ files });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/admin/files/:filename — read file content (YAML or JSON)
  router.get("/files/:filename", requireAuth, async (req, res, next) => {
    try {
      const filename = req.params.filename;
      // Sanitize filename to prevent path traversal
      if (filename.includes("..") || filename.includes("/") || filename.includes("\\")) {
        return res.status(400).json({ error: "Invalid filename" });
      }
      const full = join(locationsDir, filename);
      const content = await readFile(full, "utf8");
      res.type("text/plain").send(content);
    } catch (err) {
      if (err.code === "ENOENT") {
        return res.status(404).json({ error: "File not found" });
      }
      next(err);
    }
  });

  // POST /api/admin/files — create new file via upload (or JSON body)
  router.post("/files", requireAuth, upload.single("file"), async (req, res, next) => {
    try {
      let filename, content;

      if (req.file) {
        filename = req.file.originalname;
        content = req.file.buffer.toString("utf8");
      } else if (req.body && req.body.filename && req.body.content) {
        filename = req.body.filename;
        content = req.body.content;
      } else {
        return res.status(400).json({ error: "No file uploaded or content provided" });
      }

      const result = await ingestUploadedFile({ filename, content });
      if (!result.ok) {
        const body = { error: result.error };
        if (result.details) body.details = result.details;
        return res.status(400).json(body);
      }

      // Reload dataset cache
      reloadDataset();

      res.json({ success: true, filename: result.filename });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/admin/files/bulk — create multiple new files via upload.
  // Files are processed serially (one at a time); each file is validated
  // independently, and a single failure is reported per file without
  // halting the rest of the batch.
  router.post("/files/bulk", requireAuth, uploadBulk.array("files", 500), async (req, res, next) => {
    try {
      const files = req.files || [];
      if (!files.length) {
        return res.status(400).json({ error: "No files uploaded" });
      }
      // Total request size cap: sum of file buffer sizes.
      const totalBytes = files.reduce((sum, f) => sum + (f.buffer ? f.buffer.length : 0), 0);
      if (totalBytes > MAX_BULK_TOTAL_BYTES) {
        return res.status(413).json({ error: `Total request size exceeds ${MAX_BULK_TOTAL_BYTES / (1024 * 1024)}MB` });
      }
      const results = [];
      for (const file of files) {
        // Serial: process one file at a time; record the outcome and continue.
        const result = await ingestUploadedFile({
          filename: file.originalname,
          content: file.buffer.toString("utf8"),
        });
        if (result.ok) {
          results.push({ filename: result.filename, ok: true });
        } else {
          const entry = { filename: file.originalname, ok: false, error: result.error };
          if (result.details) entry.details = result.details;
          results.push(entry);
        }
      }
      if (results.some((r) => r.ok)) {
        reloadDataset();
      }
      res.json({
        results,
        created: results.filter((r) => r.ok).length,
        failed: results.filter((r) => !r.ok).length,
      });
    } catch (err) {
      next(err);
    }
  });

  // PUT /api/admin/files/:filename — update existing file
  router.put("/files/:filename", requireAuth, async (req, res, next) => {
    try {
      const filename = req.params.filename;
      if (filename.includes("..") || filename.includes("/") || filename.includes("\\")) {
        return res.status(400).json({ error: "Invalid filename" });
      }

      const content = req.body && req.body.content;
      if (typeof content !== "string") {
        return res.status(400).json({ error: "Missing content string in request body" });
      }

      // Parse and validate
      let parsed;
      try {
        parsed = yaml.load(content, YAML_OPTIONS);
      } catch (err) {
        return res.status(400).json({ error: `YAML parse error: ${err.message}` });
      }

      if (!parsed || typeof parsed !== "object") {
        return res.status(400).json({ error: "YAML content must be an object mapping" });
      }

      const val = validateDoc(filename, parsed);
      if (!val.ok) {
        return res.status(400).json({
          error: "Schema validation failed",
          details: val.errors
        });
      }

      const full = join(locationsDir, filename);
      await writeFile(full, content, "utf8");

      // Reload dataset cache
      reloadDataset();

      res.json({ success: true, filename });
    } catch (err) {
      next(err);
    }
  });

  // DELETE /api/admin/files/:filename — delete file
  router.delete("/files/:filename", requireAuth, async (req, res, next) => {
    try {
      const filename = req.params.filename;
      if (filename.includes("..") || filename.includes("/") || filename.includes("\\")) {
        return res.status(400).json({ error: "Invalid filename" });
      }

      const full = join(locationsDir, filename);
      await unlink(full);

      // Reload dataset cache
      reloadDataset();

      res.json({ success: true, filename });
    } catch (err) {
      if (err.code === "ENOENT") {
        return res.status(404).json({ error: "File not found" });
      }
      next(err);
    }
  });

  return router;
}
