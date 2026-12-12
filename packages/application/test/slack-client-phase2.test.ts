import { describe, expect, it, vi } from "vitest";
import {
  parseAuthorizeSlackActionInput,
  parseAuthorizeSlackActionResult,
  parseRecordSubmissionDecisionInput,
  parseRecordSubmissionDecisionResult,
  parseRecordSubmissionDecisionCorrectionInput,
  parseRecordSubmissionDecisionCorrectionResult,
  parseSubmissionClientState,
  parseLoadSubmissionClientStateResult,
  parseLoadRoleSubmissionsResult,
  parseRecordSlackThreadMessageInput,
  parseRecordSlackMessageRevisionInput,
  parseSlackThreadWriteResult,
  parseMarkSubmissionDecisionCardUpdatedInput,
  parseListSlackSubmissionThreadsResult,
  parseLoadSubmissionDecisionCardResult,
  parseLoadSlackThreadContextInput,
  parseLoadSlackThreadContextResult,
  parseRaisePendingClientChaseTasksResult,
  parseSlackOperatorTask,
  parseLoadOperatorTasksResult,
  parseCountOpenOperatorTasksResult,
  parseOperatorTaskCommandResult,
  parseSendingMemberFacetsWithClientDecisions,
  parseTriageThreadWithClientStateResult,
  parseSendingMemberFacets,
} from "../src/index.ts";

const id = "11111111-1111-4111-8111-111111111111";
const at = "2026-09-23T12:00:00.000Z",
  now = new Date(at);
const action = {
  submissionId: id,
  actionNonce: id,
  channelId: "C0SYNTH",
  teamId: "T0SYNTH",
  userId: "U0SYNTH",
};
const actor = { actorMemberId: id, actorAuthUserId: id };
const decision = {
  id,
  decision: "pass",
  externalActorId: id,
  actorName: null,
  workspaceId: "T0SYNTH",
  occurredAt: at,
  note: null,
  reasonCodes: ["too_senior"],
  reasonLabels: ["Too senior"],
  roleBrainVersionId: id,
};
const correction = {
  id,
  decision: "approve",
  memberId: id,
  memberName: "Synthetic CPL",
  note: "Client corrected their decision.",
  occurredAt: at,
};
const state = {
  submissionId: id,
  candidacyId: id,
  conversationId: id,
  roleId: id,
  companyId: id,
  companyName: "Synthetic Company",
  candidateName: "Synthetic Candidate",
  roleTitle: "Synthetic Role",
  status: "approved",
  lockVersion: 1,
  postedAt: at,
  decidedAt: at,
  cardUrl: "https://synthetic.slack.com/archives/C0SYNTH/p123",
  roleBrainVersionId: id,
  decision,
  correction,
  messages: [],
  messagesTruncated: false,
};
const task = {
  id,
  type: "client_passed",
  status: "open",
  companyId: id,
  companyName: "Synthetic Company",
  companySlug: "synthetic-company",
  hiringManagerName: null,
  roleId: id,
  roleTitle: "Synthetic Role",
  candidacyId: id,
  submissionId: id,
  candidateName: "Synthetic Candidate",
  conversationId: id,
  cardUrl: null,
  createdAt: at,
  dismissedAt: null,
  reason: "Too senior",
  postedAt: at,
  businessDays: 3,
};

describe("phase2 Slack decision boundaries", () => {
  it("retains a nullable CPL name and freezes only the offered Brain reasons", () => {
    const result = {
      schemaVersion: 1,
      outcome: "ok",
      submissionId: id,
      candidateName: "Synthetic Candidate",
      roleTitle: "Synthetic Role",
      cplFirstName: null,
      roleBrainVersionId: id,
      antiPatterns: [{ itemId: id, label: "Needs enterprise experience" }],
      externalActorId: id,
    };
    expect(parseAuthorizeSlackActionInput(action)).toEqual(action);
    expect(parseAuthorizeSlackActionResult(result)).toEqual(result);
    expect(
      parseAuthorizeSlackActionResult({ ...result, claimToken: id }),
    ).toBeNull();
    expect(
      parseAuthorizeSlackActionResult({
        ...result,
        antiPatterns: Array(5).fill(result.antiPatterns[0]),
      }),
    ).toBeNull();
    expect(
      parseAuthorizeSlackActionInput({
        ...action,
        channelId: "not a Slack channel",
      }),
    ).toBeNull();
  });
  it("retains the original Pass and separate correction without rewriting either", () => {
    expect(parseSubmissionClientState(state)).toEqual(state);
    expect(
      parseLoadSubmissionClientStateResult({
        schemaVersion: 1,
        outcome: "loaded",
        state,
      })?.outcome,
    ).toBe("loaded");
    expect(
      parseRecordSubmissionDecisionCorrectionInput({
        ...actor,
        submissionId: id,
        decision: "approve",
        noteText: "Correction",
        expectedLockVersion: 1,
        idempotencyKey: id,
        correlationId: id,
      }),
    ).not.toBeNull();
    expect(
      parseRecordSubmissionDecisionCorrectionResult({
        schemaVersion: 1,
        outcome: "recorded",
        correction,
        lockVersion: 2,
      }),
    ).toMatchObject({ correction });
    expect(
      parseRecordSubmissionDecisionCorrectionResult({
        schemaVersion: 1,
        outcome: "correction_not_supported",
      }),
    ).toEqual({ schemaVersion: 1, outcome: "correction_not_supported" });
  });
  it("preserves recorded/replayed/already-decided evidence with exact output keys", () => {
    for (const outcome of ["recorded", "replayed", "already_decided"]) {
      const result = {
        schemaVersion: 1,
        outcome,
        decision,
        feedbackEventId: id,
        suppressionId: null,
        outboxEventId: id,
      };
      expect(parseRecordSubmissionDecisionResult(result)).toEqual(result);
      expect(
        parseRecordSubmissionDecisionResult({ ...result, unexpected: true }),
      ).toBeNull();
    }
    const input = {
      ...action,
      triggerId: "synthetic.trigger",
      displayName: null,
      decision: "pass",
      reasonCodes: [],
      noteText: "Typed reason",
      correlationId: id,
    };
    expect(parseRecordSubmissionDecisionInput(input)).toEqual(input);
    expect(
      parseRecordSubmissionDecisionInput({
        ...input,
        noteText: "x".repeat(4001),
      }),
    ).toBeNull();
  });
  it.each(["channel_mismatch", "stale_reference"])(
    "keeps %s content-free",
    (outcome) => {
      expect(
        parseAuthorizeSlackActionResult({ schemaVersion: 1, outcome }),
      ).toEqual({ schemaVersion: 1, outcome });
      expect(
        parseAuthorizeSlackActionResult({
          schemaVersion: 1,
          outcome,
          candidateName: "leaked",
        }),
      ).toBeNull();
    },
  );
  it("requires exact matched thread identity and keeps unknown threads content-free", () => {
    const input = {
      providerConnectionId: id,
      channelId: "C0SYNTH",
      threadTs: "100.001",
      actorUserId: null,
    };
    expect(parseLoadSlackThreadContextInput(input)).toEqual(input);
    expect(
      parseLoadSlackThreadContextInput({ ...input, threadTs: "bad" }),
    ).toBeNull();
    const result = {
      schemaVersion: 1,
      outcome: "matched",
      submissionId: id,
      installationTeamId: "T0SYNTH",
      botUserId: "U0BOT",
      actor: null,
    };
    expect(parseLoadSlackThreadContextResult(result)).toEqual(result);
    expect(
      parseLoadSlackThreadContextResult({
        ...result,
        actor: { teamId: "T0CLIENT", displayName: "Synthetic Client" },
      }),
    ).not.toBeNull();
    expect(
      parseLoadSlackThreadContextResult({
        ...result,
        actor: { teamId: null, displayName: "Synthetic Client" },
      }),
    ).toBeNull();
    expect(
      parseLoadSlackThreadContextResult({
        schemaVersion: 1,
        outcome: "unmatched",
        actor: null,
      }),
    ).toBeNull();
    expect(
      parseLoadSlackThreadContextResult({
        schemaVersion: 1,
        outcome: "unmatched",
      }),
    ).not.toBeNull();
  });
  it("requires an immutable decision and a paired provider receipt for the exact worker read", () => {
    const result = {
      schemaVersion: 1,
      outcome: "loaded",
      submissionId: id,
      decision,
      deciderUserId: "U0SYNTH",
      cardUpdatedAt: null,
      noticeTs: null,
    };
    expect(parseLoadSubmissionDecisionCardResult(result)).toEqual(result);
    expect(
      parseLoadSubmissionDecisionCardResult({
        ...result,
        deciderUserId: undefined,
      }),
    ).toBeNull();
    expect(
      parseLoadSubmissionDecisionCardResult({ ...result, cardUpdatedAt: at }),
    ).toBeNull();
    expect(
      parseLoadSubmissionDecisionCardResult({ ...result, decision: null }),
    ).toBeNull();
    expect(
      parseLoadSubmissionDecisionCardResult({
        ...result,
        cardUpdatedAt: at,
        noticeTs: "100.002",
      }),
    ).not.toBeNull();
    expect(
      parseLoadSubmissionDecisionCardResult({
        schemaVersion: 1,
        outcome: "not_found",
        decision,
      }),
    ).toBeNull();
  });
  it("requires only the verified identity needed by each named refusal", () => {
    for (const result of [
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
        decision,
      },
    ]) {
      expect(parseAuthorizeSlackActionResult(result)).toEqual(result);
      expect(
        parseAuthorizeSlackActionResult({ ...result, actionNonce: id }),
      ).toBeNull();
      expect(
        parseAuthorizeSlackActionResult({
          schemaVersion: 1,
          outcome: result.outcome,
        }),
      ).toBeNull();
    }
  });
  it("rejects malformed decision facts, unsafe counters, links and version drift", () => {
    for (const bad of [
      { ...state, nonce: id },
      { ...state, schemaVersion: 2 },
      { ...state, lockVersion: Number.MAX_SAFE_INTEGER + 1 },
      { ...state, cardUrl: "https://slack.com.attacker.invalid/card" },
      { ...state, decision: { ...decision, reasonLabels: [] } },
      { ...state, decision: { ...decision, reasonCodes: ["unregistered"] } },
      { ...state, decision: { ...decision, decision: "approve" } },
      {
        ...state,
        decision: {
          ...decision,
          reasonCodes: [],
          reasonLabels: [],
          note: "  ",
        },
      },
    ])
      expect(parseSubmissionClientState(bad)).toBeNull();
    expect(
      parseLoadSubmissionClientStateResult({
        schemaVersion: 2,
        outcome: "loaded",
        state,
      }),
    ).toBeNull();
    expect(
      parseLoadRoleSubmissionsResult({
        schemaVersion: 1,
        outcome: "loaded",
        generatedAt: at,
        rows: [state],
        truncated: false,
        pendingCount: 0,
        oldestPendingBusinessDays: null,
      }),
    ).not.toBeNull();
  });
});

describe("thread and task boundaries", () => {
  const message = {
    providerConnectionId: id,
    channelId: "C0SYNTH",
    threadTs: "100.001",
    messageTs: "100.002",
    eventId: "EvSynthetic",
    actorTeamId: "T0SYNTH",
    actorUserId: "U0SYNTH",
    displayName: null,
    isBot: false,
    bodyText: "Synthetic message",
    attachments: [
      {
        name: "file.txt",
        mediaType: "text/plain",
        url: "https://files.slack.com/synthetic",
      },
    ],
    occurredAt: now,
    correlationId: id,
  };
  it("requires nonbot identity and accepts attachment-only content without downloading", () => {
    expect(
      parseRecordSlackThreadMessageInput({ ...message, bodyText: "" }),
    ).not.toBeNull();
    expect(
      parseRecordSlackThreadMessageInput({ ...message, actorUserId: null }),
    ).toBeNull();
    expect(
      parseRecordSlackThreadMessageInput({
        ...message,
        actorUserId: null,
        actorTeamId: null,
        isBot: true,
      }),
    ).not.toBeNull();
    expect(
      parseRecordSlackThreadMessageInput({
        ...message,
        attachments: [
          { ...message.attachments[0], url: "http://untrusted.invalid" },
        ],
      }),
    ).toBeNull();
    expect(
      parseRecordSlackThreadMessageInput({
        ...message,
        occurredAt: new Date("invalid"),
      }),
    ).toBeNull();
  });
  it("allows missing deletion text but requires edit text, and keeps late events explicit", () => {
    const revision = {
      providerConnectionId: id,
      channelId: "C0SYNTH",
      messageTs: "100.002",
      eventId: "EvEdit",
      revisionKind: "deleted",
      bodyText: null,
      attachments: [],
      occurredAt: now,
      correlationId: id,
    };
    expect(parseRecordSlackMessageRevisionInput(revision)).toEqual(revision);
    expect(
      parseRecordSlackMessageRevisionInput({
        ...revision,
        revisionKind: "edited",
      }),
    ).toBeNull();
    expect(
      parseSlackThreadWriteResult({
        schemaVersion: 1,
        outcome: "stale",
        messageId: id,
      }),
    ).not.toBeNull();
    expect(
      parseSlackThreadWriteResult({
        schemaVersion: 1,
        outcome: "unmatched",
        messageId: id,
      }),
    ).toBeNull();
    expect(
      parseMarkSubmissionDecisionCardUpdatedInput({
        submissionId: id,
        decisionId: id,
        cardMessageTs: "100.001",
        noticeTs: "100.003",
        noticeText: "Approved. Synthetic CPL will send the intro from here.",
        now,
      }),
    ).not.toBeNull();
  });
  it("bounds thread recovery and rejects duplicate identities", () => {
    const row = {
      submissionId: id,
      connectionId: id,
      channelId: "C0SYNTH",
      threadTs: "100.001",
      status: "passed",
      decision,
      cardUpdatedAt: null,
    };
    expect(
      parseListSlackSubmissionThreadsResult({ schemaVersion: 1, rows: [row] }),
    ).not.toBeNull();
    expect(
      parseListSlackSubmissionThreadsResult({
        schemaVersion: 1,
        rows: [row, row],
      }),
    ).toBeNull();
    expect(
      parseRaisePendingClientChaseTasksResult({
        schemaVersion: 1,
        raisedCount: -1,
      }),
    ).toBeNull();
  });
  it("exposes only the five task types and keeps unavailable distinct from an empty count", () => {
    expect(parseSlackOperatorTask(task)).toEqual(task);
    expect(
      parseSlackOperatorTask({
        ...task,
        hiringManagerName: "Synthetic Manager",
      })?.hiringManagerName,
    ).toBe("Synthetic Manager");
    expect(
      parseSlackOperatorTask({ ...task, hiringManagerName: undefined }),
    ).toBeNull();
    expect(
      parseSlackOperatorTask({ ...task, type: "provider_failure" }),
    ).toBeNull();
    expect(parseSlackOperatorTask({ ...task, status: "dismissed" })).toBeNull();
    expect(
      parseLoadOperatorTasksResult({
        schemaVersion: 1,
        outcome: "loaded",
        generatedAt: at,
        rows: [task],
        truncated: false,
      }),
    ).not.toBeNull();
    const newer = parseLoadOperatorTasksResult({
      schemaVersion: 1,
      outcome: "loaded",
      generatedAt: at,
      rows: [
        {
          ...task,
          id: "20000000-0000-4000-8000-000000000009",
          type: "a_future_kind",
        },
        task,
      ],
      truncated: false,
    });
    expect(
      newer?.outcome === "loaded" ? newer.rows.map((row) => row.type) : null,
    ).toEqual([task.type]);
    expect(
      parseLoadOperatorTasksResult({
        schemaVersion: 1,
        outcome: "loaded",
        generatedAt: at,
        rows: [{ ...task, type: 7 }],
        truncated: false,
      }),
    ).toBeNull();
    expect(
      parseCountOpenOperatorTasksResult({
        schemaVersion: 1,
        outcome: "loaded",
        count: 0,
      }),
    ).toEqual({ schemaVersion: 1, outcome: "loaded", count: 0 });
    expect(
      parseCountOpenOperatorTasksResult({
        schemaVersion: 1,
        outcome: "actor_forbidden",
      }),
    ).toEqual({ schemaVersion: 1, outcome: "actor_forbidden" });
    expect(
      parseCountOpenOperatorTasksResult({
        schemaVersion: 1,
        outcome: "actor_forbidden",
        count: 0,
      }),
    ).toBeNull();
    expect(
      parseOperatorTaskCommandResult({
        schemaVersion: 1,
        outcome: "restore_expired",
      }),
    ).not.toBeNull();
  });
});

describe("additive projection compatibility", () => {
  const query = { ...actor, campaignId: id, pageMembershipIds: [id] };
  const clientDelivery = {
    submissionId: id,
    conversationId: id,
    status: "passed",
    holdReason: null,
    errorCode: null,
    companyName: "Synthetic Company",
    postRequestedAt: at,
    postedAt: at,
    withdrawnAt: null,
  };
  const facet = {
    outcome: "loaded",
    schemaVersion: 2,
    companyId: id,
    roleId: id,
    campaignId: id,
    observedAt: at,
    pageMembershipIds: [id],
    members: [
      {
        membershipId: id,
        baseStatus: "enrolled",
        campaignPaused: false,
        candidateFirstName: "Synthetic",
        anyMailboxReleasable: true,
        summary: { baseStatus: "enrolled", bucket: "replied" },
        enrollment: null,
        clientDelivery,
      },
    ],
    summary: {
      unmatchedReplyCount: 0,
      pendingAttributionCount: 0,
      pendingHandoffCount: 0,
      identityConflictCount: 0,
      notSendingReason: null,
    },
  };
  it("reads v3 decision additions while the original strict reader still refuses them", () => {
    const current = {
      ...facet,
      schemaVersion: 3,
      members: facet.members.map((member) => ({
        ...member,
        clientDelivery: { ...clientDelivery, decision, correction },
      })),
    };
    expect(parseSendingMemberFacets(facet, query)).not.toBeNull();
    expect(parseSendingMemberFacets(current, query)).toBeNull();
    expect(
      parseSendingMemberFacetsWithClientDecisions(current, query)?.members[0]
        ?.clientDelivery?.decision,
    ).toEqual(decision);
    expect(
      parseSendingMemberFacetsWithClientDecisions(facet, query),
    ).toBeNull();
    expect(
      parseSendingMemberFacetsWithClientDecisions(
        {
          ...current,
          members: current.members.map((member) => ({
            ...member,
            clientDelivery: { ...member.clientDelivery, claimToken: id },
          })),
        },
        query,
      ),
    ).toBeNull();
  });
  it("requires a successful unchanged v1 Triage read and exact v2 wrapper keys", () => {
    const read = vi.fn(() => null);
    expect(
      parseTriageThreadWithClientStateResult(
        { schemaVersion: 2, outcome: "loaded", triage: {}, clientState: state },
        read,
      ),
    ).toBeNull();
    expect(read).toHaveBeenCalledWith({});
    expect(
      parseTriageThreadWithClientStateResult(
        { schemaVersion: 1, outcome: "not_found" },
        read,
      ),
    ).toBeNull();
    expect(
      parseTriageThreadWithClientStateResult(
        { schemaVersion: 2, outcome: "not_found" },
        read,
      ),
    ).toEqual({ schemaVersion: 2, outcome: "not_found" });
    expect(
      parseTriageThreadWithClientStateResult(
        { schemaVersion: 2, outcome: "not_found", clientState: null },
        read,
      ),
    ).toBeNull();
  });
});
