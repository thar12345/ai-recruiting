import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import {
  askAssistantSql,
  parseContextRequestConcurrencyArguments,
  requestFollowUpSql,
} from "./verify-context-request-concurrency.ts";

test("context request concurrency only runs against the disposable local port with confirmation", () => {
  assert.equal(
    parseContextRequestConcurrencyArguments([
      "--database-port=54322",
      "--confirm-disposable-local",
    ]),
    true,
  );
  for (const args of [
    [],
    ["--database-port=54322"],
    ["--confirm-disposable-local"],
    ["--database-port=54323", "--confirm-disposable-local"],
    [
      "--database-port=54322",
      "--confirm-disposable-local",
      "--host=production",
    ],
    ["--database-port=54322", "--database-port=54322"],
    ["--confirm-disposable-local", "--confirm-disposable-local"],
  ])
    assert.equal(parseContextRequestConcurrencyArguments(args), false);
});

test("the follow-up races call the doors with the signatures the migration creates", async () => {
  const migrations = new URL("../../supabase/migrations/", import.meta.url);
  const sql = await readFile(
    new URL("20261130133851_context_follow_ups.sql", migrations),
    "utf8",
  );
  assert.match(
    sql,
    /create function private\.request_context_follow_up\(\s*p_build_id uuid, p_ask_codes text\[\], p_correlation_id uuid\)/u,
  );
  assert.match(
    sql,
    /create function private\.ask_client_assistant\(\s*p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid, p_role_id uuid,\s*p_question_text text, p_correlation_id uuid\)/u,
  );
  assert.equal(
    requestFollowUpSql,
    "select private.request_context_follow_up($1::uuid,$2::text[],$3::uuid)::jsonb as value",
  );
  assert.equal(
    askAssistantSql,
    "select private.ask_client_assistant($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::uuid)::jsonb as value",
  );
});
