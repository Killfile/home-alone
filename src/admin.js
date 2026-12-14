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

const YAML_OPTIONS = { schema: yaml.JSON_SCHEMA };

export function createAdminRouter() {
  const router = Router();

  // Simple token-based session store in memory
  const sessions = new Map(); // token -> username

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
    const { username, password } = req.body || {};
    const user = loadUsers();
    if (!user || user.username !== username) {
      return res.status(401).json({ error: "Invalid username or password" });
    }
    if (!verifyPassword(password || "", user.password_hash)) {
      return res.status(401).json({ error: "Invalid username or password" });
    }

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

      if (!filename.endsWith(".yaml") && !filename.endsWith(".yml")) {
        return res.status(400).json({ error: "Filename must end with .yaml or .yml" });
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
