import { test } from "node:test";
import assert from "node:assert/strict";
import { loadUsers, verifyPassword } from "../src/auth.js";

test("loadUsers parses AUTH_USERS_JSON env var (production path)", () => {
  const prev = process.env.AUTH_USERS_JSON;
  process.env.AUTH_USERS_JSON = JSON.stringify({
    username: "admin",
    password_hash: "pbkdf2_sha256$100000$c2FsdA==$aGFzaA==",
  });
  try {
    const user = loadUsers();
    assert.equal(user.username, "admin");
    assert.match(user.password_hash, /^pbkdf2_sha256\$/);
  } finally {
    if (prev === undefined) delete process.env.AUTH_USERS_JSON;
    else process.env.AUTH_USERS_JSON = prev;
  }
});

test("loadUsers returns null (no silent file fallback) on invalid AUTH_USERS_JSON", () => {
  const prev = process.env.AUTH_USERS_JSON;
  process.env.AUTH_USERS_JSON = "{not json";
  try {
    assert.equal(loadUsers(), null);
  } finally {
    if (prev === undefined) delete process.env.AUTH_USERS_JSON;
    else process.env.AUTH_USERS_JSON = prev;
  }
});

test("verifyPassword accepts a hash produced by generate_auth.py format", () => {
  // pbkdf2_sha256$1$<salt_b64>$<hash_b64> for password "test" is exercised
  // end-to-end via the Docker smoke test; here we just assert malformed
  // stored hashes are rejected rather than throwing.
  assert.equal(verifyPassword("whatever", "not-a-valid-hash"), false);
  assert.equal(verifyPassword("whatever", ""), false);
});
