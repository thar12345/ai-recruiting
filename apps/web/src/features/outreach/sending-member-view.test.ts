import type { SendingMemberTriageOutcome } from "@provena/application";
import { describe, expect, it } from "vitest";

import {
  sendingEnrollmentFixture,
  sendingFacetRowFixture,
} from "@/test/members-fixture";
import { projectSendingMember } from "./sending-member-view";

const hold = (index: number, cause: string) => ({
  holdId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  cause: {
    kind: [
      "suppression",
      "manual",
      "archive",
      "mailbox_unusable",
      "mailbox_health",
      "replied_on_other_role",
      "reply_ownership_ambiguous",
    ].includes(cause)
      ? ("known" as const)
      : ("unknown" as const),
    ...(cause === "future_hold" ? { raw: cause } : { value: cause }),
  } as never,
  appliedAt: "2026-09-10T10:00:00.000Z",
});

const control = (kind: "stop" | "resume" | "halt", state = "pending") => ({
  transitionId: "00000000-0000-4000-8000-000000000099",
  kind:
    kind === "halt"
      ? ({ kind: "unknown", raw: kind } as const)
      : ({ kind: "known", value: kind } as const),
  cause: { kind: "known", value: "manual" } as const,
  state: { kind: "known", value: state } as never,
  failureCode: null,
  createdAt: "2026-09-10T10:00:00.000Z",
  settledAt: null,
  actorDisplayName: null,
});

describe("Sending member row projection", () => {
  it.each(["completed_no_response", "stopped"] as const)(
    "shows a persisted late reply without reopening historical %s execution",
    (state) => {
      const row = sendingFacetRowFixture(undefined, {
        baseStatus: "completed",
        summary: { baseStatus: "completed", bucket: "replied" },
        enrollment: sendingEnrollmentFixture({
          state: { kind: "known", value: state },
          reply: {
            messageId: "00000000-0000-4000-8000-000000000900",
            matchStatus: { kind: "known", value: "matched" },
            triageStatus: { kind: "known", value: "unread" },
            handoffState: { kind: "known", value: "pending" },
            receivedAt: "2026-09-14T11:30:00.000Z",
          },
        }),
      });
      expect(projectSendingMember(row)).toMatchObject({
        kind: "replied",
        receivedAt: "2026-09-14T11:30:00.000Z",
        triage: "pending",
        actions: { stop: false, resume: null, reassignUnavailable: false },
      });
      expect(row.enrollment?.state).toEqual({ kind: "known", value: state });
    },
  );

  it.each([
    [{ kind: "known", value: "unmatched" }, "completed"],
    [{ kind: "unknown", raw: "future_match" }, "completed"],
    [{ kind: "known", value: "manually_matched" }, "replied"],
  ] as const)(
    "requires supported late reply identity %j",
    (matchStatus, kind) => {
      const row = sendingFacetRowFixture(undefined, {
        baseStatus: "completed",
        enrollment: sendingEnrollmentFixture({
          state: { kind: "known", value: "completed_no_response" },
          reply: {
            messageId: "00000000-0000-4000-8000-000000000900",
            matchStatus,
            triageStatus: { kind: "known", value: "unread" },
            handoffState: { kind: "known", value: "pending" },
            receivedAt: "2026-09-14T11:30:00.000Z",
          },
        }),
      });
      expect(projectSendingMember(row)).toMatchObject({
        kind,
        actions: { stop: false, resume: null, reassignUnavailable: false },
      });
    },
  );

  it.each([
    [
      "no_first_name",
      {
        candidateFirstName: null,
        campaignPaused: false,
        anyMailboxReleasable: true,
      },
    ],
    [
      "campaign_paused",
      {
        candidateFirstName: "Casey",
        campaignPaused: true,
        anyMailboxReleasable: true,
      },
    ],
    [
      "no_mailbox",
      {
        candidateFirstName: "Casey",
        campaignPaused: false,
        anyMailboxReleasable: false,
      },
    ],
    [
      "allowance",
      {
        candidateFirstName: "Casey",
        campaignPaused: false,
        anyMailboxReleasable: true,
      },
    ],
  ] as const)(
    "projects queued reason %s from exact operands",
    (reason, values) => {
      expect(
        projectSendingMember(
          sendingFacetRowFixture(undefined, {
            baseStatus: "email_eligible",
            summary: { baseStatus: "email_eligible", bucket: "queued" },
            enrollment: null,
            ...values,
          }),
        ),
      ).toEqual({ kind: "queued", reason });
    },
  );

  it("offers Stop only for an active enrollment and no per-member action during a Role pause", () => {
    expect(projectSendingMember(sendingFacetRowFixture())).toMatchObject({
      kind: "in_sequence",
      campaignPaused: false,
      actions: { stop: true, resume: null, reassignUnavailable: false },
    });
    expect(
      projectSendingMember(
        sendingFacetRowFixture(undefined, {
          campaignPaused: true,
          enrollment: sendingEnrollmentFixture({ campaignPaused: true }),
        }),
      ),
    ).toMatchObject({
      kind: "in_sequence",
      campaignPaused: true,
      actions: { stop: false, resume: null, reassignUnavailable: false },
    });
  });

  it("lets campaign pause dominate pending Resume while an explicit pending Stop remains visible", () => {
    expect(
      projectSendingMember(
        sendingFacetRowFixture(undefined, {
          campaignPaused: true,
          enrollment: sendingEnrollmentFixture({
            campaignPaused: true,
            latestControl: control("resume"),
          }),
        }),
      ),
    ).toMatchObject({
      kind: "in_sequence",
      campaignPaused: true,
      actions: { stop: false, resume: null, reassignUnavailable: false },
    });
    expect(
      projectSendingMember(
        sendingFacetRowFixture(undefined, {
          campaignPaused: true,
          enrollment: sendingEnrollmentFixture({
            campaignPaused: true,
            latestControl: control("stop"),
          }),
        }),
      ),
    ).toMatchObject({ kind: "stopping" });
  });

  it("fails closed for a real halt or any unsupported latest control without leaking its raw code", () => {
    const projected = projectSendingMember(
      sendingFacetRowFixture(undefined, {
        enrollment: sendingEnrollmentFixture({
          latestControl: control("halt"),
        }),
      }),
    );
    expect(projected).toEqual({ kind: "unavailable" });
    expect(JSON.stringify(projected)).not.toContain("halt");
  });

  it("offers eligible mailbox recovery, but preserves and fences multiple holds", () => {
    const unusable = hold(1, "mailbox_unusable");
    expect(
      projectSendingMember(
        sendingFacetRowFixture(undefined, {
          enrollment: sendingEnrollmentFixture({
            state: { kind: "known", value: "paused" },
            activeHolds: [unusable],
          }),
        }),
      ),
    ).toMatchObject({
      kind: "waiting",
      reason: "mailbox_unusable",
      holdCodes: ["mailbox_unusable"],
      actions: {
        stop: true,
        resume: { disabledReason: null },
        reassignUnavailable: true,
      },
    });
    expect(
      projectSendingMember(
        sendingFacetRowFixture(undefined, {
          enrollment: sendingEnrollmentFixture({
            state: { kind: "known", value: "paused" },
            activeHolds: [unusable, hold(2, "manual")],
          }),
        }),
      ),
    ).toMatchObject({
      kind: "waiting",
      holdCodes: ["mailbox_unusable", "manual"],
      actions: {
        stop: true,
        resume: { disabledReason: "other_hold" },
        reassignUnavailable: false,
      },
    });
  });

  it("keeps mailbox-health recovery at the mailbox and reply recovery per member", () => {
    expect(
      projectSendingMember(
        sendingFacetRowFixture(undefined, {
          enrollment: sendingEnrollmentFixture({
            state: { kind: "known", value: "paused" },
            activeHolds: [hold(1, "mailbox_health")],
          }),
        }),
      ),
    ).toMatchObject({
      kind: "waiting",
      reason: "mailbox_health",
      actions: { stop: true, resume: null, reassignUnavailable: false },
    });
    expect(
      projectSendingMember(
        sendingFacetRowFixture(undefined, {
          enrollment: sendingEnrollmentFixture({
            state: { kind: "known", value: "paused" },
            activeHolds: [hold(2, "replied_on_other_role")],
            repliedOnOtherRoleTitle: "Senior SDR",
          }),
        }),
      ),
    ).toMatchObject({
      kind: "waiting",
      reason: "replied_on_other_role",
      otherRoleTitle: "Senior SDR",
      actions: {
        stop: true,
        resume: { disabledReason: null },
        reassignUnavailable: false,
      },
    });
  });

  it.each([true, undefined])(
    "requires reply review evidence before Resume (%s)",
    (reviewPending) => {
      const reviewHold = {
        ...hold(1, "reply_ownership_ambiguous"),
        ...(reviewPending === undefined ? {} : { reviewPending }),
      };
      expect(
        projectSendingMember(
          sendingFacetRowFixture(undefined, {
            enrollment: sendingEnrollmentFixture({
              state: { kind: "known", value: "paused" },
              activeHolds: [reviewHold],
            }),
          }),
        ),
      ).toMatchObject({
        kind: "waiting",
        reason: "reply_ownership_pending",
        actions: { resume: null },
      });
    },
  );

  it("permits explicit Resume after review while preserving other gates", () => {
    const reviewHold = {
      ...hold(1, "reply_ownership_ambiguous"),
      reviewPending: false,
    };
    const project = (
      extra: Parameters<typeof sendingEnrollmentFixture>[0] = {},
    ) =>
      projectSendingMember(
        sendingFacetRowFixture(undefined, {
          enrollment: sendingEnrollmentFixture({
            state: { kind: "known", value: "paused" },
            activeHolds: [reviewHold],
            ...extra,
          }),
        }),
      );
    expect(project()).toMatchObject({
      kind: "waiting",
      reason: "reply_ownership_reviewed",
      actions: { resume: { disabledReason: null } },
    });
    expect(
      project({ activeHolds: [reviewHold, hold(2, "manual")] }),
    ).toMatchObject({ actions: { resume: { disabledReason: "other_hold" } } });
    expect(
      project({ activeHolds: [reviewHold, hold(2, "replied_on_other_role")] }),
    ).toMatchObject({ actions: { resume: { disabledReason: null } } });
    expect(
      project({
        activeHolds: [
          { ...reviewHold, reviewPending: true },
          hold(2, "replied_on_other_role"),
        ],
      }),
    ).toMatchObject({ actions: { resume: null } });
    expect(project({ mailboxReleasable: false })).toMatchObject({
      actions: { resume: { disabledReason: "mailbox_not_releasable" } },
    });
    expect(project({ latestControl: control("stop") })).toMatchObject({
      actions: { resume: null },
    });
  });

  it("retains unknown states and hold codes instead of assigning a known action", () => {
    expect(
      projectSendingMember(
        sendingFacetRowFixture(undefined, {
          enrollment: sendingEnrollmentFixture({
            state: { kind: "unknown", raw: "provider_delayed" },
            activeHolds: [hold(1, "future_hold")],
          }),
        }),
      ),
    ).toMatchObject({
      kind: "unknown",
      rawCode: "provider_delayed",
      holdCodes: ["future_hold"],
      unknownCodes: ["provider_delayed", "future_hold"],
      actions: { stop: false, resume: null, reassignUnavailable: false },
    });
  });

  it("uses only persisted pending, reply and terminal evidence", () => {
    expect(
      projectSendingMember(
        sendingFacetRowFixture(undefined, {
          enrollment: sendingEnrollmentFixture({
            state: { kind: "known", value: "pending" },
            pendingAttribution: true,
          }),
        }),
      ),
    ).toMatchObject({ kind: "starting", detail: "provider_checking" });
    expect(
      projectSendingMember(
        sendingFacetRowFixture(undefined, {
          baseStatus: "completed",
          summary: { baseStatus: "completed", bucket: "replied" },
          enrollment: sendingEnrollmentFixture({
            state: { kind: "known", value: "replied" },
            reply: {
              messageId: "00000000-0000-4000-8000-000000000900",
              matchStatus: { kind: "known", value: "matched" },
              triageStatus: { kind: "known", value: "unread" },
              handoffState: { kind: "known", value: "accepted" },
              classificationState: { kind: "known", value: "labelled" },
              receivedAt: "2026-09-10T11:30:00.000Z",
            },
          }),
        }),
      ),
    ).toMatchObject({
      kind: "replied",
      receivedAt: "2026-09-10T11:30:00.000Z",
      triage: "accepted",
      outcome: null,
    });
  });

  describe("Triage outcome line", () => {
    const handledAt = "2026-09-04T15:00:00.000Z";
    function repliedWith(
      triageOutcome: SendingMemberTriageOutcome,
    ): ReturnType<typeof projectSendingMember> {
      return projectSendingMember(
        sendingFacetRowFixture(undefined, {
          baseStatus: "completed",
          summary: { baseStatus: "completed", bucket: "replied" },
          enrollment: sendingEnrollmentFixture({
            state: { kind: "known", value: "replied" },
            reply: {
              messageId: "00000000-0000-4000-8000-000000000900",
              matchStatus: { kind: "known", value: "matched" },
              triageStatus: { kind: "known", value: "handled" },
              handoffState: { kind: "known", value: "accepted" },
              classificationState: { kind: "known", value: "labelled" },
              receivedAt: "2026-09-03T11:30:00.000Z",
            },
            triageOutcome,
          }),
        }),
      );
    }
    const known = <T extends string>(value: T) =>
      ({ kind: "known", value }) as const;

    it("reads a submission and a decline, and names only a known chip", () => {
      expect(
        repliedWith({
          outcome: known("submitted"),
          handledAt,
          reasonSummary: null,
          reasonSource: null,
        }),
      ).toMatchObject({
        kind: "replied",
        outcome: { kind: "submitted", handledAt },
      });
      expect(
        repliedWith({
          outcome: known("declined"),
          handledAt,
          reasonSummary: "too_senior",
          reasonSource: known("chip"),
        }),
      ).toMatchObject({
        outcome: {
          kind: "declined",
          handledAt,
          reason: { kind: "chip", code: "too_senior" },
        },
      });
      expect(
        repliedWith({
          outcome: known("declined"),
          handledAt,
          reasonSummary: "Happy where they are.",
          reasonSource: known("text"),
        }),
      ).toMatchObject({
        outcome: { reason: { kind: "text", text: "Happy where they are" } },
      });
      expect(
        repliedWith({
          outcome: known("declined"),
          handledAt,
          reasonSummary: "Agency-only background",
          reasonSource: known("brain_item"),
        }),
      ).toMatchObject({
        outcome: { reason: { kind: "text", text: "Agency-only background" } },
      });
      expect(
        repliedWith({
          outcome: known("declined"),
          handledAt,
          reasonSummary: "retired_chip",
          reasonSource: known("chip"),
        }),
      ).toMatchObject({ outcome: { kind: "declined", reason: null } });
    });

    it.each([
      { kind: "known", value: "dismissed" },
      { kind: "unknown", raw: "withdrawn" },
    ] as const)("describes no line for %j", (outcome) => {
      expect(
        repliedWith({
          outcome,
          handledAt,
          reasonSummary: null,
          reasonSource: null,
        }),
      ).toMatchObject({ kind: "replied", outcome: null });
    });
    it("projects the confirmed Not interested decision", () => {
      expect(
        repliedWith({
          outcome: known("not_interested"),
          handledAt,
          reasonSummary: null,
          reasonSource: null,
        }),
      ).toMatchObject({ outcome: { kind: "not_interested", handledAt } });
    });
  });
});
