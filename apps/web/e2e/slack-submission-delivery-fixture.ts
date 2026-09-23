import { randomInt, randomUUID } from "node:crypto";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { localWebDatabaseUrl } from "../../../scripts/local/environment.js";
import { createCompanySlackChannelFixture } from "./company-slack-channel-fixture";
import {
  createTriageFixture,
  readTriageThread,
  type TriageFixture,
} from "./triage-fixture";

export type DeliveryFixture = TriageFixture &
  Readonly<{ submissionId: string; channelId: string }>;
export type DeliveryFixtureState = "held" | "posting" | "failed" | "pending";

async function withOwner<T>(work: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({
    connectionString: resolveLocalDatabaseConnectionUrl(),
    application_name: "provena_e2e_slack_submission",
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await client.connect();
    await client.query("begin");
    await client.query("set local role provena_migrator");
    await client.query("set constraints all deferred");
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw new Error("Synthetic Slack delivery fixture failed.", {
      cause: error,
    });
  } finally {
    await client.end().catch(() => undefined);
  }
}

/**
 * Reuse the real Triage reply producers and protected submit command. The
 * delivery receipts alone are seeded as a worker would have left them. No
 * worker executes and the synthetic Slack permalink is never navigated.
 */
export async function createDeliveryFixture(
  actor: Readonly<{ memberId: string; authUserId: string }>,
  state: DeliveryFixtureState,
): Promise<DeliveryFixture> {
  const fixture = await createTriageFixture(actor.memberId);
  const channel = await createCompanySlackChannelFixture(
    actor.memberId,
    "connected",
  );
  const channelId = await withOwner(async (owner) => {
    const result = await owner.query<{ id: string }>(
      "update app.slack_channels set company_id = $1::uuid where company_id = $2::uuid returning id",
      [fixture.companyId, channel.companyId],
    );
    const id = result.rows[0]?.id;
    if (id === undefined) throw new Error("Synthetic channel missing.");
    return id;
  });
  const thread = await readTriageThread(
    fixture.threads.interested.conversationId,
  );
  const web = new Client({
    connectionString: localWebDatabaseUrl,
    application_name: "provena_e2e_slack_submit",
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  let submissionId: string;
  try {
    await web.connect();
    const result = await web.query<{
      outcome: string;
      submission_id: string | null;
    }>(
      `select outcome, submission_id from private.submit_from_triage($1::uuid,$2::uuid,$3::uuid,$4::bigint,$5::uuid,$6::uuid,$7::text,null)`,
      [
        actor.memberId,
        actor.authUserId,
        fixture.threads.interested.conversationId,
        thread.triageLockVersion,
        randomUUID(),
        randomUUID(),
        "Synthetic candidate asked to meet the team.",
      ],
    );
    const row = result.rows[0];
    if (row?.outcome !== "submitted" || row.submission_id === null)
      throw new Error(
        `Synthetic submit refused: ${row?.outcome ?? "missing"}.`,
      );
    submissionId = row.submission_id;
  } finally {
    await web.end().catch(() => undefined);
  }
  const result = { ...fixture, submissionId, channelId };
  await setDeliveryFixtureState(result, state);
  return result;
}

export async function setDeliveryFixtureState(
  fixture: DeliveryFixture,
  state: DeliveryFixtureState,
): Promise<void> {
  await withOwner(async (owner) => {
    await owner.query(
      `update app.slack_channels set status = $2::app.connection_status, health_reason = $3::text where id = $1::uuid`,
      [
        fixture.channelId,
        state === "held" ? "disconnected" : "connected",
        state === "held" ? "bot_removed" : null,
      ],
    );
    if (state === "pending") {
      const conversationId = randomUUID();
      const messageTs = `${Math.floor(Date.now() / 1000)}.${String(randomInt(1_000_000)).padStart(6, "0")}`;
      const permalink = `https://synthetic.slack.com/archives/C0SYNTH/p${messageTs.replace(".", "")}`;
      await owner.query(
        `insert into app.conversations (id,company_id,role_id,candidacy_id,submission_id,channel,provider_connection_id,external_thread_id,subject_snapshot,status,last_message_at)
        select $2::uuid,s.company_id,s.role_id,s.candidacy_id,s.id,'slack'::app.message_channel,i.provider_connection_id,$4::text,'Synthetic client card','open',now()
        from app.submissions s join app.slack_channels c on c.id=$3::uuid join app.slack_installations i on i.id=c.slack_installation_id where s.id=$1::uuid`,
        [fixture.submissionId, conversationId, fixture.channelId, messageTs],
      );
      const posted = await owner.query<{ candidacy_id: string }>(
        `update app.submissions set status='pending',delivery_channel_id=$2::uuid,slack_channel_id=$2::uuid,slack_conversation_id=$3::uuid,slack_message_external_id=$4::text,posted_at=now()-interval '2 days',transcript_posted_at=null,delivery_hold_reason=null,delivery_last_error=null,delivery_lease_expires_at=null,card_permalink=$5::text,lock_version=lock_version+1 where id=$1::uuid returning candidacy_id`,
        [
          fixture.submissionId,
          fixture.channelId,
          conversationId,
          messageTs,
          permalink,
        ],
      );
      const candidacyId = posted.rows[0]?.candidacy_id;
      if (candidacyId === undefined)
        throw new Error("Synthetic posted submission missing.");
      // Real card settlement makes this transition before a client decision.
      const transition = await owner.query<{ outcome: string }>(
        `select outcome from private.transition_candidate(
          $1::uuid,'submitted'::app.candidate_pipeline_state,'system'::app.actor_kind,
          null,null,null,null,'submission',$2::uuid,null,null,now(),$3::uuid,null,'{}'::jsonb)`,
        [candidacyId, fixture.submissionId, randomUUID()],
      );
      if (
        !["transitioned", "already_applied"].includes(
          transition.rows[0]?.outcome ?? "",
        )
      )
        throw new Error("Synthetic posted candidacy transition refused.");
    } else {
      await owner.query(
        `update app.submissions set status=$2::app.submission_status,delivery_channel_id=$3::uuid,delivery_hold_reason=$4::text,delivery_last_error=$5::text,delivery_lease_expires_at=null,lock_version=lock_version+1 where id=$1::uuid`,
        [
          fixture.submissionId,
          state === "held"
            ? "awaiting_delivery"
            : state === "failed"
              ? "post_failed"
              : "posting",
          fixture.channelId,
          state === "held" ? "channel_unhealthy" : null,
          state === "failed" ? "not_in_channel" : null,
        ],
      );
    }
  });
}

export async function readDeliveryFixtureStatus(
  submissionId: string,
): Promise<string> {
  return withOwner(async (owner) => {
    const result = await owner.query<{ status: string }>(
      "select status::text from app.submissions where id=$1::uuid",
      [submissionId],
    );
    return result.rows[0]?.status ?? "missing";
  });
}
