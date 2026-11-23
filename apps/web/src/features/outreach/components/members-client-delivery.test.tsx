vi.mock("@/features/outreach/linkedin-control-actions", () => ({
  pauseLinkedInRoleAction: vi.fn(),
  stopLinkedInEnrollmentAction: vi.fn(),
}));
import { screen } from "@testing-library/react";
import type {
  SendingMemberClientDecisionDelivery,
  SendingMemberClientDelivery,
} from "@provena/application";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";
import type { MemberView } from "../members-view-model";
import { MemberDetail, MemberStatus } from "./members-status";

const id = "00000000-0000-4000-8000-000000000001";
const delivery: SendingMemberClientDelivery = {
  submissionId: id,
  conversationId: id,
  companyName: "Warp",
  status: "pending",
  holdReason: null,
  errorCode: null,
  postRequestedAt: "2025-12-30T00:00:00Z",
  postedAt: "2025-12-30T00:00:00Z",
  withdrawnAt: null,
};
function draw(overrides: Partial<SendingMemberClientDecisionDelivery>) {
  const member: MemberView = {
    managedLinkedIn: false,
    id,
    fullName: "Alex Kim",
    title: null,
    company: null,
    otherRoleTitle: null,
    bucket: "email_eligible",
    blockedReason: null,
    detailUnavailable: null,
    findingMinutes: null,
    slowPending: false,
    failureReason: null,
    failureAttempts: 0,
    missReason: null,
    sending: { kind: "unavailable" },
    clientDelivery: { ...delivery, ...overrides },
    clientDeliveryObservedAt: "2026-01-01T00:00:00Z",
  };
  return renderWithIntl(
    <>
      <MemberStatus member={member} />
      <MemberDetail member={member} />
    </>,
  );
}
describe("Members client delivery lines", () => {
  it.each([
    [
      { status: "awaiting_delivery", holdReason: "no_channel", postedAt: null },
      "Submitted Dec 30 · waiting for Warp to join Slack.",
    ],
    [
      { status: "post_failed", postedAt: null },
      "Submitted Dec 30 · could not deliver.",
    ],
    [{}, "With Warp · 2d."],
    [
      { status: "withdrawn", withdrawnAt: "2025-12-31T00:00:00Z" },
      "Withdrawn Dec 31.",
    ],
  ] satisfies readonly [Partial<SendingMemberClientDelivery>, string][])(
    "keeps Replied and the exact Triage link for %j",
    (overrides, line) => {
      draw(overrides);
      expect(screen.getByText("Replied")).toBeVisible();
      expect(screen.getByRole("link", { name: line })).toHaveAttribute(
        "href",
        `/triage?thread=${id}`,
      );
    },
  );

  it("does not invent a Triage destination for legacy source-free rows", () => {
    draw({ conversationId: null });
    expect(screen.getByText("With Warp · 2d.")).toBeVisible();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows the effective corrected decision while keeping Replied and the Triage link", () => {
    const correction = {
      id,
      decision: "pass" as const,
      memberId: id,
      memberName: "Hayk",
      note: "Warp changed its mind.",
      occurredAt: "2025-12-31T00:00:00Z",
    };
    draw({
      decision: null,
      correction,
    });
    expect(screen.getByText("Replied")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Passed Dec 31." }),
    ).toHaveAttribute("href", `/triage?thread=${id}`);
  });

  it("uses the first Pass reason as a lower-case sentence fragment", () => {
    draw({
      decision: {
        id,
        decision: "pass",
        externalActorId: id,
        actorName: "Jane Doe",
        workspaceId: "T0SYNTH",
        occurredAt: "2025-12-31T00:00:00Z",
        note: null,
        reasonCodes: ["too_senior"],
        reasonLabels: ["Too senior"],
        roleBrainVersionId: id,
      },
      correction: null,
    });
    expect(
      screen.getByRole("link", { name: "Passed Dec 31 · too senior." }),
    ).toHaveAttribute("href", `/triage?thread=${id}`);
  });

  it("preserves acronyms in a Brain-derived Pass reason", () => {
    draw({
      decision: {
        id,
        decision: "pass",
        externalActorId: id,
        actorName: "Jane Doe",
        workspaceId: "T0SYNTH",
        occurredAt: "2025-12-31T00:00:00Z",
        note: null,
        reasonCodes: [`brain:${id}`],
        reasonLabels: ["API background missing"],
        roleBrainVersionId: id,
      },
      correction: null,
    });
    expect(
      screen.getByRole("link", {
        name: "Passed Dec 31 · API background missing.",
      }),
    ).toBeVisible();
  });
});
