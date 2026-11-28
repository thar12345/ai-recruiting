// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { LinkedInControlExecutionView } from "@provena/application";
import messages from "../../../messages/en.json";
import {
  linkedInActivationContext,
  linkedInControlExecutionsView,
  linkedInEnrollmentControlItems,
  linkedInResumeAvailability,
  type LinkedInControlData,
} from "./linkedin-control-view";

const stageId = "00000000-0000-4000-8000-000000000201";
const enrollmentId = "00000000-0000-4000-8000-000000000202";
function execution(
  overrides: Partial<LinkedInControlExecutionView> = {},
): LinkedInControlExecutionView {
  return {
    executionId: "00000000-0000-4000-8000-000000000301",
    operation: "pause_campaign",
    stageId,
    enrollmentId: null,
    state: "observed_paused",
    unknownReason: null,
    operatorReason: null,
    possibleDispatchAt: null,
    acknowledgedAt: null,
    observedAt: null,
    quiescence: "unproven",
    revision: 1,
    ...overrides,
  };
}
const noSummary = {
  observedPaused: 0,
  observedInactive: 0,
  noRemoteResource: 0,
};
function project(
  executions: readonly LinkedInControlExecutionView[],
  reviewFingerprint = "fingerprint",
  extra: Readonly<{
    pendingPauseIntentCount?: number;
    summarizedStops?: typeof noSummary;
  }> = {},
) {
  return linkedInControlExecutionsView({
    executions,
    reviewFingerprint,
    pendingPauseIntentCount: extra.pendingPauseIntentCount ?? 0,
    summarizedStops: extra.summarizedStops ?? noSummary,
  });
}
function data(
  executions: readonly LinkedInControlExecutionView[],
  pauseKind: "manual_pause" | "role_archived" | null = "manual_pause",
  extra: Parameters<typeof project>[2] = {},
): LinkedInControlData {
  return {
    status: "ready",
    view: {
      generation: 5,
      enabled: pauseKind === null,
      pauseKind,
      pausedAt: pauseKind ? "2026-11-22T10:00:00.000Z" : null,
      executions: project(executions, "sha256:review", extra),
    },
  };
}

describe("HeyReach control read model", () => {
  it.each([
    ["requested", "requested"],
    ["claimed", "requested"],
    ["dispatching", "sent"],
    ["acknowledged", "acknowledged"],
    ["observed_paused", "observed_paused"],
    ["observed_inactive", "observed_inactive"],
    ["observed_contradiction", "contradiction"],
    ["no_remote_resource", "no_remote_resource"],
  ] as const)("projects %s as %s", (state, progress) => {
    expect(project([execution({ state })])).toMatchObject({
      status: "ready",
      items: [{ progress }],
    });
  });

  it("keeps unknown and operator reasons with their states only", () => {
    const view = project(
      [
        execution({
          state: "unknown",
          unknownReason: "mutation_unresolved",
        }),
        execution({
          operation: "stop_lead",
          enrollmentId,
          stageId: null,
          state: "operator_required",
          operatorReason: "participation_unresolved",
        }),
      ],
      "fingerprint",
      { pendingPauseIntentCount: 2 },
    );
    expect(view).toEqual({
      status: "ready",
      reviewFingerprint: "fingerprint",
      pendingPauseIntentCount: 2,
      summarizedStops: noSummary,
      items: [
        expect.objectContaining({
          progress: "unknown",
          unknownReason: "mutation_unresolved",
          operatorReason: null,
        }),
        expect.objectContaining({
          progress: "needs_review",
          stageId: null,
          enrollmentId,
          operatorReason: "participation_unresolved",
        }),
      ],
    });
  });

  it.each([
    ["future state", { state: "cancelled" }],
    ["future reason", { state: "unknown", unknownReason: "gone" }],
    ["unknown without reason", { state: "unknown" }],
    ["review without reason", { state: "operator_required" }],
    ["stop without enrollment", { operation: "stop_lead" }],
    ["pause with enrollment", { enrollmentId }],
    ["pause without stage", { stageId: null }],
    [
      "stageless stop that is not review",
      { operation: "stop_lead", enrollmentId, stageId: null },
    ],
  ])("fails closed on %s", (_label, overrides) => {
    expect(
      project([execution(overrides as Partial<LinkedInControlExecutionView>)]),
    ).toEqual({ status: "unavailable" });
  });

  it.each([
    ["negative pending count", { pendingPauseIntentCount: -1 }],
    ["fractional pending count", { pendingPauseIntentCount: 1.5 }],
    [
      "bad summary",
      { summarizedStops: { ...noSummary, observedInactive: Number.NaN } },
    ],
  ])("fails closed on %s", (_label, extra) => {
    expect(project([], "fingerprint", extra)).toEqual({
      status: "unavailable",
    });
  });

  it.each(["requested", "claimed"] as const)(
    "only says %s work is unsent when nothing may have been dispatched",
    (state) => {
      expect(project([execution({ state })])).toMatchObject({
        items: [{ progress: "requested" }],
      });
      expect(
        project([
          execution({ state, possibleDispatchAt: "2026-11-22T10:00:00.000Z" }),
        ]),
      ).toMatchObject({ items: [{ progress: "retrying" }] });
      expect(
        project([
          execution({ state, acknowledgedAt: "2026-11-22T10:00:01.000Z" }),
        ]),
      ).toMatchObject({ items: [{ progress: "retrying" }] });
    },
  );
});

describe("Resume availability", () => {
  it("is hidden unless a Member manually paused an activated role", () => {
    expect(linkedInResumeAvailability(data([], null))).toEqual({
      kind: "hidden",
    });
    expect(linkedInResumeAvailability(data([], "role_archived"))).toEqual({
      kind: "hidden",
    });
    expect(linkedInResumeAvailability({ status: "unavailable" })).toEqual({
      kind: "hidden",
    });
  });

  it.each([
    "requested",
    "claimed",
    "dispatching",
    "acknowledged",
    "observed_contradiction",
  ] as const)("is blocked while a pause is %s", (state) => {
    expect(
      linkedInResumeAvailability(
        data([
          execution({ state, possibleDispatchAt: "2026-11-22T10:00:00Z" }),
        ]),
      ),
    ).toEqual({ kind: "blocked", reason: "in_flight" });
    expect(linkedInResumeAvailability(data([execution({ state })]))).toEqual({
      kind: "blocked",
      reason: "in_flight",
    });
  });

  it("is blocked while a pause result is unknown", () => {
    expect(
      linkedInResumeAvailability(
        data([
          execution({ state: "unknown", unknownReason: "read_unavailable" }),
        ]),
      ),
    ).toEqual({ kind: "blocked", reason: "in_flight" });
  });

  it("is blocked while pause intents are still being prepared", () => {
    expect(
      linkedInResumeAvailability(
        data([execution()], "manual_pause", { pendingPauseIntentCount: 1 }),
      ),
    ).toEqual({ kind: "blocked", reason: "pending_intents" });
  });

  it("treats an inactive readback as a reviewable endpoint", () => {
    expect(
      linkedInResumeAvailability(
        data([execution({ state: "observed_inactive" })]),
      ),
    ).toMatchObject({
      kind: "available",
      reviewItems: [{ progress: "observed_inactive" }],
    });
  });

  it("is blocked when the HeyReach read is unavailable", () => {
    expect(
      linkedInResumeAvailability(
        data([execution({ state: "future" as never })]),
      ),
    ).toEqual({ kind: "blocked", reason: "review_unavailable" });
  });

  it("offers the read fingerprint and lists unknown and review items", () => {
    const unknownStop = execution({
      executionId: "00000000-0000-4000-8000-000000000302",
      operation: "stop_lead",
      enrollmentId,
      state: "unknown",
      unknownReason: "member_unresolved",
    });
    const reviewPause = execution({
      executionId: "00000000-0000-4000-8000-000000000303",
      state: "operator_required",
      operatorReason: "provider_rejected",
    });
    const availability = linkedInResumeAvailability(
      data([execution(), unknownStop, reviewPause], "manual_pause", {
        summarizedStops: { ...noSummary, observedInactive: 3 },
      }),
    );
    expect(availability).toMatchObject({
      kind: "available",
      generation: 5,
      reviewFingerprint: "sha256:review",
      summarizedInactiveStops: 3,
      reviewItems: [
        { executionId: unknownStop.executionId, progress: "unknown" },
        { executionId: reviewPause.executionId, progress: "needs_review" },
      ],
    });
  });

  it("shares only enrollment items with Members rows", () => {
    const stop = execution({
      executionId: "00000000-0000-4000-8000-000000000304",
      operation: "stop_lead",
      enrollmentId,
      state: "acknowledged",
    });
    expect(
      linkedInEnrollmentControlItems(data([execution(), stop])),
    ).toMatchObject([{ executionId: stop.executionId, enrollmentId }]);
    expect(linkedInEnrollmentControlItems({ status: "unavailable" })).toEqual(
      [],
    );
  });
});

describe("HeyReach control copy", () => {
  const copy = messages.Product.Outreach.linkedinControls;
  const strings = JSON.stringify([copy.remote, copy.resume]);
  it("never claims remote cancellation, a remote stop or quiescence", () => {
    expect(strings).not.toMatch(/stopped remotely|quiescen/iu);
    for (const value of Object.values(copy.remote.progress))
      if (/cancel/iu.test(value)) expect(value).toMatch(/not prove/iu);
  });
  it("never claims Resume keeps HeyReach campaigns paused", () => {
    expect(strings).not.toMatch(/remain paused/iu);
    expect(copy.resume.description).toMatch(
      /does not restart HeyReach campaigns or send anything/u,
    );
    expect(copy.resume.resumed).toMatch(/were not restarted/u);
  });
});

describe("linkedInActivationContext", () => {
  const ready = {
    status: "ready" as const,
    view: {
      currentVersionId: "00000000-0000-4000-8000-000000000301",
      reviewedVersionId: "00000000-0000-4000-8000-000000000301",
      lockVersion: "2",
      reviewedVersion: null,
      versions: [],
      hasMore: false,
      sender: {
        id: "00000000-0000-4000-8000-000000000302",
        firstName: "Sam",
        title: null,
      },
    },
  };
  it("echoes the reviewed version, sender and lock", () => {
    expect(linkedInActivationContext(ready)).toEqual({
      versionId: "00000000-0000-4000-8000-000000000301",
      senderContextId: "00000000-0000-4000-8000-000000000302",
      lockVersion: "2",
    });
  });
  it.each([
    ["an unavailable sequence", { status: "unavailable" as const }],
    [
      "an unreviewed edit",
      {
        ...ready,
        view: {
          ...ready.view,
          reviewedVersionId: "00000000-0000-4000-8000-000000000303",
        },
      },
    ],
    ["no sender", { ...ready, view: { ...ready.view, sender: null } }],
    ["no lock", { ...ready, view: { ...ready.view, lockVersion: null } }],
  ])("offers nothing for %s", (_label, sequence) => {
    expect(linkedInActivationContext(sequence)).toBeNull();
  });
});
