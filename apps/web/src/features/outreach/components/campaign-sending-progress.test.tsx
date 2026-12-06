import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/features/outreach/resume-mailbox-sends-actions", () => ({
  idleResumeMailboxSendsActionState: { status: "idle" },
  resumeMailboxSendsAction: vi.fn(),
}));

import englishMessages from "../../../../messages/en.json";
import type { OutreachInboxView } from "../sending-view-model";
import { defaultLocale, timeZone } from "@/i18n/config";
import { formats } from "@/i18n/formats";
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
    lastStatusReadAt: "2026-09-10T12:00:00.000Z",
    mailboxHealthHalt: {
      haltedAt: "2026-09-10T11:00:00.000Z",
      reason: "bounce_rate" as const,
      waitingCandidateCount: 3,
    },
    currentEvidence: {
      generation: true,
      serializedVersion: true,
      authorizationWindow: false,
      statusReadback: true,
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
    sendingApprovalRecorded: true,
    providerCampaigns: [provider],
    mailboxes: [{ kind: "provider", value: provider }],
    aggregateState: "not_sending",
  };
}

function setupInbox(
  overrides: Partial<OutreachInboxView> = {},
): OutreachInboxView {
  return {
    id: id(8),
    origin: "client_connected",
    sendsAs: "Test Sender",
    firstName: "Test",
    lastName: "Sender",
    title: "Recruiter",
    effectiveDailyCap: 75,
    elapsedHours: null,
    email: "connected@example.com",
    hasSent: false,
    identityStatus: "verified",
    healthScore: null,
    healthSyncStale: true,
    isCampaignInbox: false,
    lastHealthSyncAt: null,
    localPart: "connected",
    providerReportedDailyCap: null,
    safeToSendAt: "2026-09-15T12:00:00.000Z",
    sendable: false,
    slowRampEnabled: false,
    timeProgress: null,
    unmet: [],
    unusableReason: "account_unavailable",
    warmupStatus: "not_started",
    ...overrides,
  };
}

const sendingCopy = englishMessages.Product.Outreach.sending;

describe("CampaignSendingProgress", () => {
  it.each([
    ["pending provider check", {}, sendingCopy.connectedInbox.unavailable],
    [
      "unconfirmed limit",
      { unusableReason: "provider_capacity_unknown" },
      sendingCopy.connectedInbox.capacityUnknown,
    ],
    [
      "paused",
      { unusableReason: "warmup_paused", warmupStatus: "paused" },
      sendingCopy.connectedInbox.paused,
    ],
    ["halted", { unusableReason: "halted" }, sendingCopy.connectedInbox.paused],
    [
      "provider failure",
      { unusableReason: "warmup_failed", warmupStatus: "failed" },
      sendingCopy.connectedInbox.failed,
    ],
    [
      "retired",
      { unusableReason: "retired", warmupStatus: "retired" },
      sendingCopy.connectedInbox.retired,
    ],
    [
      "identity pending",
      { unusableReason: null, identityStatus: "pending" },
      sendingCopy.inbox.gates.identityPending,
    ],
    [
      "identity mismatch",
      { unusableReason: null, identityStatus: "mismatch" },
      sendingCopy.inbox.gates.identityMismatch,
    ],
    [
      "ready",
      { unusableReason: null, sendable: true, warmupStatus: "ready" },
      sendingCopy.connectedInbox.readyDescription,
    ],
  ] satisfies readonly (readonly [
    string,
    Partial<OutreachInboxView>,
    string,
  ])[])(
    "shows truthful connected-inbox progress for %s without warm-up or earliest-send dates",
    (_state, overrides, description) => {
      renderWithIntl(
        <CampaignSendingProgress
          runtimeAvailable
          view={{
            ...view(),
            aggregateState: "not_launched",
            providerCampaigns: [],
            mailboxes: [{ kind: "setup", value: setupInbox(overrides) }],
          }}
        />,
      );
      expect(screen.getByText(description)).toBeVisible();
      expect(
        screen.getByRole("list", { name: sendingCopy.progress.mailboxesLabel }),
      ).not.toHaveTextContent(/warm.up|earliest send date/iu);
    },
  );

  it("preserves warm-up progress and earliest-send dates for provisioned inboxes", () => {
    renderWithIntl(
      <CampaignSendingProgress
        runtimeAvailable
        view={{
          ...view(),
          aggregateState: "not_launched",
          providerCampaigns: [],
          mailboxes: [
            { kind: "setup", value: setupInbox({ origin: "provisioned" }) },
          ],
        }}
      />,
    );
    expect(
      screen.getByText(
        sendingCopy.progress.setup.replace(
          "{state}",
          sendingCopy.progress.setupStates.not_started,
        ),
      ),
    ).toBeVisible();
    expect(screen.getByText(/earliest send date/iu)).toBeVisible();
  });

  it("explains why a recorded launch cannot admit new sending without approval", () => {
    renderWithIntl(
      <CampaignSendingProgress
        runtimeAvailable
        view={{
          ...view(),
          sendingApprovalRecorded: false,
          aggregateState: "approval_required",
        }}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Sending approval required",
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "New sending work is blocked.",
    );
  });

  it("explains pending copy and sending configuration without exposing machine state labels", () => {
    const initial = view();
    const provider = {
      ...initial.providerCampaigns[0]!,
      mailboxHealthHalt: null,
      launchState: known("created" as const),
      latestTransition: {
        ...initial.providerCampaigns[0]!.latestTransition!,
        step: known("configure_day" as const),
        state: known("pending" as const),
      },
    };
    renderWithIntl(
      <CampaignSendingProgress
        view={{
          ...initial,
          aggregateState: "launching",
          providerCampaigns: [provider],
          mailboxes: [{ kind: "provider", value: provider }],
        }}
        runtimeAvailable={false}
      />,
    );
    expect(
      screen.getByText("Today's sending limits · Waiting to start"),
    ).toBeVisible();
    expect(screen.getByText("Campaign created")).toBeVisible();
    expect(screen.queryByText(/configure_day/u)).not.toBeInTheDocument();
  });

  it("does not call a mailbox Live when its stored authorization is stale", () => {
    const initial = view();
    const provider = {
      ...initial.providerCampaigns[0]!,
      mailboxHealthHalt: null,
      launchState: known("live" as const),
      desiredState: known("active" as const),
      observedState: known("active" as const),
      authorization: {
        ...initial.providerCampaigns[0]!.authorization,
        state: known("confirmed" as const),
      },
      currentEvidence: {
        generation: true,
        serializedVersion: true,
        authorizationWindow: false,
        statusReadback: true,
      },
    };
    renderWithIntl(
      <CampaignSendingProgress
        view={{
          ...initial,
          aggregateState: "launching",
          providerCampaigns: [provider],
          mailboxes: [{ kind: "provider", value: provider }],
        }}
        runtimeAvailable={false}
      />,
    );
    expect(screen.getByText("Waiting for confirmation")).toBeVisible();
    expect(screen.queryByText(/^live$/iu)).not.toBeInTheDocument();
  });

  it.each(["paused", "stopped"] as const)(
    "does not confirm %s from an older provider generation",
    (state) => {
      const initial = view();
      const provider = {
        ...initial.providerCampaigns[0]!,
        mailboxHealthHalt: null,
        launchState: known(state),
        desiredState: known(state),
        observedState: known(state),
        currentEvidence: {
          ...initial.providerCampaigns[0]!.currentEvidence,
          generation: false,
        },
      };
      renderWithIntl(
        <CampaignSendingProgress
          view={{
            ...initial,
            aggregateState: "pausing",
            providerCampaigns: [provider],
            mailboxes: [{ kind: "provider", value: provider }],
          }}
          runtimeAvailable={false}
        />,
      );
      expect(screen.getByText("Waiting for confirmation")).toBeVisible();
      expect(
        screen.queryByText(state === "paused" ? "Paused" : "Stopped"),
      ).not.toBeInTheDocument();
    },
  );

  function archivedView(
    providers: readonly CampaignSendingStateView["providerCampaigns"][number][],
  ): CampaignSendingStateView {
    const initial = view();
    return {
      ...initial,
      campaignStatus: known("archived" as const),
      aggregateState: "pausing",
      providerCampaigns: providers,
      mailboxes: providers.map((value) => ({ kind: "provider", value })),
    };
  }

  function completedAfterPause(
    overrides: Partial<CampaignSendingStateView["providerCampaigns"][number]>,
  ) {
    const initial = view().providerCampaigns[0]!;
    return {
      ...initial,
      mailboxHealthHalt: null,
      launchState: known("live" as const),
      desiredState: known("paused" as const),
      observedGeneration: 1,
      observedState: known("stopped" as const),
      lastReconciledAt: "2026-09-10T12:00:00.000Z",
      lastStatusReadAt: "2026-09-10T12:00:00.000Z",
      currentEvidence: {
        ...initial.currentEvidence,
        generation: false,
        statusReadback: true,
      },
      latestTransition: {
        ...initial.latestTransition!,
        kind: known("pause" as const),
        state: known("pending" as const),
        createdAt: "2026-09-10T11:55:00.000Z",
        settledAt: null,
      },
      ...overrides,
    };
  }

  it("names an archived mailbox's Instantly Paused or Completed readback instead of waiting", () => {
    const initial = view().providerCampaigns[0]!;
    const paused = {
      ...initial,
      id: id(11),
      sendingInboxId: id(12),
      mailboxEmail: "paused@example.com",
      mailboxHealthHalt: null,
      launchState: known("live" as const),
      latestTransition: null,
    };
    const completed = completedAfterPause({
      id: id(13),
      sendingInboxId: id(14),
      mailboxEmail: "completed@example.com",
    });
    renderWithIntl(
      <CampaignSendingProgress
        view={archivedView([paused, completed])}
        runtimeAvailable={false}
        readOnly
      />,
    );
    const mailboxes = screen.getByRole("list", {
      name: sendingCopy.progress.mailboxesLabel,
    });
    expect(
      screen.getByText("paused@example.com").closest("li"),
    ).toHaveTextContent(sendingCopy.progress.launchStates.paused);
    expect(
      screen.getByText("completed@example.com").closest("li"),
    ).toHaveTextContent(sendingCopy.progress.completed);
    expect(mailboxes).not.toHaveTextContent(
      sendingCopy.progress.waitingForConfirmation,
    );
  });

  it.each([
    [
      "Instantly reads it Active",
      completedAfterPause({
        observedState: known("active" as const),
        latestTransition: null,
        currentEvidence: {
          ...view().providerCampaigns[0]!.currentEvidence,
          generation: true,
        },
        observedGeneration: 2,
      }),
    ],
    [
      "Instantly has not been read back since the newest pause",
      completedAfterPause({
        currentEvidence: {
          ...view().providerCampaigns[0]!.currentEvidence,
          generation: false,
          statusReadback: false,
        },
      }),
    ],
  ])(
    "keeps an archived mailbox waiting for confirmation when %s",
    (_label, provider) => {
      renderWithIntl(
        <CampaignSendingProgress
          view={archivedView([provider])}
          runtimeAvailable={false}
          readOnly
        />,
      );
      expect(
        screen.getByText(sendingCopy.progress.waitingForConfirmation),
      ).toBeVisible();
      expect(
        screen.queryByText(sendingCopy.progress.completed),
      ).not.toBeInTheDocument();
    },
  );

  it("keeps an archived Paused mailbox waiting until Instantly is read back at its generation", () => {
    const initial = view().providerCampaigns[0]!;
    const paused = {
      ...initial,
      mailboxHealthHalt: null,
      launchState: known("paused" as const),
      desiredState: known("paused" as const),
      observedState: known("paused" as const),
      currentEvidence: {
        ...initial.currentEvidence,
        generation: true,
        statusReadback: false,
      },
    };
    renderWithIntl(
      <CampaignSendingProgress
        view={archivedView([paused])}
        runtimeAvailable={false}
        readOnly
      />,
    );
    const mailboxes = screen.getByRole("list", {
      name: sendingCopy.progress.mailboxesLabel,
    });
    expect(
      within(mailboxes).getByText(sendingCopy.progress.waitingForConfirmation),
    ).toBeVisible();
    expect(
      within(mailboxes).queryByText(sendingCopy.progress.launchStates.paused),
    ).not.toBeInTheDocument();
  });

  it("shows when Instantly last reported a status, not a later failed read, once an archived stop lapses", () => {
    const initial = view().providerCampaigns[0]!;
    const lapsed = {
      ...initial,
      mailboxHealthHalt: null,
      launchState: known("paused" as const),
      desiredState: known("paused" as const),
      observedState: known("paused" as const),
      lastStatusReadAt: "2026-09-08T09:00:00.000Z",
      lastReconciledAt: "2026-09-10T12:00:00.000Z",
      currentEvidence: {
        ...initial.currentEvidence,
        generation: true,
        statusReadback: false,
      },
      latestTransition: null,
    };
    const shortDateTime = (value: string) =>
      new Intl.DateTimeFormat(defaultLocale, {
        ...formats.dateTime.shortDateTime,
        timeZone,
      }).format(new Date(value));
    const { rerender } = renderWithIntl(
      <CampaignSendingProgress
        view={archivedView([lapsed])}
        runtimeAvailable={false}
        readOnly
      />,
    );
    const mailbox = () =>
      screen.getByText(lapsed.mailboxEmail).closest("li") as HTMLElement;
    expect(
      within(mailbox()).getByText(sendingCopy.progress.waitingForConfirmation),
    ).toBeVisible();
    expect(
      within(mailbox()).getByText(
        sendingCopy.progress.statusReadAt.replace(
          "{date}",
          shortDateTime(lapsed.lastStatusReadAt),
        ),
      ),
    ).toBeVisible();
    expect(mailbox()).not.toHaveTextContent(
      shortDateTime(lapsed.lastReconciledAt),
    );

    rerender(
      <CampaignSendingProgress
        view={archivedView([{ ...lapsed, lastStatusReadAt: null }])}
        runtimeAvailable={false}
        readOnly
      />,
    );
    expect(
      within(mailbox()).getByText(sendingCopy.progress.statusNotRead),
    ).toBeVisible();
    expect(mailbox()).not.toHaveTextContent(
      shortDateTime(lapsed.lastReconciledAt),
    );

    rerender(
      <CampaignSendingProgress
        view={{
          ...view(),
          providerCampaigns: [lapsed],
          mailboxes: [{ kind: "provider", value: lapsed }],
        }}
        runtimeAvailable={false}
        readOnly
      />,
    );
    expect(
      within(mailbox()).getByText(
        sendingCopy.progress.checkedAt.replace(
          "{date}",
          shortDateTime(lapsed.lastReconciledAt),
        ),
      ),
    ).toBeVisible();
  });

  it("shows an earlier failed step calmly once an archived mailbox's stop is confirmed", () => {
    const failedPause = {
      ...view().providerCampaigns[0]!.latestTransition!,
      kind: known("pause" as const),
      state: known("failed" as const),
      failureCode: "provider_rejected",
      createdAt: "2026-09-10T11:55:00.000Z",
      settledAt: "2026-09-10T11:56:00.000Z",
    };
    const provider = completedAfterPause({ latestTransition: failedPause });
    const { rerender } = renderWithIntl(
      <CampaignSendingProgress
        view={archivedView([provider])}
        runtimeAvailable={false}
        readOnly
      />,
    );
    const mailboxes = screen.getByRole("list", {
      name: sendingCopy.progress.mailboxesLabel,
    });
    expect(within(mailboxes).queryByRole("alert")).not.toBeInTheDocument();
    expect(
      within(mailboxes).getByText(
        sendingCopy.progress.archivedFailure.replace(
          "{code}",
          "provider_rejected",
        ),
      ),
    ).toBeVisible();
    const badge = within(mailboxes).getByText(sendingCopy.progress.completed);
    expect(badge).toHaveAttribute("data-variant", "outline");
    expect(mailboxes).not.toHaveTextContent(
      sendingCopy.progress.transitionStates.failed,
    );

    rerender(
      <CampaignSendingProgress
        view={archivedView([
          completedAfterPause({
            latestTransition: failedPause,
            currentEvidence: {
              ...view().providerCampaigns[0]!.currentEvidence,
              generation: false,
              statusReadback: false,
            },
          }),
        ])}
        runtimeAvailable={false}
        readOnly
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("provider_rejected");
  });

  it("does not read Completed as a stop for a campaign that is not archived", () => {
    const provider = completedAfterPause({});
    renderWithIntl(
      <CampaignSendingProgress
        view={{
          ...archivedView([provider]),
          campaignStatus: known("launched" as const),
          aggregateState: "pausing",
        }}
        runtimeAvailable={false}
      />,
    );
    expect(
      screen.getByText(sendingCopy.progress.waitingForConfirmation),
    ).toBeVisible();
  });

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
