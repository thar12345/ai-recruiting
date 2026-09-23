import { describe, expect, it, vi } from "vitest";
import { createSlackClientDecisionRepository } from "../src/slack-client-decision-repository.ts";
import { createSlackClientThreadRepository } from "../src/slack-client-thread-repository.ts";
import { createSlackClientReadRepository } from "../src/slack-client-read-repository.ts";
import { createSlackOperatorTasksRepository } from "../src/slack-operator-tasks-repository.ts";
import { createSlackMemberClientFacetsRepository } from "../src/slack-member-client-facets-repository.ts";
import type { SlackChannelQueryExecutor } from "../src/slack-channel-repository.ts";

const id = "11111111-1111-4111-8111-111111111111",
  other = "22222222-2222-4222-8222-222222222222";
const actor = { actorMemberId: id, actorAuthUserId: other };
const now = new Date("2026-09-23T12:00:00.000Z");
const safe = () => new Error("safe Slack database failure");
const action = {
  submissionId: id,
  actionNonce: other,
  channelId: "C0SYNTH",
  teamId: "T0SYNTH",
  userId: "U0SYNTH",
};
function fixture(result: unknown) {
  return vi.fn<SlackChannelQueryExecutor>(async () => [{ result }]);
}
function values(execute: ReturnType<typeof fixture>) {
  return execute.mock.calls[0]?.slice(1);
}
function sql(execute: ReturnType<typeof fixture>) {
  return execute.mock.calls[0]?.[0].join("?");
}

describe("Slack phase2 protected adapters", () => {
  it("keeps authorization bound to the exact reference, channel and actor", async () => {
    const execute = fixture({ schemaVersion: 1, outcome: "channel_mismatch" });
    await expect(
      createSlackClientDecisionRepository(execute, safe).authorizeSlackAction(
        action,
      ),
    ).resolves.toEqual({ schemaVersion: 1, outcome: "channel_mismatch" });
    expect(sql(execute)).toContain("private.authorize_slack_action(");
    expect(values(execute)).toEqual([
      id,
      other,
      "C0SYNTH",
      "T0SYNTH",
      "U0SYNTH",
    ]);
  });
  it("binds decision intent as parameters and preserves controlled empty-Pass refusal", async () => {
    const execute = fixture({ schemaVersion: 1, outcome: "empty_pass" });
    await createSlackClientDecisionRepository(
      execute,
      safe,
    ).recordSubmissionDecision({
      ...action,
      triggerId: "synthetic.trigger",
      displayName: null,
      decision: "pass",
      reasonCodes: [],
      noteText: null,
      correlationId: other,
    });
    expect(values(execute)).toEqual([
      id,
      other,
      "C0SYNTH",
      "synthetic.trigger",
      "T0SYNTH",
      "U0SYNTH",
      null,
      "pass",
      [],
      null,
      other,
    ]);
    expect(sql(execute)).not.toContain("synthetic.trigger");
  });
  it("uses the active Member pair and expected lock for a correction", async () => {
    const execute = fixture({
      schemaVersion: 1,
      outcome: "conflict",
      lockVersion: 3,
    });
    await expect(
      createSlackClientDecisionRepository(
        execute,
        safe,
      ).recordSubmissionDecisionCorrection({
        ...actor,
        submissionId: id,
        decision: "approve",
        noteText: "Synthetic correction",
        expectedLockVersion: 2,
        idempotencyKey: other,
        correlationId: id,
      }),
    ).resolves.toEqual({
      schemaVersion: 1,
      outcome: "conflict",
      lockVersion: 3,
    });
    expect(values(execute)).toEqual([
      id,
      other,
      id,
      "approve",
      "Synthetic correction",
      2,
      other,
      id,
    ]);
  });
  it("refuses invalid input before querying and hides driver errors", async () => {
    const execute = fixture({ schemaVersion: 1, outcome: "stale_reference" });
    const port = createSlackClientDecisionRepository(execute, safe);
    await expect(
      port.authorizeSlackAction({ ...action, actionNonce: "bad" }),
    ).rejects.toThrow("safe Slack database failure");
    expect(execute).not.toHaveBeenCalled();
    execute.mockRejectedValueOnce(new Error("candidate text and credentials"));
    await expect(port.authorizeSlackAction(action)).rejects.toThrow(
      "safe Slack database failure",
    );
  });
  it.each(
    [
      [],
      [{ result: { schemaVersion: 1, outcome: "withdrawn" } }, { result: {} }],
      [{ result: { schemaVersion: 2, outcome: "withdrawn" } }],
      [
        {
          result: {
            schemaVersion: 1,
            outcome: "withdrawn",
            candidate: "leaked",
          },
        },
      ],
      [{ result: { schemaVersion: 1, outcome: "withdrawn" }, extra: true }],
    ].map((rows) => ({ rows })),
  )("fails closed on malformed result rows", async ({ rows }) => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => rows);
    await expect(
      createSlackClientDecisionRepository(execute, safe).authorizeSlackAction(
        action,
      ),
    ).rejects.toThrow("safe Slack database failure");
  });
  it.each([
    {
      schemaVersion: 1,
      outcome: "withdrawn",
      candidateName: "Synthetic Candidate",
    },
    {
      schemaVersion: 1,
      outcome: "provena_member",
      companyName: "Synthetic Company",
    },
    {
      schemaVersion: 1,
      outcome: "not_pending",
      candidateName: "Synthetic Candidate",
      decision: null,
    },
  ])(
    "returns only the protected identity fields for $outcome",
    async (result) => {
      const port = createSlackClientDecisionRepository(fixture(result), safe);
      await expect(port.authorizeSlackAction(action)).resolves.toEqual(result);
    },
  );
  it("binds thread context to connection/channel/root and refuses malformed input before SQL", async () => {
    const execute = fixture({ schemaVersion: 1, outcome: "unmatched" });
    const port = createSlackClientThreadRepository(execute, safe);
    const input = {
      providerConnectionId: id,
      channelId: "C0SYNTH",
      threadTs: "100.001",
      actorUserId: null,
    };
    await expect(port.loadSlackThreadContext(input)).resolves.toEqual({
      schemaVersion: 1,
      outcome: "unmatched",
    });
    expect(sql(execute)).toContain("private.load_slack_thread_context");
    expect(values(execute)).toEqual([id, "C0SYNTH", "100.001", null]);
    execute.mockClear();
    await expect(
      port.loadSlackThreadContext({ ...input, providerConnectionId: "bad" }),
    ).rejects.toThrow("safe Slack database failure");
    expect(execute).not.toHaveBeenCalled();
  });
  it("loads an exact worker decision receipt and rejects a cross-submission result", async () => {
    const result = {
      schemaVersion: 1,
      outcome: "loaded",
      submissionId: id,
      decision: {
        id,
        decision: "approve",
        externalActorId: other,
        actorName: null,
        workspaceId: "T0SYNTH",
        occurredAt: now.toISOString(),
        note: null,
        reasonCodes: [],
        reasonLabels: [],
        roleBrainVersionId: id,
      },
      cardUpdatedAt: null,
      noticeTs: null,
      deciderUserId: "U0SYNTH",
    };
    const execute = fixture(result);
    const port = createSlackClientThreadRepository(execute, safe);
    await expect(
      port.loadSubmissionDecisionCard({ submissionId: id }),
    ).resolves.toEqual(result);
    expect(sql(execute)).toContain("private.load_submission_decision_card");
    expect(values(execute)).toEqual([id]);
    execute.mockResolvedValueOnce([
      { result: { ...result, submissionId: other } },
    ]);
    await expect(
      port.loadSubmissionDecisionCard({ submissionId: id }),
    ).rejects.toThrow("safe Slack database failure");
  });
  it("records thread content without interpolating it into SQL", async () => {
    const execute = fixture({
      schemaVersion: 1,
      outcome: "recorded",
      messageId: id,
    });
    const attachments = [
      {
        name: "Synthetic.txt",
        mediaType: "text/plain",
        url: "https://files.slack.com/synthetic",
      },
    ];
    await createSlackClientThreadRepository(
      execute,
      safe,
    ).recordSlackThreadMessage({
      providerConnectionId: id,
      channelId: "C0SYNTH",
      threadTs: "100.001",
      messageTs: "100.002",
      eventId: "EvSynthetic",
      actorTeamId: null,
      actorUserId: null,
      displayName: null,
      isBot: true,
      bodyText: "Synthetic content",
      attachments,
      occurredAt: now,
      correlationId: other,
    });
    expect(values(execute)).toEqual([
      id,
      "C0SYNTH",
      "100.001",
      "100.002",
      "EvSynthetic",
      null,
      null,
      null,
      true,
      "Synthetic content",
      JSON.stringify(attachments),
      now,
      other,
    ]);
    expect(sql(execute)).not.toContain("Synthetic content");
  });
  it("carries missing deletion content and independently fenced decision notice receipts", async () => {
    const execute = fixture({
      schemaVersion: 1,
      outcome: "replayed",
      messageId: id,
    });
    const port = createSlackClientThreadRepository(execute, safe);
    await port.recordSlackMessageRevision({
      providerConnectionId: id,
      channelId: "C0SYNTH",
      messageTs: "100.002",
      eventId: "EvDelete",
      revisionKind: "deleted",
      bodyText: null,
      attachments: [],
      occurredAt: now,
      correlationId: other,
    });
    expect(values(execute)).toEqual([
      id,
      "C0SYNTH",
      "100.002",
      "EvDelete",
      "deleted",
      null,
      "[]",
      now,
      other,
    ]);
    execute.mockClear();
    execute.mockResolvedValue([
      { result: { schemaVersion: 1, outcome: "recorded" } },
    ]);
    await port.markSubmissionDecisionCardUpdated({
      submissionId: id,
      decisionId: other,
      cardMessageTs: "100.001",
      noticeTs: "100.003",
      noticeText: "Passed. Thank you, the reason is recorded.",
      now,
    });
    expect(values(execute)).toEqual([
      id,
      other,
      "100.001",
      "100.003",
      "Passed. Thank you, the reason is recorded.",
      now,
    ]);
    expect(sql(execute)).toContain(
      "private.mark_submission_decision_card_updated",
    );
  });
  it("keeps recovery lists bounded and sweep argument order exact", async () => {
    const execute = fixture({ schemaVersion: 1, rows: [] });
    const port = createSlackClientThreadRepository(execute, safe);
    await port.listSlackSubmissionThreads({ now, limit: 25 });
    expect(values(execute)).toEqual([25, now]);
    execute.mockClear();
    execute.mockResolvedValue([
      { result: { schemaVersion: 1, raisedCount: 0 } },
    ]);
    await port.raisePendingClientChaseTasks({ now, limit: 25 });
    expect(values(execute)).toEqual([now, 25]);
  });
  it("loads Member-scoped client/Role reads without coercing missing data", async () => {
    const execute = fixture({ schemaVersion: 1, outcome: "not_found" });
    const port = createSlackClientReadRepository(execute, safe);
    await port.loadSubmissionClientState({ ...actor, submissionId: id });
    expect(values(execute)).toEqual([id, other, id]);
    execute.mockClear();
    await port.loadRoleSubmissions({ ...actor, roleId: other, limit: 50 });
    expect(values(execute)).toEqual([id, other, other, 50]);
    execute.mockClear();
    execute.mockResolvedValue([
      { result: { schemaVersion: 2, outcome: "not_found" } },
    ]);
    await expect(
      port.loadTriageThreadWithClientState({ ...actor, conversationId: id }),
    ).resolves.toEqual({ schemaVersion: 2, outcome: "not_found" });
    expect(sql(execute)).toContain(
      "private.load_triage_thread_with_client_state",
    );
  });
  it("passes the identical Member pair to task list/count and exact task to mutations", async () => {
    const execute = fixture({ schemaVersion: 1, outcome: "actor_forbidden" });
    const port = createSlackOperatorTasksRepository(execute, safe);
    await port.loadOperatorTasks({ ...actor, limit: 25 });
    expect(values(execute)).toEqual([id, other, 25]);
    execute.mockClear();
    await port.countOpenOperatorTasks(actor);
    expect(values(execute)).toEqual([id, other]);
    execute.mockClear();
    execute.mockResolvedValue([
      { result: { schemaVersion: 1, outcome: "dismissed", taskId: id } },
    ]);
    await port.dismissOperatorTask({
      ...actor,
      taskId: id,
      idempotencyKey: other,
      correlationId: id,
    });
    expect(values(execute)).toEqual([id, other, id, other, id]);
    execute.mockResolvedValue([
      { result: { schemaVersion: 1, outcome: "restored", taskId: other } },
    ]);
    await expect(
      port.restoreOperatorTask({
        ...actor,
        taskId: id,
        idempotencyKey: other,
        correlationId: id,
      }),
    ).rejects.toThrow("safe Slack database failure");
  });
  it("keeps optional Members projection failures unavailable but propagates transaction retries", async () => {
    const execute = fixture({ schemaVersion: 2, outcome: "loaded" });
    const port = createSlackMemberClientFacetsRepository(execute);
    const query = { ...actor, campaignId: id, pageMembershipIds: [other] };
    await expect(
      port.loadMemberSendingFacetsWithClientDecisions(query),
    ).resolves.toEqual({ kind: "unavailable" });
    expect(values(execute)).toEqual([id, other, id, [other]]);
    expect(sql(execute)).toContain(
      "private.load_member_sending_facets_with_client_decisions",
    );
    const retry = { code: "40001" };
    execute.mockRejectedValueOnce(retry);
    await expect(
      port.loadMemberSendingFacetsWithClientDecisions(query),
    ).rejects.toBe(retry);
  });
});
