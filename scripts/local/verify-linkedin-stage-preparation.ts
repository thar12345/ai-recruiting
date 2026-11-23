import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import {
  Client,
  DatabaseError,
  type QueryResult,
  type QueryResultRow,
} from "pg";
import { createDatabase, providerIdempotencyFor } from "@provena/database";
import {
  prepareLinkedInStage,
  executeProviderEffect,
  type ProviderEffectAttempt,
} from "@provena/application";
import { FakeHeyReachCampaigns } from "@provena/testkit";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.js";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { requireEmptyLocalMembers } from "../members/local-members.js";
import { revokeLinkedInLaneMembers } from "./linkedin-lane-members.js";
import { localWorkerDatabaseUrl, localWebDatabaseUrl } from "./environment.js";

/** Uses committed synthetic fixtures and real runtime roles with a fake provider.
 * Its fixed fixture ids need a fresh reset, so it runs first after one. It
 * revokes its synthetic Member so later lanes can share that reset; their
 * append-only history stays. No network adapter is imported. */
export async function verifyLinkedInStagePreparation(
  options: Readonly<{ disposableLocal: true }>,
): Promise<void> {
  assert.equal(
    options.disposableLocal,
    true,
    "Disposable local state required.",
  );
  await requireEmptyLocalMembers();
  const prepared = prepareLocalSupabaseSession();
  assert.ok("session" in prepared, "local session");
  const session = prepared.session;
  const owner = new Client({
    connectionString: resolveLocalDatabaseConnectionUrl(),
    application_name: "linkedin_stage_synthetic_runtime",
    connectionTimeoutMillis: 10000,
    query_timeout: 30000,
  });
  let worker: ReturnType<typeof createDatabase> | undefined;
  let web: ReturnType<typeof createDatabase> | undefined;
  let step = "topology";
  let failed = false;
  try {
    const topology = await verifyLocalSupabaseTopology(session.runtime);
    assert.ok("state" in topology && topology.state === "ready");
    await owner.connect();
    const workerDatabase = createDatabase(localWorkerDatabaseUrl, {
      runtime: "worker",
    });
    const webDatabase = createDatabase(localWebDatabaseUrl, { runtime: "web" });
    worker = workerDatabase;
    web = webDatabase;
    const idempotency = providerIdempotencyFor(workerDatabase);
    async function migrator<
      Row extends QueryResultRow = Record<string, unknown>,
    >(
      query: string,
      values: readonly unknown[] = [],
    ): Promise<QueryResult<Row>> {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        const result = await owner.query<Row>(query, [...values]);
        await owner.query("commit");
        return result;
      } catch (error) {
        await owner.query("rollback");
        throw error;
      }
    }
    async function seed() {
      // Reuse the checked fixture's real authoring/review path, stopping before its
      // direct stage-door tests. IDs/text are synthetic and namespace-separated.
      let sql = await readFile(
        new URL(
          "../../supabase/tests/317_linkedin_inactive_stage_preparation.test.sql",
          import.meta.url,
        ),
        "utf8",
      );
      const seedBoundary = sql.indexOf(
        "select is((select result->>'outcome' from results where name='created')",
      );
      assert.ok(
        seedBoundary > 0,
        "Checked synthetic fixture boundary missing.",
      );
      sql = sql.slice(0, seedBoundary);
      assert.ok(sql.includes("insert into results values('created'"));
      sql = sql
        .split("\n")
        .flatMap((line) => {
          if (
            line.startsWith(
              "select is(private.attach_client_linkedin_sender",
            ) ||
            line.startsWith("select is(private.review_linkedin_sequence")
          )
            return [
              line.replace("select is(", "select ").split("->>'outcome'")[0] +
                ";",
            ];
          if (/^select (no_plan|ok|is)\(/.test(line)) return [];
          return [line];
        })
        .join("\n");
      sql = sql.replace(/317/g, "617");
      sql = sql.replace(
        "https://www.linkedin.com/in/bridge/",
        "https://www.linkedin.com/in/synthetic-stage-runtime/",
      );
      sql = sql.replace("'601'", "'617601'");
      await owner.query(sql);
      const result = await owner.query<{ result: unknown }>(
        "select result from results where name='created'",
      );
      const created = result.rows[0]?.result;
      assert.ok(
        typeof created === "object" &&
          created !== null &&
          "outcome" in created &&
          created.outcome === "accepted" &&
          "stageId" in created &&
          typeof created.stageId === "string" &&
          /^[0-9a-f-]{36}$/iu.test(created.stageId),
      );
      const stageId = created.stageId;
      await owner.query("commit");
      return stageId;
    }
    function fake() {
      const provider = new FakeHeyReachCampaigns();
      provider.mutationResult = { outcome: "accepted", externalId: "90901" };
      provider.inspectionResult = {
        outcome: "matched",
        campaignId: "90901",
        scheduleVerification: "unavailable",
      };
      return provider;
    }
    const invoke = (stageId: string, provider: FakeHeyReachCampaigns) =>
      prepareLinkedInStage(
        {
          repository: workerDatabase,
          idempotency,
          provider,
          workspaceId: "123",
        },
        { stageId, correlationId: randomUUID() },
      );
    const state = async (stageId: string) =>
      (
        await migrator<{ status: string; last_reason_code: string }>(
          "select status,last_reason_code from app.linkedin_campaign_stages where id=$1::uuid",
          [stageId],
        )
      ).rows[0];
    async function expireSynthetic(stageId: string) {
      const updated = await migrator(
        `update app.idempotency_records record set started_at=record.started_at-interval '1 hour'
      from app.linkedin_campaign_stage_effects effect where effect.stage_id=$1::uuid and effect.operation='list_create'
      and record.scope='provider_effect:heyreach' and record.idempotency_key='v1|linkedin_stage_list_create|'||effect.id::text
      and record.status='processing' and record.response_json->>'state'='ambiguous' returning record.id`,
        [stageId],
      );
      assert.equal(
        updated.rowCount,
        1,
        "only synthetic ambiguous effect lease expired",
      );
      const stage = await migrator(
        `update app.linkedin_campaign_stages set next_attempt_at=transaction_timestamp()-interval '1 second'
      where id=$1::uuid and status='unknown' and claim_token is null and lease_expires_at is null returning id`,
        [stageId],
      );
      assert.equal(stage.rowCount, 1, "only settled synthetic stage made due");
    }

    step = "calendar-unobservable";
    const calendarStage = await seed();
    const calendarProvider = fake();
    assert.equal(
      (await invoke(calendarStage, calendarProvider)).outcome,
      "blocked",
    );
    assert.deepEqual(await state(calendarStage), {
      status: "blocked_schedule_verification",
      last_reason_code: "provider_schedule_unobservable",
    });
    const calls = calendarProvider.requests.length;
    assert.equal(
      (await invoke(calendarStage, calendarProvider)).outcome,
      "unavailable",
    );
    assert.equal(
      calendarProvider.requests.length,
      calls,
      "terminal retry made no calls",
    );
    assert.equal(
      calendarProvider.requests.filter((r) => r.operation === "createEmptyList")
        .length,
      1,
    );
    assert.equal(
      calendarProvider.requests.filter((r) => r.operation === "createDraft")
        .length,
      1,
    );
    const effects = await migrator(
      `select count(*)::integer as count from app.idempotency_records record join app.linkedin_campaign_stage_effects effect
    on record.idempotency_key='v1|linkedin_stage_'||effect.operation||'|'||effect.id::text
    where effect.stage_id=$1::uuid and record.scope='provider_effect:heyreach' and record.status='completed'`,
      [calendarStage],
    );
    assert.equal(
      effects.rows[0]?.count,
      5,
      "all five generic SQL completions persisted",
    );

    step = "lost-list-create";
    const cohort = (
      await migrator<{
        company_id: string;
        role_id: string;
        version_id: string;
        sender_context_id: string;
      }>(
        "select company_id,role_id,version_id,sender_context_id from app.linkedin_campaign_stages where id=$1::uuid",
        [calendarStage],
      )
    ).rows[0];
    assert.ok(cohort);
    const secondRequest = await webDatabase.requestLinkedInStagePreparation(
      {
        actorMemberId: "00000000-0000-4000-8000-000000061711",
        actorAuthUserId: "00000000-0000-4000-8000-000000061701",
      },
      {
        companyId: cohort.company_id,
        roleId: cohort.role_id,
        versionId: cohort.version_id,
        senderContextId: cohort.sender_context_id,
        enrollmentId: null,
        stage: "message",
        expectedLockVersion: 3n,
        idempotencyKey: randomUUID(),
        correlationId: randomUUID(),
      },
    );
    assert.equal(secondRequest.outcome, "accepted");
    const lostStage = secondRequest.stageId;
    const lostProvider = fake();
    lostProvider.mutationResult = {
      outcome: "ambiguous",
      reasonCode: "synthetic_lost_response",
    };
    assert.equal((await invoke(lostStage, lostProvider)).outcome, "unknown");
    for (let round = 0; round < 2; round++) {
      await expireSynthetic(lostStage);
      const recovery = await workerDatabase.recoverLinkedInStagePreparations({
        limit: 2,
      });
      assert.ok(
        recovery.some((r) => r.stageId === lostStage),
        "synthetic unknown discoverable",
      );
      assert.equal((await invoke(lostStage, lostProvider)).outcome, "unknown");
    }
    assert.equal(
      lostProvider.requests.filter((r) => r.operation === "createEmptyList")
        .length,
      1,
      "unknown list create never replayed",
    );
    assert.equal(
      lostProvider.requests.filter((r) => r.operation === "createDraft").length,
      0,
    );
    assert.equal((await state(lostStage))?.status, "unknown");

    step = "generic-failure-release";
    for (const retryable of [false, true]) {
      const subjectId = randomUUID();
      const attempt: ProviderEffectAttempt = {
        fingerprint: {
          provider: "heyreach",
          effectName: "linkedin_stage_settings",
          subjectId,
        },
        resourceType: "linkedin_campaign_stage",
        perform: async () => ({
          outcome: "rejected",
          errorCode: "synthetic_rejection",
          kind: retryable ? "transient" : "permanent",
          retryable,
        }),
        reconcile: async () => ({
          state: "indeterminate",
          reasonCode: "synthetic_unreachable",
        }),
      };
      const outcome = await executeProviderEffect({ idempotency }, attempt, {
        leaseSeconds: 300,
        now: new Date(),
      });
      assert.equal(outcome.outcome, "failed");
      const rows = await migrator(
        "select status from app.idempotency_records where scope='provider_effect:heyreach' and idempotency_key=$1",
        [`v1|linkedin_stage_settings|${subjectId}`],
      );
      assert.equal(rows.rowCount, retryable ? 0 : 1);
      if (!retryable) assert.equal(rows.rows[0]?.status, "failed");
    }
    console.log(
      "LinkedIn stage verification passed: calendar_blocked, five_effects_durable, duplicate_safe, lost_create_held, recovery_safe, failure_and_release.",
    );
    step = "revoke_member";
    await revokeLinkedInLaneMembers(
      resolveLocalDatabaseConnectionUrl(),
      "linkedin617@example.test",
    );
  } catch (error) {
    failed = true;
    const code =
      error instanceof DatabaseError && /^[A-Z0-9]{5}$/u.test(error.code ?? "")
        ? error.code
        : "assertion_or_runtime";
    const constraint =
      error instanceof DatabaseError &&
      typeof error.constraint === "string" &&
      /^[a-z0-9_]+$/.test(error.constraint)
        ? error.constraint
        : "none";
    console.error(
      `LinkedIn stage verification failed: check=${step} code=${code} constraint=${constraint}`,
    );
    throw new Error("Local LinkedIn stage preparation verification failed.");
  } finally {
    const cleanup = await Promise.allSettled([
      (async () => {
        try {
          await owner.query("rollback");
        } finally {
          await owner.end();
        }
      })(),
      worker?.close(),
      web?.close(),
    ]);
    const released = session.dispose();
    if (cleanup.some((result) => result.status === "rejected") || !released) {
      console.error("LinkedIn stage verification cleanup failed.");
      if (!failed) throw new Error("Local LinkedIn stage cleanup failed.");
    }
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (
    process.argv.length !== 4 ||
    process.argv[2] !== "--database-port=54322" ||
    process.argv[3] !== "--confirm-disposable-local"
  )
    throw new Error("Explicit disposable local lane required.");
  void verifyLinkedInStagePreparation({ disposableLocal: true }).catch(() => {
    console.error("Local LinkedIn stage preparation verification failed.");
    process.exitCode = 1;
  });
}
