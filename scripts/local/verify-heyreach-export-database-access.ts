import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import {
  prepareHeyReachExportRequest,
  parseHeyReachExportReceipt,
  type HeyReachExportCommit,
} from "@provena/application";
import { createHeyReachExportRepository } from "../../packages/database/src/heyreach-export-repository.ts";
import { describeCaughtDiagnostic } from "./cleanup-diagnostics.ts";

/** Called only by the topology-checked local worker foundation. No Storage,
 * provider, credential discovery, CLI or standalone entry point exists here. */
type Fixture = {
  authId: string;
  memberId: string;
  companyId: string;
  roleId: string;
  campaignId: string;
  versionId: string;
  batchId: string;
  personIds: string[];
  candidacyIds: string[];
  membershipIds: string[];
};
function connect(url: string, name: string) {
  return new Client({
    connectionString: url,
    application_name: name,
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
  });
}
function repository(client: Client) {
  return createHeyReachExportRepository(
    async (parts, ...values) =>
      (
        await client.query(
          parts.reduce(
            (sql, part, index) => sql + (index === 0 ? "" : `$${index}`) + part,
            "",
          ),
          [...values],
        )
      ).rows,
    () => new Error("Synthetic export database request unavailable."),
  );
}
async function seed(owner: Client, fixtures: Fixture[]): Promise<Fixture> {
  const f: Fixture = {
    authId: randomUUID(),
    memberId: randomUUID(),
    companyId: randomUUID(),
    roleId: randomUUID(),
    campaignId: randomUUID(),
    versionId: randomUUID(),
    batchId: randomUUID(),
    personIds: [randomUUID(), randomUUID()],
    candidacyIds: [],
    membershipIds: [randomUUID(), randomUUID()],
  };
  fixtures.push(f);
  await owner.query("reset role");
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users(id) values($1::uuid)", [
      f.authId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query("set constraints all deferred");
    await owner.query(
      "insert into app.members(id,auth_user_id,email,display_name) values($1::uuid,$2::uuid,$3,'Synthetic export CPL')",
      [f.memberId, f.authId, `export-${f.memberId}@example.test`],
    );
    await owner.query(
      "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,'Synthetic export Company',$2,'UTC',$3::uuid)",
      [f.companyId, `export-${f.companyId}`, f.memberId],
    );
    await owner.query(
      "insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values($1::uuid,$2::uuid,'Synthetic export Role','active','UTC',$3::uuid)",
      [f.roleId, f.companyId, f.memberId],
    );
    await owner.query(
      "insert into app.campaigns(id,company_id,role_id,created_by_member_id) values($1::uuid,$2::uuid,$3::uuid,$4::uuid)",
      [f.campaignId, f.companyId, f.roleId, f.memberId],
    );
    await owner.query(
      "insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values($1::uuid,$2::uuid,$3::uuid,1,1,$4::uuid,'cpl_edited',repeat('a',64))",
      [f.versionId, f.campaignId, f.companyId, f.memberId],
    );
    await owner.query(
      "insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json) values($1::uuid,1,0,'Synthetic','<p>Synthetic.</p>','[]'),($1::uuid,2,3,null,'<p>Synthetic.</p>','[]')",
      [f.versionId],
    );
    await owner.query(
      "insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash) values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,now(),repeat('b',64))",
      [f.batchId, f.campaignId, f.versionId, f.memberId, randomUUID()],
    );
    for (let n = 0; n < f.personIds.length; n++) {
      await owner.query(
        "insert into app.people(id,full_name,first_name,last_name) values($1::uuid,'Synthetic Export Person','Synthetic','Person')",
        [f.personIds[n]],
      );
      const result = await owner.query<{ candidacy_id: string }>(
        "select candidacy_id from private.open_candidacy($1::uuid,$2::uuid,'system',null,null,null,null,'export_fixture',null,now(),null,null)",
        [f.roleId, f.personIds[n]],
      );
      const candidacyId = result.rows[0]?.candidacy_id;
      assert.ok(candidacyId);
      f.candidacyIds.push(candidacyId);
      await owner.query(
        "insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,first_seen_at,last_seen_at) values($1::uuid,'linkedin_url',$2,$3,now(),now())",
        [
          f.personIds[n],
          `https://www.linkedin.com/in/export-${f.personIds[n]}`,
          `linkedin.com/in/export-${f.personIds[n]}`,
        ],
      );
      await owner.query(
        "insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,linkedin_only_at) values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,'linkedin_only',now(),now())",
        [
          f.membershipIds[n],
          f.campaignId,
          f.versionId,
          f.batchId,
          candidacyId,
          f.roleId,
          f.personIds[n],
        ],
      );
    }
    await owner.query("commit");
    await owner.query("set role provena_migrator");
    return f;
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
}
async function cleanup(owner: Client, fixtures: readonly Fixture[]) {
  await owner.query("reset role");
  for (const f of fixtures) {
    await owner.query("begin");
    try {
      // Explicit disposable fixture owner only: every predicate is this tracked,
      // random-UUID graph. Runtime callers never receive this guard bypass.
      await owner.query("set local session_replication_role='replica'");
      await owner.query("set local role provena_migrator");
      await owner.query(
        "delete from app.export_rows where campaign_id=$1::uuid",
        [f.campaignId],
      );
      await owner.query("delete from app.exports where campaign_id=$1::uuid", [
        f.campaignId,
      ]);
      await owner.query(
        "delete from app.file_artifacts where role_id=$1::uuid and purpose='heyreach_export'",
        [f.roleId],
      );
      await owner.query(
        "delete from app.audit_events where member_id=$1::uuid",
        [f.memberId],
      );
      await owner.query(
        "delete from app.campaign_memberships where role_id=$1::uuid",
        [f.roleId],
      );
      await owner.query(
        "delete from app.campaign_publication_batches where campaign_id=$1::uuid",
        [f.campaignId],
      );
      await owner.query(
        "delete from app.candidate_state_events where role_id=$1::uuid",
        [f.roleId],
      );
      await owner.query("delete from app.candidacies where role_id=$1::uuid", [
        f.roleId,
      ]);
      await owner.query(
        "delete from app.campaign_steps where campaign_version_id=$1::uuid",
        [f.versionId],
      );
      await owner.query(
        "delete from app.campaign_versions where campaign_id=$1::uuid",
        [f.campaignId],
      );
      await owner.query("delete from app.campaigns where id=$1::uuid", [
        f.campaignId,
      ]);
      await owner.query("delete from app.strategies where role_id=$1::uuid", [
        f.roleId,
      ]);
      await owner.query("delete from app.roles where id=$1::uuid", [f.roleId]);
      await owner.query(
        "delete from app.suppression_events where suppression_id in(select id from app.company_suppressions where company_id=$1::uuid)",
        [f.companyId],
      );
      await owner.query(
        "delete from app.company_suppression_identifiers where company_id=$1::uuid",
        [f.companyId],
      );
      await owner.query(
        "delete from app.company_suppressions where company_id=$1::uuid",
        [f.companyId],
      );
      await owner.query(
        "delete from app.contact_safety_subjects where company_id=$1::uuid",
        [f.companyId],
      );
      await owner.query(
        "delete from app.person_identifiers where person_id=any($1::uuid[])",
        [f.personIds],
      );
      await owner.query("delete from app.people where id=any($1::uuid[])", [
        f.personIds,
      ]);
      await owner.query("delete from app.companies where id=$1::uuid", [
        f.companyId,
      ]);
      await owner.query("delete from app.members where id=$1::uuid", [
        f.memberId,
      ]);
      await owner.query("reset role");
      await owner.query("delete from auth.users where id=$1::uuid", [f.authId]);
      const remains = await owner.query<{ count: string }>(
        "select ( (select count(*) from app.exports where campaign_id=$1::uuid)+(select count(*) from app.file_artifacts where role_id=$2::uuid)+(select count(*) from app.roles where id=$2::uuid)+(select count(*) from app.people where id=any($3::uuid[]))+(select count(*) from app.members where id=$4::uuid)+(select count(*) from auth.users where id=$5::uuid))::text as count",
        [f.campaignId, f.roleId, f.personIds, f.memberId, f.authId],
      );
      assert.equal(remains.rows[0]?.count, "0");
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback");
      throw error;
    }
  }
}
async function backendPid(client: Client) {
  const result = await client.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  const pid = result.rows[0]?.pid;
  assert.ok(pid);
  return pid;
}
async function blocked(owner: Client, waiter: number, blocker: number) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (
      (
        await owner.query<{ blocked: boolean }>(
          "select $1::integer=any(pg_blocking_pids($2::integer)) as blocked",
          [blocker, waiter],
        )
      ).rows[0]?.blocked
    )
      return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Synthetic export missed its required lock barrier.");
}
function observed(value: unknown): { outcome: string; receipt: unknown } {
  assert.ok(
    typeof value === "object" && value !== null && !Array.isArray(value),
  );
  const row: Record<string, unknown> = Object.fromEntries(
    Object.entries(value),
  );
  assert.equal(typeof row.outcome, "string");
  assert.ok(typeof row.outcome === "string");
  return { outcome: row.outcome, receipt: row.receipt };
}
async function command(
  f: Fixture,
  key: string = randomUUID(),
  scope: { kind: "campaign" } | { kind: "member"; membershipId: string } = {
    kind: "campaign",
  },
): Promise<HeyReachExportCommit> {
  const prepared = await prepareHeyReachExportRequest({
    roleId: f.roleId,
    scope,
    idempotencyKey: key,
  });
  assert.ok(prepared.ok);
  const artifactId = randomUUID();
  return {
    ...prepared.value,
    actor: { actorMemberId: f.memberId, actorAuthUserId: f.authId },
    companyId: f.companyId,
    correlationId: randomUUID(),
    artifact: {
      artifactId,
      objectPath: `${f.companyId}/${f.roleId}/${artifactId}/heyreach-v1.csv`,
      sha256: "a".repeat(64),
      sizeBytes: 100,
    },
    members: f.membershipIds
      .map((membershipId, n) => ({
        membershipId,
        linkedinUrlSnapshot: `https://www.linkedin.com/in/export-${f.personIds[n]}`,
      }))
      .filter(
        (member) =>
          scope.kind === "campaign" ||
          scope.membershipId === member.membershipId,
      )
      .sort((a, b) => (a.membershipId < b.membershipId ? -1 : 1)),
  };
}
export async function verifyHeyReachExportDatabaseAccess(
  ownerUrl: string,
  webUrl: string,
): Promise<void> {
  const owner = connect(ownerUrl, "provena_export_verify_owner"),
    first = connect(webUrl, "provena_export_verify_first"),
    second = connect(webUrl, "provena_export_verify_second"),
    writer = connect(ownerUrl, "provena_export_verify_writer");
  const fixtures: Fixture[] = [];
  let scenario = "initialization",
    failure = false;
  try {
    const connections = await Promise.allSettled([
      owner.connect(),
      first.connect(),
      second.connect(),
      writer.connect(),
    ]);
    assert.ok(connections.every((result) => result.status === "fulfilled"));
    await writer.query("set role provena_migrator");
    const firstPid = await backendPid(first),
      secondPid = await backendPid(second),
      writerPid = await backendPid(writer);
    const a = repository(first),
      b = repository(second);
    for (const sameKey of [true, false]) {
      scenario = sameKey
        ? "same-key serialized original artifact"
        : "different-key complete overlap";
      const f = await seed(owner, fixtures);
      const initial = await command(f);
      const contender = await command(
        f,
        sameKey ? initial.request.idempotencyKey : randomUUID(),
      );
      await first.query("begin");
      const created = observed(await a.commitExport(initial));
      assert.equal(created.outcome, "created");
      const waiting = b.commitExport(contender);
      void waiting.catch(() => undefined);
      try {
        await blocked(owner, secondPid, firstPid);
        await first.query("commit");
        const result = observed(await waiting);
        assert.equal(
          result.outcome,
          sameKey ? "replayed" : "nothing_to_export",
        );
        if (sameKey) {
          assert.ok(
            created.outcome === "created" && result.outcome === "replayed",
          );
          const original = parseHeyReachExportReceipt(created.receipt, initial);
          const replay = parseHeyReachExportReceipt(result.receipt, contender);
          assert.ok(original && replay);
          assert.equal(
            replay.artifact.artifactId,
            original.artifact.artifactId,
          );
        }
        assert.equal(
          (
            await owner.query<{ count: string }>(
              "select count(*)::text from app.exports where campaign_id=$1::uuid",
              [f.campaignId],
            )
          ).rows[0]?.count,
          "1",
        );
      } finally {
        await first.query("rollback");
        await waiting.catch(() => undefined);
      }
    }
    for (const mutation of [
      "url",
      "newly_eligible",
      "suppression",
      "archive",
      "revocation",
    ] as const) {
      scenario = `post-wait ${mutation} recheck`;
      const f = await seed(owner, fixtures);
      if (mutation === "newly_eligible")
        await owner.query(
          "update app.campaign_memberships set status='pending_enrichment',linkedin_only_at=null where id=$1::uuid",
          [f.membershipIds[1]],
        );
      let submitted = await command(f);
      if (mutation === "newly_eligible")
        submitted = {
          ...submitted,
          members: submitted.members.filter(
            (member) => member.membershipId === f.membershipIds[0],
          ),
        };
      await writer.query("begin");
      if (mutation === "url" || mutation === "newly_eligible")
        await writer.query(
          "select id from app.people where id=any($1::uuid[]) order by id for no key update",
          [f.personIds],
        );
      else if (mutation === "suppression")
        await writer.query(
          "select id from app.companies where id=$1::uuid for no key update",
          [f.companyId],
        );
      else if (mutation === "archive")
        await writer.query(
          "select id from app.roles where id=$1::uuid for no key update",
          [f.roleId],
        );
      else
        await writer.query(
          "select id from app.members where id=$1::uuid for no key update",
          [f.memberId],
        );
      const waiting = b.commitExport(submitted);
      void waiting.catch(() => undefined);
      try {
        await blocked(owner, secondPid, writerPid);
        if (mutation === "url")
          await writer.query(
            "update app.person_identifiers set raw_value='https://www.linkedin.com/in/changed-synthetic',normalized_value='linkedin.com/in/changed-synthetic' where person_id=$1::uuid and kind='linkedin_url'",
            [f.personIds[0]],
          );
        if (mutation === "newly_eligible")
          await writer.query(
            "update app.campaign_memberships set status='linkedin_only',linkedin_only_at=now() where id=$1::uuid",
            [f.membershipIds[1]],
          );
        if (mutation === "suppression")
          await writer.query(
            "select outcome from private.apply_company_suppression($1::uuid,$2::uuid,$3::uuid,'Synthetic suppressed Person','manual','manual',$4::jsonb,now(),$5::uuid)",
            [
              f.memberId,
              f.authId,
              f.companyId,
              JSON.stringify([
                {
                  kind: "linkedin_url",
                  rawValue: `linkedin.com/in/export-${f.personIds[0]}`,
                  normalizedValue: `linkedin.com/in/export-${f.personIds[0]}`,
                },
              ]),
              randomUUID(),
            ],
          );
        if (mutation === "archive")
          await writer.query(
            "update app.roles set status='archived',archived_at=now() where id=$1::uuid",
            [f.roleId],
          );
        if (mutation === "revocation")
          await writer.query(
            "update app.members set status='revoked',revoked_at=now() where id=$1::uuid",
            [f.memberId],
          );
        await writer.query("commit");
        const result = observed(await waiting);
        assert.equal(
          result.outcome,
          mutation === "archive"
            ? "role_not_found"
            : mutation === "revocation"
              ? "actor_forbidden"
              : "stale_selection",
        );
        assert.equal(
          (
            await owner.query<{ count: string }>(
              "select count(*)::text from app.exports where campaign_id=$1::uuid",
              [f.campaignId],
            )
          ).rows[0]?.count,
          "0",
        );
      } finally {
        await writer.query("rollback");
        await waiting.catch(() => undefined);
      }
    }
  } catch {
    failure = true;
  } finally {
    await Promise.allSettled([
      first.query("rollback"),
      second.query("rollback"),
      writer.query("rollback"),
    ]);
    try {
      await cleanup(owner, fixtures);
    } catch (caught) {
      console.error(
        `Local HeyReach export cleanup failed after ${scenario}: ${describeCaughtDiagnostic(caught)}.`,
      );
      // Cleanup names itself only when it is the first thing to fail. Renaming
      // the scenario while one is already in flight would report the tidying-up
      // as the reason the lane failed and lose the reason it actually did.
      if (!failure) scenario = "owned fixture cleanup";
      failure = true;
    }
    await Promise.allSettled([
      owner.end(),
      first.end(),
      second.end(),
      writer.end(),
    ]);
  }
  if (failure)
    throw new Error(
      `Local HeyReach export database verification failed (${scenario}).`,
    );
}
