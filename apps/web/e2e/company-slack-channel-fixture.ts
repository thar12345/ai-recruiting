import { randomUUID } from "node:crypto";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment.js";

const fixtureFailureMessage = "Synthetic Slack channel fixture failed.";

/**
 * The channel states the Company page's Slack card renders, each seeded as
 * the worker would have left it. `none` seeds the Company alone.
 */
export type SlackChannelFixtureState =
  | "none"
  | "requested"
  | "failed"
  | "pending"
  | "declined"
  | "connected"
  | "unhealthy";

export type CompanySlackChannelFixture = Readonly<{
  channelName: string;
  companyId: string;
  companyName: string;
  slug: string;
}>;

/** Every identifier is synthetic; `example.test` is reserved by RFC 6761. */
export const slackFixtureInviteEmail = "jane.doe@example.test";

/**
 * A Company of its own per test, with one live channel or request in the
 * asked-for state. The global Slack connection and installation rows are
 * written through the worker's own probe function, so they exist exactly as a
 * check would have left them and are shared, idempotently, by every test.
 */
/**
 * The connection and installation rows are written by the real worker login,
 * the way `check-slack-channels-v1` writes them: the fixture owner may not
 * assume `provena_worker`. The probe is an upsert, so every fixture shares the
 * one synthetic workspace.
 */
async function recordSyntheticProbe(): Promise<string> {
  const worker = new Client({
    application_name: "provena_e2e_company_slack_channel_probe",
    connectionString: localWorkerDatabaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await worker.connect();
    const probed = await worker.query<{ installation_id: string | null }>(
      `select installation_id from private.record_slack_connection_probe(
         'connected', null, 'T0SYNTH01', null, 'U0SYNTHBOT', 'Provena', 'provena')`,
    );
    const installationId = probed.rows[0]?.installation_id;
    if (installationId === undefined || installationId === null) {
      throw new Error(fixtureFailureMessage);
    }
    return installationId;
  } finally {
    await worker.end().catch(() => undefined);
  }
}

export async function createCompanySlackChannelFixture(
  memberId: string,
  state: SlackChannelFixtureState,
): Promise<CompanySlackChannelFixture> {
  const suffix = randomUUID().slice(0, 8);
  const companyId = randomUUID();
  const companyName = `Slack ${suffix}`;
  const slug = `slack-${suffix}`;
  const channelName = `provena-slack-${suffix}`;

  const owner = new Client({
    application_name: "provena_e2e_company_slack_channel",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });

  try {
    await owner.connect();
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.companies (id, name, slug, time_zone, created_by_member_id)
       values ($1::uuid, $2::text, $3::text, 'America/New_York', $4::uuid)`,
      [companyId, companyName, slug, memberId],
    );

    if (state === "requested" || state === "failed") {
      await owner.query(
        `insert into app.slack_channel_requests (
           company_id, requested_name, invite_email, requested_by_member_id,
           status, failure_code, idempotency_key, correlation_id, settled_at
         ) values ($1::uuid, $2::text, $3::text, $4::uuid, $5::text, $6::text,
           $7::uuid, $8::uuid, $9::timestamptz)`,
        [
          companyId,
          channelName,
          slackFixtureInviteEmail,
          memberId,
          state === "failed" ? "failed" : "requested",
          state === "failed" ? "name_taken" : null,
          randomUUID(),
          randomUUID(),
          state === "failed" ? new Date() : null,
        ],
      );
    } else if (state !== "none") {
      const installationId = await recordSyntheticProbe();

      const connected = state === "connected" || state === "unhealthy";
      await owner.query(
        `insert into app.slack_channels (
           company_id, slack_installation_id, channel_id, channel_name,
           is_slack_connect, remote_team_ids_json, status, invite_id,
           invited_email, invite_state, invite_sent_at, invite_last_sent_at,
           health_reason, last_checked_at, client_joined_at, requested_by_member_id
         ) values ($1::uuid, $2::uuid, $3::text, $4::text, true, $5::jsonb,
           $6::app.connection_status, $7::text, $8::text, $9::text,
           $10::timestamptz, $15::timestamptz, $11::text, $12::timestamptz,
           $13::timestamptz, $14::uuid)`,
        [
          companyId,
          installationId,
          `C${suffix.toUpperCase()}`,
          channelName,
          connected ? JSON.stringify(["T0CLIENT1"]) : "[]",
          state === "unhealthy"
            ? "disconnected"
            : connected
              ? "connected"
              : "pending",
          `I${suffix.toUpperCase()}`,
          slackFixtureInviteEmail,
          state === "declined" ? "declined" : connected ? "accepted" : "sent",
          new Date(Date.now() - 2 * 60 * 60 * 1000),
          state === "unhealthy" ? "bot_removed" : null,
          connected ? new Date(Date.now() - 5 * 60 * 1000) : null,
          connected ? new Date(Date.now() - 60 * 60 * 1000) : null,
          memberId,
          // Pending: sent again ten minutes ago, so Resend reads as too soon.
          // Declined: two hours ago, so a new invitation can be sent.
          new Date(Date.now() - (state === "pending" ? 10 : 120) * 60 * 1000),
        ],
      );
    }

    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new Error(fixtureFailureMessage, { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }

  return Object.freeze({ channelName, companyId, companyName, slug });
}
