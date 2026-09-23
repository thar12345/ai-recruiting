import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import {
  createDeliveryFixture,
  type DeliveryFixture,
} from "./slack-submission-delivery-fixture";

/** Provider-free browser setup: real protected Decisions produce their Tasks;
 * channel/delivery observations and the elapsed posting date are synthetic. */
export async function createTasksFixture(
  actor: Readonly<{ memberId: string; authUserId: string }>,
) {
  const approved = await createDeliveryFixture(actor, "pending");
  const passed = await createDeliveryFixture(actor, "pending");
  const chase = await createDeliveryFixture(actor, "pending");
  const failed = await createDeliveryFixture(actor, "failed");
  const owner = new Client({
    connectionString: resolveLocalDatabaseConnectionUrl(),
    application_name: "provena_e2e_slack_tasks",
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await owner.connect();
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query("set constraints all deferred");
    for (const [fixture, decision] of [
      [approved, "approve"],
      [passed, "pass"],
    ] as const) {
      const result = await owner.query<{ result: { outcome: string } }>(
        `select private.record_submission_decision(s.id,s.action_reference_nonce,c.channel_id,$2::text,'T0CLIENT1','U0CLIENTTASKS','Synthetic client',$3::text,'{}'::text[],$4::text,$5::uuid) result from app.submissions s join app.slack_channels c on c.id=s.delivery_channel_id where s.id=$1::uuid`,
        [
          fixture.submissionId,
          randomUUID(),
          decision,
          decision === "pass" ? "Synthetic note-only Pass." : null,
          randomUUID(),
        ],
      );
      if (result.rows[0]?.result.outcome !== "recorded")
        throw new Error("Synthetic task decision refused.");
    }
    await owner.query(
      "update app.roles set hiring_manager_name=null where id=$1::uuid",
      [chase.roleId],
    );
    await owner.query(
      "update app.submissions set posted_at=now()-interval '7 days' where id=$1::uuid",
      [chase.submissionId],
    );
    await owner.query(
      "select private.raise_submission_operator_task($1::uuid,'pending_client_chase')",
      [chase.submissionId],
    );
    await owner.query(
      "update app.slack_channels set status='disconnected',health_reason='bot_removed' where id=$1::uuid",
      [failed.channelId],
    );
    await owner.query(
      "update app.submissions set delivery_last_error='synthetic_unknown_error' where id=$1::uuid",
      [failed.submissionId],
    );
    await owner.query(
      `select private.raise_slack_operator_task('submission_delivery_failed','submission_delivery_failed:'||s.id::text,'submission',s.id,'synthetic_unknown_error',s.company_id,s.role_id,s.candidacy_id,s.id) from app.submissions s where s.id=$1::uuid`,
      [failed.submissionId],
    );
    await owner.query(
      `select private.raise_slack_operator_task('slack_channel_unhealthy','slack_channel_unhealthy:'||c.id::text,'slack_channel',c.id,'bot_removed',c.company_id,$2::uuid,null,null) from app.slack_channels c where c.id=$1::uuid`,
      [failed.channelId, failed.roleId],
    );
    await owner.query("commit");
    return { approved, passed, chase, failed };
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new Error("Synthetic Tasks fixture failed.", { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }
}
export function taskCandidate(fixture: DeliveryFixture) {
  return fixture.threads.interested.candidateName;
}
