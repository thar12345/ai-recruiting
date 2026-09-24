import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { Client } from "pg";
import {
  captureSlackInboxMessage,
  captureSlackThreadMessage,
  createFakeSlackPort,
} from "@provena/application";
import { slackEventCallbackSchema } from "@provena/contracts";
import {
  createSlackClientDecisionRepository,
  createSlackClientThreadRepository,
  createProviderEffectRepository,
  providerIdempotencyFor,
} from "@provena/database";
import { providerFreeGithubCi } from "@provena/config/provider-free-test";

import { executor } from "./verify-triage-phase1-acceptance.js";

const commands = [
  "own_team",
  "empty_pass",
  "approve",
  "pass",
  "already_known",
  "second_press",
  "thread_reply",
  "thread_edit",
  "thread_delete",
] as const;
type Command = (typeof commands)[number];
type Input = Readonly<{
  command: Command;
  submissionId: string;
  ownerUrl: string;
  webUrl: string;
  workerUrl: string;
  messageTs: string | null;
}>;
type Result = Readonly<{
  outcome: string;
  submissionStatus: string;
  decision: string | null;
  feedbackCount: number;
  suppressionCount: number;
  messageTs: string | null;
  revisionCount: number;
}>;
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
function assertUrl(value: string, username: string) {
  const url = new URL(value);
  assert.equal(url.protocol, "postgresql:");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.port, "54322");
  assert.equal(url.username, username);
  assert.equal(url.pathname, "/postgres");
  assert.equal(url.hash, "");
  assert.ok(
    [...url.searchParams].every(
      ([key, value]) => key === "sslmode" && value === "disable",
    ),
  );
}
function parseInput(value: unknown): Input {
  assert.ok(providerFreeGithubCi(), "Phase-2 journey requires disposable CI");
  assert.ok(value && typeof value === "object" && !Array.isArray(value));
  const row = value as Record<string, unknown>;
  assert.deepEqual(
    Object.keys(row).sort(),
    [
      "command",
      "submissionId",
      "ownerUrl",
      "webUrl",
      "workerUrl",
      "messageTs",
    ].sort(),
  );
  assert.ok(commands.some((command) => command === row.command));
  assert.ok(
    typeof row.submissionId === "string" && uuid.test(row.submissionId),
  );
  assert.ok(
    row.messageTs === null ||
      (typeof row.messageTs === "string" &&
        /^\d{10,16}\.\d{6}$/u.test(row.messageTs)),
  );
  for (const key of ["ownerUrl", "webUrl", "workerUrl"] as const)
    assert.equal(typeof row[key], "string");
  const input = row as Input;
  assertUrl(input.ownerUrl, "postgres");
  assertUrl(input.webUrl, "provena_web_login");
  assertUrl(input.workerUrl, "provena_worker_login");
  return input;
}

/** Provider-free phase-2 command against the disposable browser database. */
export async function runSlackPhase2Journey(raw: unknown): Promise<Result> {
  const input = parseInput(raw);
  const owner = new Client({
    connectionString: input.ownerUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 20_000,
  });
  const web = new Client({
    connectionString: input.webUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 20_000,
  });
  const worker = new Client({
    connectionString: input.workerUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 20_000,
  });
  try {
    await owner.connect();
    await web.connect();
    await worker.connect();
    const context = await owner.query<{
      action_nonce: string;
      channel_id: string;
      installation_team_id: string;
      provider_connection_id: string;
      card_ts: string;
      status: string;
    }>(
      `select s.action_reference_nonce as action_nonce,c.channel_id,i.team_id as installation_team_id,
       i.provider_connection_id,s.slack_message_external_id as card_ts,s.status::text
       from app.submissions s join app.slack_channels c on c.id=s.delivery_channel_id
       join app.slack_installations i on i.id=c.slack_installation_id where s.id=$1::uuid`,
      [input.submissionId],
    );
    const row = context.rows[0];
    assert.ok(
      row?.action_nonce &&
        row.channel_id &&
        row.provider_connection_id &&
        row.card_ts,
    );
    const decisions = createSlackClientDecisionRepository(
      executor(web),
      () => new Error("phase2_decision_store_failed"),
    );
    const base = {
      submissionId: input.submissionId,
      actionNonce: row.action_nonce,
      channelId: row.channel_id,
      teamId: "T0JOURNEYCLIENT",
      userId: "U0JOURNEYCLIENT",
    };
    let outcome = "inspected";
    let messageTs = input.messageTs;
    if (input.command === "own_team") {
      outcome = (
        await decisions.authorizeSlackAction({
          ...base,
          teamId: row.installation_team_id,
        })
      ).outcome;
    } else if (
      [
        "empty_pass",
        "approve",
        "pass",
        "already_known",
        "second_press",
      ].includes(input.command)
    ) {
      const decision = input.command === "approve" ? "approve" : "pass";
      const result = await decisions.recordSubmissionDecision({
        ...base,
        triggerId: `phase2-${randomUUID()}`,
        displayName: "Synthetic Client",
        decision,
        reasonCodes:
          input.command === "already_known"
            ? ["already_known"]
            : input.command === "pass"
              ? ["too_senior", "location"]
              : [],
        noteText:
          input.command === "empty_pass" || input.command === "second_press"
            ? null
            : "Synthetic client decision for acceptance.",
        correlationId: randomUUID(),
      });
      outcome = result.outcome;
    } else {
      const threads = createSlackClientThreadRepository(
        executor(worker),
        () => new Error("phase2_thread_store_failed"),
      );
      const effects = createProviderEffectRepository(executor(worker));
      const slack = {
        ...createFakeSlackPort(),
        getUserInfo: async () => ({
          ok: true as const,
          value: {
            teamId: "T0JOURNEYCLIENT",
            isStranger: true,
            displayName: "Synthetic Client",
            realName: null,
          },
        }),
      };
      const ports = {
        store: threads,
        slack,
        idempotency: providerIdempotencyFor(effects),
        enabled: true,
        now: () => new Date(),
      };
      if (input.command === "thread_reply") {
        messageTs = `${String(Math.floor(Date.now() / 1000))}.000001`;
        outcome = (
          await captureSlackThreadMessage(ports, {
            providerConnectionId: row.provider_connection_id,
            channelId: row.channel_id,
            threadTs: row.card_ts,
            messageTs,
            eventId: `Ev${randomUUID().replaceAll("-", "")}`,
            correlationId: randomUUID(),
            userId: base.userId,
            isBot: false,
            bodyText: "Synthetic client asks about the next step.",
            attachments: [],
            occurredAt: new Date(Number(messageTs) * 1000),
          })
        ).outcome;
      } else {
        assert.ok(messageTs);
        const eventId = `Ev${randomUUID().replaceAll("-", "")}`;
        // Keep synthetic revisions after their original even when separate
        // child processes run within the same wall-clock second.
        const revisionTs = `${Number(messageTs.split(".")[0]) + (input.command === "thread_edit" ? 1 : 2)}.000000`;
        const event =
          input.command === "thread_edit"
            ? {
                type: "message",
                channel: row.channel_id,
                ts: revisionTs,
                subtype: "message_changed",
                message: {
                  ts: messageTs,
                  thread_ts: row.card_ts,
                  text: "Synthetic client edited the question.",
                  edited: {
                    ts: revisionTs,
                  },
                },
              }
            : {
                type: "message",
                channel: row.channel_id,
                ts: revisionTs,
                subtype: "message_deleted",
                deleted_ts: messageTs,
                previous_message: { ts: messageTs, thread_ts: row.card_ts },
              };
        const payload = slackEventCallbackSchema.parse({
          type: "event_callback",
          team_id: row.installation_team_id,
          event_id: eventId,
          event_time: Math.floor(Date.now() / 1000),
          event,
        });
        outcome = (
          await captureSlackInboxMessage(ports, payload, {
            id: randomUUID(),
            claimToken: randomUUID(),
            correlationId: randomUUID(),
            provider: "slack",
            providerConnectionId: row.provider_connection_id,
            attemptCount: 1,
            receivedAt: new Date(),
            payload,
            eventType: `message:${event.subtype}`,
          })
        ).outcome;
      }
    }
    const state = await owner.query<{
      status: string;
      decision: string | null;
      feedback_count: number;
      suppression_count: number;
      revision_count: number;
    }>(
      `select s.status::text,d.decision::text,
      (select count(*)::int from app.feedback_events f where f.submission_id=s.id) as feedback_count,
      (select count(*)::int from app.company_suppressions sup where sup.company_id=s.company_id and sup.person_id=c.person_id and sup.is_active) as suppression_count,
      (select count(*)::int from app.message_revisions rev join app.messages m on m.id=rev.message_id
         where m.conversation_id=s.slack_conversation_id and m.channel='slack') as revision_count
      from app.submissions s join app.candidacies c on c.id=s.candidacy_id
      left join app.submission_decisions d on d.submission_id=s.id where s.id=$1::uuid`,
      [input.submissionId],
    );
    const final = state.rows[0];
    assert.ok(final);
    return {
      outcome,
      submissionStatus: final.status,
      decision: final.decision,
      feedbackCount: final.feedback_count,
      suppressionCount: final.suppression_count,
      messageTs,
      revisionCount: final.revision_count,
    };
  } finally {
    await worker.end().catch(() => undefined);
    await web.end().catch(() => undefined);
    await owner.end().catch(() => undefined);
  }
}
