import assert from "node:assert/strict";

import { providerFreeGithubCi } from "@provena/config/provider-free-test";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";

type Phase3State = Readonly<{
  deliveredIntroBody: string | null;
  introSendCount: number;
  introSendIsIntro: boolean | null;
  introSendStatus: string | null;
  pipelineState: string;
  submissionStatus: string;
  taskStatus: string | null;
}>;

async function withDisposableDatabase<T>(
  work: (client: Client) => Promise<T>,
): Promise<T> {
  assert.ok(providerFreeGithubCi(), "Phase-3 journey requires disposable CI");
  const connectionString = resolveLocalDatabaseConnectionUrl();
  const url = new URL(connectionString);
  assert.equal(url.protocol, "postgresql:");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.port, "54322");
  assert.equal(url.username, "postgres");
  assert.equal(url.pathname, "/postgres");
  const client = new Client({
    application_name: "provena_e2e_slack_phase3",
    connectionString,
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
    throw error;
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** Synthetic intake change; no hosted Role or external calendar is touched. */
export async function setJourneySchedulingLink(
  roleId: string,
  url: string | null,
): Promise<void> {
  await withDisposableDatabase(async (client) => {
    const result = await client.query(
      "update app.roles set scheduling_url=$2::text where id=$1::uuid",
      [roleId, url],
    );
    assert.equal(result.rowCount, 1);
  });
}

/** Shivam's archive command is not published; exercise its DB consequence. */
export async function archiveJourneyRole(roleId: string): Promise<void> {
  await withDisposableDatabase(async (client) => {
    const result = await client.query(
      "update app.roles set status='archived', archived_at=now() where id=$1::uuid and status <> 'archived'",
      [roleId],
    );
    assert.equal(result.rowCount, 1);
  });
}

/** Read independent persisted evidence for the visible browser journey. */
export async function readJourneyState(
  submissionId: string,
): Promise<Phase3State> {
  return withDisposableDatabase(async (client) => {
    const result = await client.query<{
      delivered_intro_body: string | null;
      intro_send_count: string;
      intro_send_is_intro: boolean | null;
      intro_send_status: string | null;
      pipeline_state: string;
      submission_status: string;
      task_status: string | null;
    }>(
      `select submission.status::text as submission_status,
              candidacy.current_pipeline_state::text as pipeline_state,
              (select message.body_text from app.triage_reply_sends as send
                 join app.messages as message on message.id=send.sent_message_id
                where send.intro_submission_id=submission.id
                order by send.created_at desc,send.id desc limit 1)
                as delivered_intro_body,
              (select task.status::text from app.operator_tasks as task
                where task.submission_id=submission.id
                  and task.type='post_approval_intro'
                order by task.created_at desc,task.id desc limit 1) as task_status,
              (select count(*)::text from app.triage_reply_sends as send
                where send.intro_submission_id=submission.id) as intro_send_count,
              (select send.is_intro from app.triage_reply_sends as send
                where send.intro_submission_id=submission.id
                order by send.created_at desc,send.id desc limit 1)
                as intro_send_is_intro,
              (select send.status::text from app.triage_reply_sends as send
                where send.intro_submission_id=submission.id
                order by send.created_at desc,send.id desc limit 1)
                as intro_send_status
         from app.submissions as submission
         join app.candidacies as candidacy on candidacy.id=submission.candidacy_id
        where submission.id=$1::uuid`,
      [submissionId],
    );
    assert.equal(result.rows.length, 1);
    const row = result.rows[0];
    assert.ok(row);
    return Object.freeze({
      deliveredIntroBody: row.delivered_intro_body,
      introSendCount: Number(row.intro_send_count),
      introSendIsIntro: row.intro_send_is_intro,
      introSendStatus: row.intro_send_status,
      pipelineState: row.pipeline_state,
      submissionStatus: row.submission_status,
      taskStatus: row.task_status,
    });
  });
}
