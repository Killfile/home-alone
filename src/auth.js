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
  try {
    const file = fs.readFileSync(join(ROOT, "users.json"), "utf8");
    return JSON.parse(file);
  } catch (err) {
    return null;
  }
}
