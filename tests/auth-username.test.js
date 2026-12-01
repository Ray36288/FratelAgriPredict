import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const auth = await readFile(new URL("../auth.js", import.meta.url), "utf8");
const migration = await readFile(new URL("../supabase/migrations/20261201105042_add_username_availability_check.sql", import.meta.url), "utf8");

test("registration checks username availability before calling Supabase signup", () => {
  const start = auth.indexOf("function setupRegistration()");
  const end = auth.indexOf("function setupPasswordRecovery()", start);
  assert.ok(start >= 0 && end > start, "Registration handler is missing");
  const registration = auth.slice(start, end);
  const check = registration.indexOf('authClient.rpc("is_username_available"');
  const signup = registration.indexOf("authClient.auth.signUp(");
  assert.ok(check >= 0, "Username availability RPC is not called");
  assert.ok(signup > check, "Signup must run only after the username availability check");
  assert.ok(registration.includes("usernameAvailable !== true"), "A taken or unverifiable username must stop registration");
  assert.ok(registration.includes("That username is already in use."), "Taken usernames need a clear message");
});

test("database failures during signup explain the likely username collision", () => {
  assert.ok(auth.includes('message.includes("database error saving new user")'));
  assert.ok(auth.includes("The username may have been claimed by another signup attempt."));
});

test("username check RPC exposes only a boolean and keeps the profile table protected", () => {
  assert.ok(migration.includes("returns boolean"));
  assert.ok(migration.includes("where lower(btrim(p.username)) = lower(btrim(candidate_username))"));
  assert.ok(migration.includes("revoke all on function public.is_username_available(text) from public;"));
  assert.ok(migration.includes("grant execute on function public.is_username_available(text) to anon, authenticated;"));
  assert.ok(migration.includes("create unique index if not exists profiles_username_ci_unique"));
});
