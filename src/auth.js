import crypto from "node:crypto";
import fs from "node:fs";
import { join } from "node:path";
import { ROOT } from "./config.js";

export function verifyPassword(password, storedHash) {
  try {
    const parts = storedHash.split("$");
    if (parts.length !== 4 || parts[0] !== "pbkdf2_sha256") {
      return false;
    }
    const iterations = parseInt(parts[1], 10);
    const salt = Buffer.from(parts[2], "base64");
    const expectedHash = Buffer.from(parts[3], "base64");

    const pwdHash = crypto.pbkdf2Sync(password, salt, iterations, expectedHash.length, "sha256");
    return crypto.timingSafeEqual(pwdHash, expectedHash);
  } catch (err) {
    return false;
  }
}

export function loadUsers() {
  // Production (Railway): credentials arrive as the AUTH_USERS_JSON
  // environment variable — a JSON string shaped like users.json
  // ({"username": "...", "password_hash": "..."}), provisioned by
  // Terraform as a write-only secret variable. users.json itself is
  // gitignored, so it cannot exist in a clean CI/Railway build.
  // Local development falls back to users.json next to package.json.
  // An invalid AUTH_USERS_JSON is a hard misconfiguration, not a silent
  // fallback to (possibly stale) file credentials.
  const fromEnv = process.env.AUTH_USERS_JSON;
  if (fromEnv) {
    try {
      return JSON.parse(fromEnv);
    } catch (err) {
      console.error(`[auth] AUTH_USERS_JSON is not valid JSON: ${err.message}`);
      return null;
    }
  }
  try {
    const file = fs.readFileSync(join(ROOT, "users.json"), "utf8");
    return JSON.parse(file);
  } catch (err) {
    return null;
  }
}
