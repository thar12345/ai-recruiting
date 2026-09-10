import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/features/outreach/resume-mailbox-sends-actions", () => ({
  idleResumeMailboxSendsActionState: { status: "idle" },
  resumeMailboxSendsAction: vi.fn(),
}));

import { renderWithIntl } from "@/test/render-with-intl";
import type { CampaignSendingStateView } from "../campaign-sending-state-view-model";
import { CampaignSendingProgress } from "./campaign-sending-progress";

const id = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const known = <T extends string>(value: T) => ({
  kind: "known" as const,
  value,
});

function view(): CampaignSendingStateView {
  const provider = {
    id: id(1),
    sendingInboxId: id(2),
    mailboxEmail: "health@example.com",
    launchState: known("paused" as const),
    serializedVersion: { id: id(3), number: 1 },
    desiredGeneration: 2,
    desiredState: known("paused" as const),
    observedGeneration: 2,
    observedState: known("paused" as const),
    lastReconciledAt: "2026-09-10T12:00:00.000Z",
    mailboxHealthHalt: {
      haltedAt: "2026-09-10T11:00:00.000Z",
      reason: "bounce_rate" as const,
      waitingCandidateCount: 3,
    },
    currentEvidence: {
      generation: true,
      serializedVersion: true,
      authorizationWindow: false,
    },
    authorization: {
      state: known("unverified" as const),
      ledgerDay: null,
      transitionId: null,
      confirmedDailyLimit: null,
      windowStartAt: null,
      windowEndAt: null,
      confirmedAt: null,
    },
    latestTransition: {
      id: id(4),
      kind: known("halt" as const),
      step: known("pause" as const),
      state: known("done" as const),
      failureCode: null,
      desiredGeneration: 2,
      createdAt: "2026-09-10T11:00:00.000Z",
      settledAt: "2026-09-10T11:01:00.000Z",
    },
  };
  return {
    roleId: id(5),
    campaignId: id(6),
    campaignStatus: known("launched" as const),
    currentVersionId: id(3),
    launchedVersionId: id(3),
    observedAt: "2026-09-10T12:00:00.000Z",
    providerCampaigns: [provider],
    mailboxes: [{ kind: "provider", value: provider }],
    aggregateState: "not_sending",
  };
}

describe("CampaignSendingProgress", () => {
  it("shows mailbox health halt truth and a keyboard-reachable disabled reason", () => {
    renderWithIntl(
      <CampaignSendingProgress view={view()} runtimeAvailable={false} />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Mailbox paused for sending health",
    );
    const control = screen.getByRole("button", { name: "Resume sends" });
    expect(control).toHaveAttribute("aria-disabled", "true");
    expect(control).toHaveAccessibleDescription(
      /unavailable until the sending runtime is deployed/u,
    );
  });

  it("announces unknown provider evidence assertively", () => {
    renderWithIntl(
      <CampaignSendingProgress
        view={{ ...view(), aggregateState: "unknown" }}
        runtimeAvailable={false}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Provider state needs confirmation",
    );
  });
});
