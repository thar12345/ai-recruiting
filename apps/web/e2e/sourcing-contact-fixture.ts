import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { Client } from "pg";
import { normalizeSuppressionLinkedInUrl } from "@provena/domain";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";

/** Prior synthetic contact is source evidence, never a Run/result/evaluation. */
export async function createPriorSourcingContact(
  roleId: string,
  linkedinUrl: string,
) {
  const owner = new Client({
    connectionString: resolveLocalDatabaseConnectionUrl(),
  });
  const normalized = normalizeSuppressionLinkedInUrl(linkedinUrl);
  assert(normalized.ok);
  const personId = randomUUID();
  const priorRoleId = randomUUID();
  const connectionId = randomUUID();
  const conversationId = randomUUID();
  let stage = "scope";
  try {
    await owner.connect();
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    const scope = await owner.query<{
      company_id: string;
      created_by_member_id: string;
    }>(
      "select company_id,created_by_member_id from app.roles where id=$1::uuid and title like 'Synthetic A5 Acceptance %'",
      [roleId],
    );
    assert.equal(scope.rows.length, 1);
    const companyId = scope.rows[0]!.company_id;
    stage = "prior-role";
    await owner.query(
      "insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values($1::uuid,$2::uuid,'Synthetic prior-contact Role','active','UTC',$3::uuid)",
      [priorRoleId, companyId, scope.rows[0]!.created_by_member_id],
    );
    stage = "connection";
    await owner.query(
      "insert into app.provider_connections(id,company_id,provider,scope_type,scope_key,display_name,status,connected_at,config_json,capabilities_json,created_by_member_id) values($1::uuid,$2::uuid,'instantly','company',$2::text,'Synthetic prior contact','connected',now(),'{}'::jsonb,'{}'::jsonb,$3::uuid)",
      [connectionId, companyId, scope.rows[0]!.created_by_member_id],
    );
    await owner.query(
      "insert into app.people(id,full_name) values($1::uuid,'Synthetic A5 Recent Contact')",
      [personId],
    );
    await owner.query(
      "insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at) values($1::uuid,'linkedin_url',$2::text,$3::text,true,now(),now())",
      [personId, linkedinUrl, normalized.value.normalizedValue],
    );
    stage = "candidacy";
    const opened = await owner.query<{ outcome: string; candidacy_id: string }>(
      "select outcome,candidacy_id from private.open_candidacy($1::uuid,$2::uuid,'system',null,null,null,null,'a514_prior_contact_source',null,now(),$3::uuid,null)",
      [priorRoleId, personId, randomUUID()],
    );
    assert.equal(opened.rows[0]?.outcome, "opened");
    const candidacyId = opened.rows[0]!.candidacy_id;
    stage = "conversation";
    await owner.query(
      "insert into app.conversations(id,company_id,role_id,candidacy_id,channel,provider_connection_id,status) values($1::uuid,$2::uuid,$3::uuid,$4::uuid,'email',$5::uuid,'open')",
      [conversationId, companyId, priorRoleId, candidacyId, connectionId],
    );
    stage = "message";
    await owner.query(
      "insert into app.messages(conversation_id,company_id,role_id,candidacy_id,person_id,channel,direction,sender_actor_kind,sender_provider_connection_id,body_text,provider_connection_id,delivery_status,sent_at,occurred_at) values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,'email','outbound','provider',$6::uuid,'Synthetic prior contact.',$6::uuid,'sent',now()-interval '2 days',now()-interval '2 days')",
      [
        conversationId,
        companyId,
        priorRoleId,
        candidacyId,
        personId,
        connectionId,
      ],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    const sqlCode =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof error.code === "string" &&
      /^[0-9A-Z]{5}$/u.test(error.code)
        ? error.code
        : "assertion";
    const constraint =
      typeof error === "object" &&
      error !== null &&
      "constraint" in error &&
      typeof error.constraint === "string" &&
      /^[a-z0-9_]+$/u.test(error.constraint)
        ? error.constraint
        : "unknown";
    throw new Error(
      `Synthetic prior contact fixture failed (${stage}, ${sqlCode}, ${constraint}).`,
    );
  } finally {
    await owner.end();
  }
}
