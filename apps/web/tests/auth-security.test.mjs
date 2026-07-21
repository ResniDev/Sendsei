import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { safeNextPath } from "../lib/auth/safe-next-path.ts";
import { ALLOWED_LOGIN_EMAILS, isAllowedLoginEmail } from "../lib/auth/email-allowlist.ts";
import { validBearerToken } from "../lib/security/internal-token.ts";

test("keeps OAuth return paths on the same origin", () => {
  assert.equal(safeNextPath("/review?job_id=job_123", "/analyze"), "/review?job_id=job_123");
  assert.equal(safeNextPath("https://attacker.example/steal", "/analyze"), "/analyze");
  assert.equal(safeNextPath("//attacker.example/steal", "/analyze"), "/analyze");
  assert.equal(safeNextPath("javascript:alert(1)", "/analyze"), "/analyze");
});

test("requires an exact internal bearer token", () => {
  assert.equal(validBearerToken("Bearer review-secret", "review-secret"), true);
  assert.equal(validBearerToken("Bearer review-secreu", "review-secret"), false);
  assert.equal(validBearerToken("Basic review-secret", "review-secret"), false);
  assert.equal(validBearerToken(null, "review-secret"), false);
  assert.equal(validBearerToken("Bearer review-secret", undefined), false);
});

test("allows only the invited Google account emails", () => {
  assert.deepEqual(ALLOWED_LOGIN_EMAILS, [
    "testing@devpost.com",
    "build-week-event@openai.com",
    "andresresnikowski@gmail.com",
    "olartgabo@gmail.com",
  ]);
  assert.equal(isAllowedLoginEmail(" ANDRESRESNIKOWSKI@GMAIL.COM "), true);
  assert.equal(isAllowedLoginEmail("olartgabo@gmail.com"), true);
  assert.equal(isAllowedLoginEmail("judge@example.com"), false);
  assert.equal(isAllowedLoginEmail(undefined), false);
});

test("keeps the database signup hook aligned with the web allowlist", async () => {
  const root = fileURLToPath(new URL("../../..", import.meta.url));
  const [config, hook] = await Promise.all([
    readFile(`${root}/supabase/config.toml`, "utf8"),
    readFile(`${root}/supabase/migrations/20260721171507_add_olartgabo_to_google_allowlist.sql`, "utf8"),
  ]);

  assert.match(config, /\[auth\.hook\.before_user_created\]\s+enabled = true\s+uri = "pg-functions:\/\/postgres\/public\/hook_allowlisted_google_signup"/);
  assert.match(hook, /signup_provider = 'google'/);
  for (const email of ALLOWED_LOGIN_EMAILS) {
    assert.match(hook, new RegExp(`'${email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}'`));
  }
});
