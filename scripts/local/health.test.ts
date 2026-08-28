import assert from "node:assert/strict";
import test from "node:test";

import {
  LocalFoundationHealthError,
  localRuntimeProvisioningSql,
  parseLocalSupabasePublicStatus,
} from "./health.js";

test("extracts only the public local Supabase environment", () => {
  const parsed = parseLocalSupabasePublicStatus(
    JSON.stringify({
      API_URL: "http://127.0.0.1:54321",
      PUBLISHABLE_KEY: "sb_publishable_0123456789abcdefghijklmnop",
      JWT_SECRET: "must-not-cross-the-boundary",
      SERVICE_ROLE_KEY: "must-not-cross-the-boundary",
    }),
  );

  assert.deepEqual(parsed, {
    publishableKey: "sb_publishable_0123456789abcdefghijklmnop",
    url: "http://127.0.0.1:54321",
  });
  assert.equal(JSON.stringify(parsed).includes("must-not-cross"), false);
});

test("rejects missing or malformed public status fields", () => {
  for (const output of ["not-json", "[]", "{}", '{"API_URL":1}']) {
    assert.throws(
      () => parseLocalSupabasePublicStatus(output),
      LocalFoundationHealthError,
    );
  }
});

test("provisions only the two local runtime logins and their workload defaults", () => {
  assert.match(
    localRuntimeProvisioningSql,
    /grant provena_web to provena_web_login[\s\S]*inherit true, set false/u,
  );
  assert.match(
    localRuntimeProvisioningSql,
    /grant provena_worker to provena_worker_login[\s\S]*inherit true, set false/u,
  );
  assert.match(
    localRuntimeProvisioningSql,
    /provena_web_login set lock_timeout = '2s'/u,
  );
  assert.doesNotMatch(
    localRuntimeProvisioningSql,
    /provena_worker_login set lock_timeout/u,
  );
  assert.match(localRuntimeProvisioningSql, /membership\.admin_option/u);
});
