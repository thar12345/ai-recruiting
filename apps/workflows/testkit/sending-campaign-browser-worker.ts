import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

import {
  createDatabase,
  sendingDayAuthorizationStoreFor,
  type Database,
} from "@provena/database";
import { outboxEventEnvelopeSchema } from "@provena/contracts";
import { campaignBodySanitizer } from "@provena/integrations/campaign-copy/ingress";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment.js";
import {
  createSendingDayControlRunner,
  createSendingDayProvider,
} from "../src/lib/sending-day-control.js";
import { createSendingDayControlRecovery } from "../src/lib/sending-day-control-recovery.js";
import { createSendingReleaseEffectAdmission } from "../src/lib/sending-release-admission.js";
import { createSyntheticCampaignHistoryFixture } from "./sending-campaign-history-fixture.js";

const credential = "synthetic-browser-day-credential";
const syntheticCapabilities = [
  "all_step_and_carry_over_counting",
  "counter_reset_time_zone",
  "reopen_unfinished_positions",
  "same_day_counter_preservation",
  "seven_zero_day_restart",
  "stale_control_fencing",
  "unattended_window_expiry",
] as const;
const config = {
  instantlyApiKey: credential,
  instantlyProviderExecutionEnabled: true,
  sendingReleaseEnabled: true,
} as const;

export type SyntheticCampaignCopy = readonly Readonly<{
  subject: string;
  body: string;
}>[];

type Scope = {
  campaign_id: string;
  provider_id: string;
  mapping_id: string;
  inbox_id: string;
  connection_id: string;
  company_id: string;
  mailbox: string;
};
type GlobalSnapshot = {
  id: string;
  status: string;
  config_json: unknown;
  last_error_code: string | null;
  last_health_check_at: string | null;
  connected_at: string | null;
  revoked_at: string | null;
};
type PolicySnapshot = {
  send_time_zone: string;
  send_weekdays: number[];
  window_start_minute: number;
  window_end_minute: number;
  updated_at: string;
};

/** One fake HTTP resource retained across real browser commands and worker deliveries. */
export class SyntheticCampaignTransport {
  readonly calls: string[] = [];
  losePauseReadback = false;
  private unreadable = false;
  constructor(readonly campaign: Record<string, unknown>) {}

  restoreReadback() {
    this.unreadable = false;
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const base = `/api/v2/campaigns/${String(this.campaign.id)}`;
    assert.equal(url.origin, "https://api.instantly.ai");
    assert.ok(
      [base, `${base}/pause`, `${base}/activate`].includes(url.pathname),
    );
    const operation =
      request.method === "GET"
        ? "read"
        : url.pathname.endsWith("/pause")
          ? "pause"
          : url.pathname.endsWith("/activate")
            ? "activate"
            : "update";
    this.calls.push(operation);
    if (operation === "pause") {
      this.campaign.status = 2;
      if (this.losePauseReadback) {
        this.losePauseReadback = false;
        this.unreadable = true;
      }
    } else if (operation === "activate") {
      this.campaign.status = 1;
    } else if (operation === "update") {
      assert.equal(request.method, "PATCH");
      const payload = (await request.json()) as Record<string, unknown>;
      assert.ok(
        Object.keys(payload).every((key) =>
          [
            "sequences",
            "daily_limit",
            "daily_max_leads",
            "campaign_schedule",
            "stop_on_reply",
            "open_tracking",
            "link_tracking",
            "insert_unsubscribe_header",
            "is_evergreen",
          ].includes(key),
        ),
      );
      Object.assign(this.campaign, payload);
    }
    if (this.unreadable)
      throw new TypeError("Synthetic provider readback lost");
    return Response.json(this.campaign);
  };
}

/** Owns supplied test clients. Separate injection lets disposable integration
 * checks use the identical fixture without weakening browser URL guards. */
export async function createSyntheticCampaignControlBridge(
  roleId: string,
  memberId: string,
  {
    owner,
    worker,
    historyWorker,
  }: Readonly<{ owner: Client; worker: Database; historyWorker?: Client }>,
) {
  let previous: GlobalSnapshot | null = null;
  let policy: PolicySnapshot | null = null;
  let connectionId: string | null = null;
  let authorizationId: string | null = null;
  let prepared = false;
  let disposed = false;

  async function dispose() {
    if (disposed) return;
    disposed = true;
    try {
      if (!prepared) return;
      await owner.query("begin");
      if (authorizationId !== null) {
        await owner.query("set local role provena_release_operator");
        const revoked = await owner.query<{ value: { outcome: string } }>(
          "select private.revoke_sending_release_authorization($1,$2,'Synthetic browser fixture completed',$3,$4) as value",
          [authorizationId, memberId, randomUUID(), randomUUID()],
        );
        assert.equal(revoked.rows[0]?.value.outcome, "revoked");
        await owner.query("reset role");
      }
      await owner.query("set local role provena_migrator");
      if (previous !== null) {
        await owner.query(
          `update app.provider_connections set status=$2,config_json=$3::jsonb,last_error_code=$4,last_health_check_at=$5,connected_at=$6,revoked_at=$7 where id=$1`,
          [
            previous.id,
            previous.status,
            JSON.stringify(previous.config_json),
            previous.last_error_code,
            previous.last_health_check_at,
            previous.connected_at,
            previous.revoked_at,
          ],
        );
      } else if (connectionId !== null) {
        await owner.query(
          "update app.provider_connections set status='disconnected',last_health_check_at=null,last_error_code=null where id=$1",
          [connectionId],
        );
      }
      if (policy !== null)
        await owner.query(
          `update app.sending_policy set send_time_zone=$1,send_weekdays=$2,window_start_minute=$3,window_end_minute=$4,updated_at=$5::timestamptz where id`,
          [
            policy.send_time_zone,
            policy.send_weekdays,
            policy.window_start_minute,
            policy.window_end_minute,
            policy.updated_at,
          ],
        );
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      await Promise.all([worker.close(), owner.end(), historyWorker?.end()]);
    }
  }

  try {
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    const authorized = await owner.query(
      `select id from app.members where id=$1 and status='active' and display_name='Synthetic Operator' and email::text like 'e2e-%@example.invalid'`,
      [memberId],
    );
    assert.equal(authorized.rowCount, 1);
    const operator = await owner.query(
      "select id from app.members where status='active' and (display_name<>'Synthetic Operator' or email::text not like 'e2e-%@example.invalid')",
    );
    assert.equal(
      operator.rowCount,
      0,
      "Synthetic campaign worker refuses active operator data",
    );
    const scopeRows = await owner.query<Scope>(
      `select campaign.id as campaign_id,provider.id as provider_id,provider.provider_mapping_id as mapping_id,provider.sending_inbox_id as inbox_id,provider.provider_connection_id as connection_id,provider.company_id,inbox.email::text as mailbox
      from app.campaigns campaign join app.roles role_row on role_row.id=campaign.role_id
      join app.provider_campaigns provider on provider.campaign_id=campaign.id
      join app.sending_inboxes inbox on inbox.id=provider.sending_inbox_id
      where campaign.role_id=$1 and role_row.created_by_member_id=$2 and provider.retired_at is null`,
      [roleId, memberId],
    );
    assert.equal(scopeRows.rowCount, 1);
    const scope = scopeRows.rows[0]!;
    const membership = await owner.query(
      "select id from app.campaign_memberships where role_id=$1",
      [roleId],
    );
    assert.equal(membership.rowCount, 1);
    const existing = await owner.query<GlobalSnapshot>(
      "select id,status,config_json,last_error_code,last_health_check_at::text,connected_at::text,revoked_at::text from app.provider_connections where provider='instantly' and scope_type='global' and scope_key='global' for update",
    );
    previous = existing.rows[0] ?? null;
    connectionId = previous?.id ?? randomUUID();
    const activeAuthority = await owner.query(
      `select id from app.sending_release_authorizations a where provider_connection_id=$1 and valid_until>clock_timestamp() and not exists(select 1 from app.sending_release_authorization_revocations r where r.authorization_id=a.id)`,
      [connectionId],
    );
    assert.equal(
      activeAuthority.rowCount,
      0,
      "Existing release authority must not be replaced by a fixture",
    );
    const workspace = `synthetic-browser-${roleId}`;
    await owner.query(
      `insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id)
      values($1,'instantly','global','global','Synthetic browser provider','connected',$2::jsonb,'{}',now(),now(),$3)
      on conflict(provider,scope_type,scope_key) do update set status='connected',config_json=excluded.config_json,connected_at=now(),last_health_check_at=now(),last_error_code=null,revoked_at=null`,
      [connectionId, JSON.stringify({ workspace_id: workspace }), memberId],
    );
    const externalId = randomUUID();
    await owner.query("set constraints all deferred");
    await owner.query(
      "update app.provider_object_mappings set provider_connection_id=$2,external_id=$3 where id=$1",
      [scope.mapping_id, connectionId, externalId],
    );
    await owner.query(
      "update app.provider_campaigns set provider_connection_id=$2 where id=$1",
      [scope.provider_id, connectionId],
    );
    await owner.query(
      "update app.sending_inboxes set provider_connection_id=$2 where id=$1",
      [scope.inbox_id, connectionId],
    );
    await owner.query(
      "update app.sending_domains set provider_connection_id=$2 where role_id=$1",
      [roleId, connectionId],
    );
    await owner.query(
      "update app.sequence_enrollments set provider_connection_id=$2 where campaign_membership_id in(select id from app.campaign_memberships where role_id=$1)",
      [roleId, connectionId],
    );
    policy = (
      await owner.query<PolicySnapshot>(
        "select send_time_zone,send_weekdays,window_start_minute,window_end_minute,updated_at::text from app.sending_policy where id for update",
      )
    ).rows[0]!;
    // Both zones are accepted by the pinned provider schedule enum. Select
    // the one safely away from midnight without inventing a provider zone.
    const utcHour = new Date().getUTCHours();
    const timeZone =
      utcHour >= 6 && utcHour <= 18 ? "Africa/Abidjan" : "Etc/GMT-12";
    await owner.query(
      "update app.sending_policy set send_time_zone=$1,send_weekdays='{1,2,3,4,5,6,7}',window_start_minute=0,window_end_minute=1439,updated_at=now() where id",
      [timeZone],
    );
    await owner.query("reset role");
    await owner.query("set local role provena_release_operator");
    const evidence = await owner.query<{
      value: { evidenceId: string; outcome: string };
    }>(
      "select private.record_sending_release_capability_evidence($1,$2,$3,$4,clock_timestamp(),clock_timestamp()+interval '1 hour',$5,$6,$7) as value",
      [
        connectionId,
        workspace,
        `sha256:${createHash("sha256").update(credential).digest("hex")}`,
        [...syntheticCapabilities],
        `sha256:${createHash("sha256").update("synthetic browser capability proof").digest("hex")}`,
        memberId,
        randomUUID(),
      ],
    );
    assert.equal(evidence.rows[0]?.value.outcome, "recorded");
    const authorization = await owner.query<{
      value: { authorizationId: string; outcome: string };
    }>(
      "select private.authorize_sending_release($1,$2,'Synthetic provider-only browser proof',clock_timestamp()-interval '1 second',clock_timestamp()+interval '30 minutes',$3,$4) as value",
      [
        evidence.rows[0]!.value.evidenceId,
        memberId,
        randomUUID(),
        randomUUID(),
      ],
    );
    assert.equal(authorization.rows[0]?.value.outcome, "authorized");
    authorizationId = authorization.rows[0]!.value.authorizationId;
    await owner.query("commit");
    prepared = true;
    const transport = new SyntheticCampaignTransport({
      id: externalId,
      name: `provena:${scope.campaign_id}:${scope.inbox_id}`,
      status: 1,
      email_list: [scope.mailbox],
      daily_limit: 10,
      daily_max_leads: 30,
      stop_on_reply: true,
      open_tracking: false,
      link_tracking: false,
      insert_unsubscribe_header: false,
    });
    const recovery = createSendingDayControlRecovery({
      store: worker,
      provider: createSendingDayProvider(config, transport.fetch),
      sanitizer: campaignBodySanitizer,
    });
    const attempts = new Map<string, number>();
    let history: Awaited<
      ReturnType<typeof createSyntheticCampaignHistoryFixture>
    > | null = null;
    let pauseTransitionId: string | null = null;
    const runner = createSendingDayControlRunner({
      config,
      fetchApi: transport.fetch,
      store: sendingDayAuthorizationStoreFor(worker),
      releaseAdmission: createSendingReleaseEffectAdmission(config, worker),
      sanitizer: campaignBodySanitizer,
      recovery,
    });
    return {
      dispose,
      async prepareHistory() {
        assert.equal(history, null);
        assert.ok(
          historyWorker,
          "History requires an actual restricted worker connection",
        );
        history = await createSyntheticCampaignHistoryFixture({
          owner,
          worker,
          historyWorker,
          roleId,
          providerId: scope.provider_id,
          externalId,
          connectionId: connectionId!,
          campaign: transport.campaign,
        });
      },
      async historySnapshot() {
        assert.ok(history);
        return history.snapshot();
      },
      async send(position: number) {
        assert.ok(history);
        const step = this.copy()[position - 1];
        assert.ok(step);
        return history.send(position, step);
      },
      copy(): SyntheticCampaignCopy {
        const sequences = transport.campaign.sequences;
        assert.ok(Array.isArray(sequences));
        assert.equal(sequences.length, 1);
        const steps = (sequences[0] as Record<string, unknown>).steps;
        assert.ok(Array.isArray(steps));
        return steps.map((step: Record<string, unknown>) => {
          assert.ok(Array.isArray(step.variants));
          assert.equal(step.variants.length, 1);
          const variant = step.variants[0] as Record<string, unknown>;
          assert.equal(typeof variant.subject, "string");
          assert.equal(typeof variant.body, "string");
          return {
            subject: variant.subject as string,
            body: variant.body as string,
          };
        });
      },
      async recoveryReady() {
        assert.ok(pauseTransitionId);
        const rows = await owner.query<{ ready: boolean }>(
          `select effect.started_at+interval '120 seconds'<=clock_timestamp() as ready
          from app.provider_campaign_control_requests request
          join app.idempotency_records effect on effect.scope='provider_effect:instantly'
            and effect.idempotency_key='v1|instantly_campaign_pause|'||request.subject_id::text
          where request.provider_campaign_id=$1 and request.subject_id=$2
            and request.subject_kind='provider_campaign_transition' and request.operation='pause'
            and request.state='queued' and effect.status='processing'
            and effect.response_json->>'state'='ambiguous'`,
          [scope.provider_id, pauseTransitionId],
        );
        assert.equal(rows.rowCount, 1);
        return rows.rows[0]!.ready;
      },
      async recover() {
        transport.restoreReadback();
        return {
          result: await recovery.recover(scope.provider_id, 5),
          calls: [...transport.calls],
        };
      },
      async run(command: "pause" | "resume", loseReadback: boolean) {
        transport.losePauseReadback = loseReadback;
        if (!loseReadback) transport.restoreReadback();
        const event = await owner.query<{ payload_json: unknown }>(
          `select event.payload_json from app.outbox_events event join app.provider_campaign_transitions transition on transition.id=event.aggregate_id where transition.role_id=$1 and transition.kind=$2 and event.event_type='provena/provider-command.execute.requested.v1' order by transition.desired_generation desc limit 1`,
          [roleId, command],
        );
        assert.equal(event.rowCount, 1);
        const envelope = outboxEventEnvelopeSchema.parse(
          event.rows[0]!.payload_json,
        );
        if (command === "pause") pauseTransitionId = envelope.recordId;
        const attempt = (attempts.get(envelope.recordId) ?? 0) + 1;
        attempts.set(envelope.recordId, attempt);
        const result = await runner.execute({
          attempt,
          command,
          envelope,
          transitionKind: command,
          priorUnknownSettlement: null,
        });
        return { result, calls: [...transport.calls] };
      },
    };
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    await dispose();
    throw error;
  }
}

/** Browser entrypoint retains the canonical local-only connection guards. */
async function createBridge(roleId: string, memberId: string) {
  const owner = new Client({
    connectionString: resolveLocalDatabaseConnectionUrl(),
    application_name: "provena_e2e_campaign_control_owner",
    query_timeout: 15_000,
  });
  await owner.connect();
  const worker = createDatabase(localWorkerDatabaseUrl, {
    campaignBodySanitizer,
    runtime: "worker",
  });
  const historyWorker = new Client({
    connectionString: localWorkerDatabaseUrl,
    application_name: "provena_e2e_campaign_history_worker",
    query_timeout: 15_000,
  });
  try {
    await historyWorker.connect();
  } catch (error) {
    await Promise.all([
      owner.end(),
      worker.close(),
      historyWorker.end().catch(() => undefined),
    ]);
    throw error;
  }
  return createSyntheticCampaignControlBridge(roleId, memberId, {
    owner,
    worker,
    historyWorker,
  });
}

// IPC is intentionally private to this synthetic provider-free test child.
if (
  process.send !== undefined &&
  process.argv[1] === fileURLToPath(import.meta.url)
) {
  let bridge: Awaited<ReturnType<typeof createBridge>> | null = null;
  let queue = Promise.resolve();
  process.on("message", (message: unknown) => {
    queue = queue.then(async () => {
      const value = message as {
        id: number;
        kind: string;
        roleId: string;
        memberId: string;
        command: "pause" | "resume";
        loseReadback: boolean;
        position: number;
      };
      try {
        if (value.kind === "prepare") {
          assert.equal(bridge, null);
          bridge = await createBridge(value.roleId, value.memberId);
          process.send?.({ id: value.id, ok: true });
        } else if (value.kind === "prepare-history") {
          assert.ok(bridge);
          await bridge.prepareHistory();
          process.send?.({ id: value.id, ok: true });
        } else if (value.kind === "history-snapshot") {
          assert.ok(bridge);
          process.send?.({
            id: value.id,
            ok: true,
            snapshot: await bridge.historySnapshot(),
          });
        } else if (value.kind === "send") {
          assert.ok(bridge);
          process.send?.({
            id: value.id,
            ok: true,
            sent: await bridge.send(value.position),
          });
        } else if (value.kind === "run") {
          assert.ok(bridge);
          process.send?.({
            id: value.id,
            ok: true,
            ...(await bridge.run(value.command, value.loseReadback)),
          });
        } else if (value.kind === "recover") {
          assert.ok(bridge);
          process.send?.({
            id: value.id,
            ok: true,
            ...(await bridge.recover()),
          });
        } else if (value.kind === "recovery-ready") {
          assert.ok(bridge);
          process.send?.({
            id: value.id,
            ok: true,
            ready: await bridge.recoveryReady(),
          });
        } else if (value.kind === "copy") {
          assert.ok(bridge);
          process.send?.({ id: value.id, ok: true, copy: bridge.copy() });
        } else if (value.kind === "dispose") {
          await bridge?.dispose();
          bridge = null;
          process.send?.({ id: value.id, ok: true }, () => process.exit(0));
        } else throw new Error("Unknown synthetic worker request");
      } catch (error) {
        process.send?.({
          id: value.id,
          ok: false,
          error:
            error instanceof Error
              ? error.message.slice(0, 400)
              : "Synthetic worker failed",
        });
      }
    });
  });
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    void queue.finally(async () => {
      await bridge?.dispose();
      process.exit(1);
    });
  };
  process.once("SIGTERM", stop);
  process.once("disconnect", stop);
}
