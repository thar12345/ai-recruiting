import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { types as pgTypes, type Client } from "pg";
import {
  ensureProviderCampaignDayAuthorization,
  runSendingLaunch,
  runSendingReleaseSweep,
  serializeProviderCampaign,
} from "@provena/application";
import {
  createScopedSendingRepository,
  createPendingSendingDayCommandsRepository,
  createSendingDayAuthorizationRepository,
  createSendingLaunchRepository,
  createSendingReleaseRepository,
  sendingDayAuthorizationPortsFor,
  sendingLaunchPortsFor,
  sendingReleaseStoreFor,
  type SendingLaunchQueryExecutor,
} from "@provena/database";
import { parseSendingControlIntent } from "@provena/domain";
import { campaignBodySanitizer } from "@provena/integrations/campaign-copy/ingress";
import { createInstantlySendingCampaign } from "@provena/integrations/outreach/instantly";
import { bindScopedSendingDatabase } from "../src/lib/scoped-sending-database.js";
import { bindScopedSendingProvider } from "../src/lib/scoped-sending-provider.js";
import { bindSendingDayReleaseAuthority } from "../src/lib/sending-day-release-authority.js";
import {
  bindSendingReleaseEffectAdmission,
  createSendingReleaseEffectAdmission,
} from "../src/lib/sending-release-admission.js";
import { createScopedSendingStopRecovery } from "../src/lib/scoped-sending-stop.js";

const credential = "synthetic-scoped-shipping-credential";
const credentialHash = `sha256:${createHash("sha256").update(credential).digest("hex")}`;
const id = (n: number) =>
  `15100000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function object(value: unknown): Record<string, unknown> {
  assert.ok(
    value !== null && typeof value === "object" && !Array.isArray(value),
  );
  return value as Record<string, unknown>;
}
function execute(
  client: Client,
  failures: string[],
): SendingLaunchQueryExecutor {
  return async (parts, ...values) => {
    const sql = parts.reduce(
      (text, part, index) => text + (index === 0 ? "" : `$${index}`) + part,
      "",
    );
    try {
      return (
        await client.query({
          text: sql,
          values: [...values],
          types: {
            getTypeParser: (oid, format) =>
              oid === 20
                ? (value: string) => BigInt(value)
                : pgTypes.getTypeParser(oid, format),
          },
        })
      ).rows;
    } catch (error) {
      failures.push(error instanceof Error ? error.message : "query_failed");
      throw error;
    }
  };
}

/** Stateful provider transport, injected into the production Instantly adapter.
 * Unrecognised requests throw; this object never delegates to global fetch. */
class ScopedSyntheticTransport {
  campaign: Record<string, unknown> | null = null;
  readonly leads: Record<string, unknown>[] = [];
  readonly mutations: string[] = [];
  losePauseReadback = false;
  private unreadable = false;
  restoreReadback() {
    this.unreadable = false;
  }
  readonly fetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    assert.equal(url.origin, "https://api.instantly.ai");
    const path = url.pathname;
    if (path === "/api/v2/campaigns" && request.method === "POST") {
      assert.equal(
        this.campaign,
        null,
        "inactive campaign created at most once",
      );
      this.mutations.push("create");
      this.campaign = {
        ...object(await request.json()),
        id: id(83),
        status: 0,
      };
      return Response.json(this.campaign);
    }
    if (path === "/api/v2/campaigns" && request.method === "GET")
      return Response.json({
        items: this.campaign === null ? [] : [this.campaign],
        next_starting_after: null,
      });
    if (path === "/api/v2/subsequences") {
      assert.equal(url.searchParams.get("parent_campaign"), id(83));
      return Response.json({ items: [], next_starting_after: null });
    }
    if (path === "/api/v2/leads/list") {
      const body = object(await request.json());
      assert.equal(body.campaign, id(83));
      return Response.json({ items: this.leads, next_starting_after: null });
    }
    if (path === "/api/v2/leads/add") {
      const body = object(await request.json());
      assert.equal(body.campaign_id, id(83));
      assert.ok(Array.isArray(body.leads));
      assert.equal(body.leads.length, 1);
      assert.equal(this.leads.length, 0, "no second physical add");
      const lead = object(body.leads[0]);
      assert.equal(lead.email, "selected@example.test");
      this.mutations.push("add");
      this.leads.push({
        id: id(84),
        campaign: id(83),
        email: lead.email,
        status: 1,
        email_reply_count: 0,
        payload: lead.custom_variables,
        status_summary: {},
      });
      return Response.json({
        status: "success",
        total_sent: 1,
        leads_uploaded: 1,
        skipped_count: 0,
        created_leads: [{ id: id(84), email: lead.email, index: 0 }],
      });
    }
    const base = `/api/v2/campaigns/${id(83)}`;
    assert.ok(
      [base, `${base}/pause`, `${base}/activate`].includes(path),
      `unexpected synthetic provider route: ${path}`,
    );
    assert.notEqual(this.campaign, null);
    if (request.method === "PATCH") {
      this.mutations.push("configure");
      Object.assign(this.campaign!, object(await request.json()));
    } else if (path.endsWith("/activate")) {
      this.mutations.push("activate");
      this.campaign!.status = 1;
    } else if (path.endsWith("/pause")) {
      this.mutations.push("pause");
      this.campaign!.status = 2;
      if (this.losePauseReadback) {
        this.losePauseReadback = false;
        this.unreadable = true;
      }
    } else assert.equal(request.method, "GET");
    if (this.unreadable) throw new TypeError("synthetic_pause_response_lost");
    return Response.json(this.campaign);
  };
}

/** Full protected-store application journey on a freshly restored, explicitly
 * marked disposable database. Synthetic rows remain for inspection. This does
 * not prove live provider delivery, elapsed-day behavior, or hosted readiness. */
export async function verifyScopedSendingIntegration(
  input: Readonly<{
    owner: Client;
    worker: Client;
    databaseName: string;
    databaseMarker: string;
  }>,
) {
  const { owner, worker } = input;
  assert.match(input.databaseName, /^sending_scoped_[a-z0-9_]+$/u);
  assert.ok(input.databaseMarker.length > 0);
  const identitySql =
    "select current_database() as name, pg_catalog.shobj_description(oid,'pg_database') as marker from pg_catalog.pg_database where datname=current_database()";
  for (const connection of [owner, worker]) {
    const identity = (
      await connection.query<{ name: string; marker: string }>(identitySql)
    ).rows[0];
    assert.deepEqual(identity, {
      name: input.databaseName,
      marker: input.databaseMarker,
    });
  }
  const schema = (
    await owner.query<{ installed: boolean }>(
      "select exists(select 1 from app.schema_revisions where revision='20260920010000') as installed",
    )
  ).rows[0];
  assert.equal(
    schema?.installed,
    true,
    "requires the scoped sending migration",
  );
  const empty = (
    await owner.query<{ count: string }>(
      "select ((select count(*) from app.companies)+(select count(*) from app.provider_connections))::text as count",
    )
  ).rows[0];
  assert.equal(
    empty?.count,
    "0",
    "requires a fresh dedicated synthetic target",
  );
  await owner.query("begin");
  try {
    await owner.query(
      await readFile(
        new URL("./scoped-sending-integration-fixture.sql", import.meta.url),
        "utf8",
      ),
    );
    const steps = (
      await owner.query<{
        id: string;
        position: number;
        day_offset: number;
        subject_template: string | null;
        body_template: string;
      }>(
        "select id,position,day_offset,subject_template,body_template from app.campaign_steps where campaign_version_id=$1 order by position",
        [id(32)],
      )
    ).rows;
    const serialized = await serializeProviderCampaign(
      {
        versionId: id(32),
        roleTitle: "Scoped Role",
        sender: {
          inboxId: id(22),
          firstName: "Synthetic",
          lastName: "Selected",
          title: "Recruiter",
          companyName: "Scoped Company",
        },
        steps: steps.map((step) => ({
          id: step.id,
          position: step.position,
          dayOffset: step.day_offset,
          subject: step.subject_template,
          body: step.body_template,
        })),
      },
      campaignBodySanitizer,
    );
    assert.equal(serialized.ok, true);
    if (!serialized.ok) throw new Error("synthetic_scoped_copy_invalid");
    const scope = object(
      (
        await owner.query<{ value: unknown }>(
          "select value from scoped_results where name='scope'",
        )
      ).rows[0]?.value,
    );
    scope.providerCredentialSha256 = credentialHash;
    scope.payloadSha256 = serialized.value.payloadSha256;
    await owner.query("set local role provena_release_operator");
    const approval = object(
      (
        await owner.query<{ value: unknown }>(
          "select private.approve_scoped_sending_grant($1::jsonb,$2,$3,$4,$5) as value",
          [JSON.stringify(scope), id(2), id(1), id(60), id(61)],
        )
      ).rows[0]?.value,
    );
    assert.equal(approval.outcome, "approved");
    assert.equal(typeof approval.grantId, "string");
    const grantId = String(approval.grantId);
    await owner.query("set local role provena_web");
    for (const reviewed of [false, true]) {
      const resumed = (
        await owner.query<{ outcome: string }>(
          "select outcome from private.resume_campaign($1,$2,$3,null,$4,$5::jsonb,$6)",
          [
            id(2),
            id(1),
            id(30),
            id(32),
            JSON.stringify({ clientReviewed: reviewed }),
            randomUUID(),
          ],
        )
      ).rows[0];
      assert.equal(
        resumed?.outcome,
        reviewed ? "resumed" : "client_review_required",
      );
    }
    await owner.query("reset role");
    await owner.query("commit");
    await worker.query("set role provena_worker");
    const workerIdentity = (
      await worker.query<{ role: string; superuser: boolean }>(
        "select current_user as role,rolsuper as superuser from pg_catalog.pg_roles where rolname=current_user",
      )
    ).rows[0];
    assert.deepEqual(workerIdentity, {
      role: "provena_worker",
      superuser: false,
    });
    const queryFailures: string[] = [];
    const repository = {
      ...createSendingLaunchRepository(execute(worker, queryFailures)),
      ...createPendingSendingDayCommandsRepository(
        execute(worker, queryFailures),
      ),
      ...createSendingDayAuthorizationRepository(
        execute(worker, queryFailures),
        campaignBodySanitizer,
      ),
      ...createSendingReleaseRepository(execute(worker, queryFailures)),
      ...createScopedSendingRepository(
        execute(worker, queryFailures),
        campaignBodySanitizer,
      ),
    };
    const config = {
      instantlyApiKey: credential,
      instantlyProviderExecutionEnabled: true,
      sendingReleaseEnabled: true,
      sendingScopedAcceptance: { grantId },
    };
    const database = bindScopedSendingDatabase(repository, config);
    const admission = createSendingReleaseEffectAdmission(config, database);
    const transport = new ScopedSyntheticTransport();
    const telemetry: unknown[] = [];
    const rawProvider = createInstantlySendingCampaign({
      apiKey: credential,
      fetchApi: transport.fetch,
      telemetry: {
        record(event) {
          telemetry.push(event);
        },
      },
    });
    const provider = bindScopedSendingProvider(rawProvider, {
      grantId,
      providerCredentialSha256: credentialHash,
      store: database,
    });
    const work = await database.listScopedSendingWork({
      grantId,
      providerCredentialSha256: credentialHash,
      limit: 25,
    });
    assert.equal(work.outcome, "ready");
    if (work.outcome !== "ready")
      throw new Error("synthetic_scoped_work_unavailable");
    assert.deepEqual(work.memberIds, [id(45)]);
    const join = work.pendingTransitions.find((t) => t.kind === "join");
    assert.ok(join);
    const loaded = object(
      await database.loadSendingLaunchEvent({
        transitionId: join.transitionId,
        correlationId: join.correlationId,
      }),
    );
    assert.equal(loaded.outcome, "loaded");
    const intent = parseSendingControlIntent(loaded.intent);
    assert.ok(intent);
    const launchPorts = sendingLaunchPortsFor(database);
    const launchInput = {
      intent,
      correlationId: join.correlationId,
      priorUnknownSettlement: null,
    };
    const launch = () =>
      runSendingLaunch(
        {
          ...launchPorts,
          controls: bindSendingReleaseEffectAdmission(
            launchPorts.controls,
            admission,
          ),
          provider,
          sanitizer: campaignBodySanitizer,
        },
        launchInput,
        { now: () => new Date() },
      );
    const created = await launch();
    assert.equal(created.outcome, "settled");
    if (created.outcome !== "settled")
      throw new Error("synthetic_scoped_create_unsettled");
    assert.equal(
      created.resolution,
      "confirmed",
      `launch: ${JSON.stringify(created)}; mutations: ${JSON.stringify(transport.mutations)}; telemetry: ${JSON.stringify(telemetry)}`,
    );
    await database.finalizeSendingLaunch({
      transitionId: join.transitionId,
      requestId: created.requestId,
      desiredGeneration: intent.desiredGeneration,
    });
    const createsBeforeReplay = transport.mutations.filter(
      (x) => x === "create",
    ).length;
    await launch();
    assert.equal(
      transport.mutations.filter((x) => x === "create").length,
      createsBeforeReplay,
    );
    const dayCommands = await database.listPendingSendingDayCommands(25);
    assert.equal(dayCommands.length, 1);
    const dayCommand = dayCommands[0]!;
    assert.equal(dayCommand.transitionKind, "join");
    assert.ok(dayCommand.envelope.outboxEventId);
    assert.ok(dayCommand.envelope.correlationId);
    const dayPorts = sendingDayAuthorizationPortsFor(
      bindSendingDayReleaseAuthority(database, config, database),
    );
    const day = await ensureProviderCampaignDayAuthorization(
      {
        ...dayPorts,
        controls: bindSendingReleaseEffectAdmission(
          dayPorts.controls,
          admission,
        ),
        provider,
        sanitizer: campaignBodySanitizer,
      },
      {
        request: {
          providerCampaignId: work.providerCampaignId,
          requestOutboxId: dayCommand.envelope.outboxEventId,
          caller: "join",
          correlationId: dayCommand.envelope.correlationId,
        },
        priorUnknownSettlement: null,
      },
      { now: () => new Date() },
    );
    assert.equal(
      day.outcome,
      "complete",
      `scoped day result: ${JSON.stringify(day)}; query failures: ${JSON.stringify(queryFailures)}; telemetry: ${JSON.stringify(telemetry)}`,
    );
    const releaseStore = bindSendingReleaseEffectAdmission(
      sendingReleaseStoreFor(database),
      admission,
    );
    const releaseAttempts: unknown[] = [];
    const tracedReleaseStore = {
      ...releaseStore,
      releaseMembers: async (
        request: Parameters<typeof releaseStore.releaseMembers>[0],
      ) => {
        const result = await releaseStore.releaseMembers(request);
        releaseAttempts.push(result);
        return result;
      },
    };
    const release = () =>
      runSendingReleaseSweep(
        { store: tracedReleaseStore, provider },
        {
          correlationId: randomUUID(),
          deadlineMs: 30_000,
          batchLimit: 10,
          campaignLimit: 10,
          memberLimit: 3,
          leaseSeconds: 120,
        },
        { ownerToken: randomUUID, effectToken: randomUUID, runId: randomUUID },
        { now: () => new Date() },
      );
    const released = await release();
    assert.equal(
      released.added,
      1,
      `scoped release result: ${JSON.stringify(released)}; attempts: ${JSON.stringify(releaseAttempts)}; query failures: ${JSON.stringify(queryFailures)}; telemetry: ${JSON.stringify(telemetry)}`,
    );
    const positiveBeforeReplay = [...transport.mutations];
    await release();
    assert.deepEqual(
      transport.mutations,
      positiveBeforeReplay,
      "replayed sweep creates no second add or activation",
    );
    await owner.query("begin");
    await owner.query("set local role provena_release_operator");
    const revoked = object(
      (
        await owner.query<{ value: unknown }>(
          "select private.revoke_scoped_sending_grant($1,$2,$3,'Synthetic integration finished',$4,$5) as value",
          [grantId, id(2), id(1), randomUUID(), randomUUID()],
        )
      ).rows[0]?.value,
    );
    assert.equal(revoked.outcome, "revoked");
    await owner.query("commit");
    const stopping = createScopedSendingStopRecovery({
      grantId,
      database,
      provider: rawProvider,
    });
    transport.losePauseReadback = true;
    const pending = await stopping.recover();
    assert.equal(pending.confirmed, 0);
    assert.equal(transport.mutations.filter((x) => x === "pause").length, 1);
    transport.restoreReadback();
    const stillLeased = await stopping.recover();
    assert.equal(stillLeased.confirmed, 0);
    assert.equal(transport.mutations.filter((x) => x === "pause").length, 1);
    // An ambiguous physical dispatch retains its real 120-second provider-effect
    // lease. Wait for that fence; never rewrite stored clocks to manufacture
    // retry permission. Keep each wait bounded for local/CI cancellation.
    const leaseWaitDeadline = Date.now() + 130_000;
    for (;;) {
      const lease = (
        await owner.query<{ remaining: number }>(
          `select greatest(0,ceil(extract(epoch from
          (effect.started_at+interval '120 seconds'-clock_timestamp()))*1000))::integer as remaining
        from app.idempotency_records effect
        join app.scoped_sending_stop_obligations obligation
          on effect.scope='provider_effect:instantly'
          and effect.idempotency_key='v1|instantly_campaign_pause|'||obligation.id::text
        where obligation.grant_id=$1 and obligation.reason='revoked'`,
          [grantId],
        )
      ).rows[0];
      assert.ok(lease && lease.remaining >= 0 && lease.remaining <= 120_000);
      if (lease.remaining === 0) break;
      assert.ok(
        Date.now() < leaseWaitDeadline,
        "synthetic stop lease wait is bounded",
      );
      await delay(Math.min(30_000, lease.remaining + 10));
    }
    const recovered = await stopping.recover();
    assert.ok(
      recovered.confirmed > 0,
      `owned paused readback confirms cleanup without reissuing Pause: ${JSON.stringify(recovered)}; query failures: ${JSON.stringify(queryFailures)}`,
    );
    assert.equal(transport.mutations.filter((x) => x === "pause").length, 1);
    await release();
    assert.deepEqual(
      transport.mutations.filter((x) => x !== "pause"),
      positiveBeforeReplay,
    );
    const untouched = (
      await owner.query<{
        other_enrollments: string;
        other_transitions: string;
        liability: string;
        capabilities: string;
      }>(
        `select
      (select count(*) from app.sequence_enrollments where campaign_membership_id=$1)::text as other_enrollments,
      (select count(*) from app.provider_campaign_transitions where provider_campaign_id=$2)::text as other_transitions,
      (select sum(reserved_liability) from app.scoped_sending_grant_members where grant_id=$3)::text as liability,
      (select count(*) from app.sending_release_capability_evidence)::text as capabilities`,
        [id(46), id(50), grantId],
      )
    ).rows[0];
    assert.deepEqual(untouched, {
      other_enrollments: "0",
      other_transitions: "0",
      liability: "3",
      capabilities: "0",
    });
    return {
      created: 1,
      added: 1,
      paused: 1,
      cleanupConfirmed: true,
      unrelatedUntouched: true,
    };
  } catch (error) {
    await owner.query("rollback");
    throw error;
  } finally {
    await owner.query("reset role");
    await worker.query("reset role");
  }
}
