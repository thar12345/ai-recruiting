import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { createTranslator } from "next-intl";

const emptyMemberCounts = Object.freeze({
  pending: 0,
  eligible: 0,
  linkedinOnly: 0,
  blocked: 0,
  enrolled: 0,
  completed: 0,
});

const mocks = vi.hoisted(() => ({
  addRoleSendingMailboxAction: vi.fn(),
  checkSendingDomainAction: vi.fn(),
  loadSendingDomainSuggestions: vi.fn(),
  launchCampaignAction: vi.fn(),
  retireRoleSendingAction: vi.fn(),
  setupRoleSendingAction: vi.fn(),
  updateSendingInboxIdentityAction: vi.fn(),
}));
const navigation = vi.hoisted(() => ({
  router: { refresh: vi.fn() },
}));

vi.mock("../client-mailbox-actions", () => ({
  createClientMailboxInvitationAction: vi.fn(),
  mutateClientMailboxAction: vi.fn(),
  loadClientMailboxRemediationAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => navigation.router,
}));

// The Launch card reaches the pause and resume Server Actions, whose module is
// `server-only`. Mocking it keeps this file about what the cards show.
const reviewActions = vi.hoisted(() => ({
  pauseCampaignAction: vi.fn(),
  resumeCampaignAction: vi.fn(),
  setCampaignClientReviewAction: vi.fn(),
}));

vi.mock("@/features/outreach/campaign-review-actions", () => reviewActions);

vi.mock("@/features/outreach/resume-mailbox-sends-actions", () => ({
  idleResumeMailboxSendsActionState: { status: "idle" },
  resumeMailboxSendsAction: vi.fn(),
}));

vi.mock("@/features/outreach/sending-actions", () => ({
  addRoleSendingMailboxAction: mocks.addRoleSendingMailboxAction,
  checkSendingDomainAction: mocks.checkSendingDomainAction,
  launchCampaignAction: mocks.launchCampaignAction,
  retireRoleSendingAction: mocks.retireRoleSendingAction,
  setupRoleSendingAction: mocks.setupRoleSendingAction,
  updateSendingInboxIdentityAction: mocks.updateSendingInboxIdentityAction,
}));

vi.mock("@/features/outreach/sending-domain-suggestions", () => ({
  loadSendingDomainSuggestions: mocks.loadSendingDomainSuggestions,
}));

vi.mock("../company-sending-actions", () => ({
  loadCompanySendingDomainsAction: vi
    .fn()
    .mockResolvedValue({ status: "ready", roleLockVersion: "0", domains: [] }),
  reuseCompanySendingDomainAction: vi.fn(),
}));

import { renderWithIntl } from "@/test/render-with-intl";
import englishMessages from "../../../../messages/en.json";

const sendingCopy = englishMessages.Product.Outreach.sending;
const launchGateCopy = createTranslator({
  locale: "en",
  messages: englishMessages,
  namespace: "Product.Outreach.sending.launch.gates",
});

import { LaunchCard } from "./launch-card";
import {
  SendingSetupCard,
  SendingSetupMissingRoleCard,
  SendingSetupUnavailableCard,
} from "./sending-setup-card";
import { SetupSendingDialog } from "./setup-sending-dialog";
import { AddMailboxDialog } from "./add-mailbox-dialog";
import type {
  OutreachInboxView,
  OutreachSendingView,
} from "@/features/outreach/sending-view-model";
import {
  toCampaignSendingStateView,
  type CampaignSendingStateView,
} from "@/features/outreach/campaign-sending-state-view-model";
import type { CampaignControlTarget } from "@/features/outreach/sequence-view-model";

const now = new Date("2026-09-04T12:00:00.000Z");

function isoHoursBefore(hours: number): string {
  return new Date(now.getTime() - hours * 3_600_000).toISOString();
}

function inbox(overrides: Partial<OutreachInboxView> = {}): OutreachInboxView {
  return Object.freeze({
    origin: "provisioned",
    effectiveDailyCap: 15,
    elapsedHours: 500,
    email: "sarah@warpcareers.com",
    firstName: "Sarah",
    hasSent: false,
    identityStatus: "verified",
    healthScore: 96,
    healthSyncStale: false,
    id: "11111111-1111-4111-8111-111111111111",
    isCampaignInbox: true,
    lastHealthSyncAt: isoHoursBefore(0.1),
    lastName: "Chen",
    localPart: "sarah",
    providerReportedDailyCap: null,
    safeToSendAt: isoHoursBefore(404),
    sendable: true,
    sendsAs: "Sarah Chen",
    title: "Head of Talent",
    slowRampEnabled: true,
    timeProgress: 1,
    unmet: [],
    unusableReason: null,
    warmupStatus: "ready",
    ...overrides,
  });
}

function notStartedInbox(
  overrides: Partial<OutreachInboxView> = {},
): OutreachInboxView {
  return inbox({
    elapsedHours: null,
    healthScore: null,
    lastHealthSyncAt: null,
    safeToSendAt: null,
    sendable: false,
    timeProgress: null,
    unmet: Object.freeze(["not_started"] as const),
    warmupStatus: "not_started",
    ...overrides,
  });
}

function domain(
  overrides: Partial<NonNullable<OutreachSendingView["domain"]>> = {},
): NonNullable<OutreachSendingView["domain"]> {
  return Object.freeze({
    failure: null,
    failureCode: null,
    forwardingDomain: "warp.example.test",
    name: "warpcareers.com",
    orderedAt: isoHoursBefore(600),
    provisioningStartedAt: isoHoursBefore(590),
    status: "ready",
    ...overrides,
  });
}

function badgeNamed(text: string): HTMLElement {
  const badge = screen.getByText(text).closest("[data-slot='badge']");
  if (!(badge instanceof HTMLElement)) {
    throw new Error(`No badge reads ${text}.`);
  }
  return badge;
}

function view(
  overrides: Partial<OutreachSendingView> = {},
): OutreachSendingView {
  return Object.freeze({
    campaignId: "33333333-3333-4333-8333-333333333333",
    campaignInboxId: "11111111-1111-4111-8111-111111111111",
    campaignLockVersion: "0",
    companyName: "Warp",
    companyPrimaryDomain: "warp.example.test",
    domain: domain(),
    generatedAt: now.toISOString(),
    hiringManagerName: "Sarah Chen",
    inboxes: Object.freeze([inbox()]),
    launchGates: Object.freeze(["client_review", "published_members"] as const),
    minimumHealthScore: 90,
    minimumWarmupHours: 96,
    proposedDomainName: "warpcareers.com",
    proposedInboxLocalParts: Object.freeze([] as const),
    proposedFirstName: "Sarah",
    proposedLastName: "Chen",
    unusableRecipientNameCount: 0,
    memberCounts: emptyMemberCounts,
    roleId: "66666666-6666-4666-8666-666666666666",
    sendingCapacity: 15,
    state: "ready",
    summaryLine: Object.freeze({
      capacity: 15,
      kind: "ready",
      mailboxCount: 1,
    }),
    ...overrides,
  });
}

function control(
  overrides: Partial<CampaignControlTarget> = {},
): CampaignControlTarget {
  return Object.freeze({
    campaignId: "33333333-3333-4333-8333-333333333333",
    lockVersion: "0",
    roleId: "66666666-6666-4666-8666-666666666666",
    versionId: "44444444-4444-4444-8444-444444444444",
    ...overrides,
  });
}

const known = <T extends string>(value: T) => ({
  kind: "known" as const,
  value,
});

function pauseProgress(
  aggregateState: "paused" | "pausing" | "waiting_for_evidence",
): CampaignSendingStateView {
  const confirmed = aggregateState === "paused";
  const provider = {
    id: "77777777-7777-4777-8777-777777777777",
    sendingInboxId: "11111111-1111-4111-8111-111111111111",
    mailboxEmail: "sarah@warpcareers.com",
    launchState: known(confirmed ? "paused" : "pausing"),
    serializedVersion: {
      id: "44444444-4444-4444-8444-444444444444",
      number: 1,
    },
    desiredGeneration: 2,
    desiredState: known("paused"),
    observedGeneration: confirmed ? 2 : 1,
    observedState: known(confirmed ? "paused" : "active"),
    lastReconciledAt: now.toISOString(),
    lastStatusReadAt: now.toISOString(),
    mailboxHealthHalt: null,
    currentEvidence: {
      generation: confirmed,
      serializedVersion: true,
      authorizationWindow: false,
      statusReadback: confirmed,
    },
    authorization: {
      state: known("blocked"),
      ledgerDay: null,
      transitionId: null,
      confirmedDailyLimit: null,
      windowStartAt: null,
      windowEndAt: null,
      confirmedAt: null,
    },
    latestTransition: {
      id: "88888888-8888-4888-8888-888888888888",
      kind: known("pause"),
      step: known("pause"),
      state: known(
        aggregateState === "waiting_for_evidence"
          ? "ambiguous"
          : confirmed
            ? "done"
            : "running",
      ),
      failureCode: null,
      desiredGeneration: 2,
      createdAt: now.toISOString(),
      settledAt: confirmed ? now.toISOString() : null,
    },
  };
  return {
    roleId: "66666666-6666-4666-8666-666666666666",
    campaignId: "33333333-3333-4333-8333-333333333333",
    campaignStatus: known("paused"),
    currentVersionId: "44444444-4444-4444-8444-444444444444",
    launchedVersionId: "44444444-4444-4444-8444-444444444444",
    observedAt: now.toISOString(),
    sendingApprovalRecorded: true,
    aggregateState,
    providerCampaigns: [provider],
    mailboxes: [{ kind: "provider", value: provider }],
  };
}

function descriptionText(): string {
  const description = document.querySelector("[data-slot='card-description']");
  if (!(description instanceof HTMLElement)) {
    throw new Error("The card has no description.");
  }
  return description.textContent ?? "";
}

describe("SendingSetupCard", () => {
  beforeEach(() => {
    mocks.setupRoleSendingAction.mockReset();
    navigation.router.refresh.mockReset();
  });

  it("refreshes while provider-backed setup can still advance", () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    renderWithIntl(
      <SendingSetupCard
        view={view({
          domain: domain({ status: "warming" }),
          state: "warming",
          summaryLine: Object.freeze({ firstReadyAt: null, kind: "warming" }),
        })}
      />,
    );

    act(() => vi.advanceTimersByTime(20_000));
    expect(navigation.router.refresh).toHaveBeenCalledTimes(2);
  });

  it.each(["no_domain", "no_inbox", "order_failed"] as const)(
    "refreshes pending connected inbox health in the %s state",
    (state) => {
      vi.useFakeTimers();
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const rendered = renderWithIntl(
        <SendingSetupCard
          view={view({
            domain:
              state === "no_domain"
                ? null
                : domain({
                    status: state === "order_failed" ? "failed" : "ready",
                  }),
            state,
            summaryLine:
              state === "no_domain"
                ? null
                : { kind: "needs_attention", reason: "no_inbox" },
            inboxes: [
              inbox({
                origin: "client_connected",
                sendable: false,
                unusableReason: "account_unavailable",
              }),
            ],
          })}
        />,
      );
      act(() => vi.advanceTimersByTime(20_000));
      expect(navigation.router.refresh).toHaveBeenCalledTimes(2);

      rendered.rerender(
        <SendingSetupCard
          view={view({
            domain: null,
            state: "ready",
            summaryLine: null,
            inboxes: [inbox({ origin: "client_connected", sendable: true })],
          })}
        />,
      );
      act(() => vi.advanceTimersByTime(59_000));
      expect(navigation.router.refresh).toHaveBeenCalledTimes(2);
      act(() => vi.advanceTimersByTime(1_000));
      expect(navigation.router.refresh).toHaveBeenCalledTimes(3);
    },
  );

  it("pauses background refreshes while hidden and refreshes on return", () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    onTestFinished(() => visibility.mockRestore());
    renderWithIntl(
      <SendingSetupCard
        view={view({
          domain: domain({ status: "provisioning" }),
          state: "provisioning",
          summaryLine: Object.freeze({ kind: "provisioning" }),
        })}
      />,
    );

    act(() => vi.advanceTimersByTime(20_000));
    expect(navigation.router.refresh).not.toHaveBeenCalled();

    visibility.mockReturnValue("visible");
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(navigation.router.refresh).toHaveBeenCalledOnce();
  });

  it("pauses background refreshes behind an open dialog or sheet", () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    renderWithIntl(
      <SendingSetupCard
        view={view({
          domain: domain({ status: "warming" }),
          state: "warming",
          summaryLine: Object.freeze({ firstReadyAt: null, kind: "warming" }),
        })}
      />,
    );
    const overlay = document.createElement("div");
    overlay.setAttribute("role", "dialog");
    document.body.append(overlay);
    onTestFinished(() => overlay.remove());

    act(() => vi.advanceTimersByTime(20_000));
    expect(navigation.router.refresh).not.toHaveBeenCalled();
    overlay.remove();
    act(() => vi.advanceTimersByTime(10_000));
    expect(navigation.router.refresh).toHaveBeenCalledOnce();
  });

  it("slows automatic refreshes after reaching a stable state", () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const rendered = renderWithIntl(
      <SendingSetupCard
        view={view({
          domain: domain({ status: "warming" }),
          state: "warming",
          summaryLine: Object.freeze({ firstReadyAt: null, kind: "warming" }),
        })}
      />,
    );
    act(() => vi.advanceTimersByTime(10_000));
    expect(navigation.router.refresh).toHaveBeenCalledOnce();

    rendered.rerender(<SendingSetupCard view={view()} />);
    act(() => vi.advanceTimersByTime(59_000));
    expect(navigation.router.refresh).toHaveBeenCalledOnce();
    act(() => vi.advanceTimersByTime(1_000));
    expect(navigation.router.refresh).toHaveBeenCalledTimes(2);
  });

  it.each(["dirty", "mutation"] as const)(
    "does not refresh behind %s sequence work",
    (blocker) => {
      vi.useFakeTimers();
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const rendered = renderWithIntl(
        <>
          <form
            data-outreach-dirty={blocker === "dirty"}
            data-outreach-mutation
            aria-busy={blocker === "mutation"}
          />
          <SendingSetupCard view={view({ state: "live" })} />
        </>,
      );
      act(() => vi.advanceTimersByTime(60_000));
      expect(navigation.router.refresh).not.toHaveBeenCalled();
      rendered.rerender(<SendingSetupCard view={view({ state: "live" })} />);
      act(() => vi.advanceTimersByTime(60_000));
      expect(navigation.router.refresh).toHaveBeenCalledOnce();
    },
  );

  it.each(["ready", "published", "live", "paused"] as const)(
    "refreshes the %s state when a hidden tab becomes visible",
    (state) => {
      vi.useFakeTimers();
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const visibility = vi
        .spyOn(document, "visibilityState", "get")
        .mockReturnValue("hidden");
      onTestFinished(() => visibility.mockRestore());
      renderWithIntl(<SendingSetupCard view={view({ state })} />);

      act(() => vi.advanceTimersByTime(120_000));
      expect(navigation.router.refresh).not.toHaveBeenCalled();
      visibility.mockReturnValue("visible");
      act(() => document.dispatchEvent(new Event("visibilitychange")));
      expect(navigation.router.refresh).toHaveBeenCalledOnce();
    },
  );

  it.each(["no_domain", "order_failed", "no_inbox", "stopped"] as const)(
    "does not poll the %s state without an asynchronous path forward",
    (state) => {
      vi.useFakeTimers();
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const stateView =
        state === "no_domain"
          ? view({ domain: null, state, summaryLine: null })
          : view({ state });
      renderWithIntl(<SendingSetupCard view={stateView} />);

      act(() => vi.advanceTimersByTime(120_000));
      expect(navigation.router.refresh).not.toHaveBeenCalled();
    },
  );

  it("bounds automatic refreshes and leaves a manual recovery", () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    renderWithIntl(
      <SendingSetupCard
        view={view({
          domain: domain({ status: "warming" }),
          state: "warming",
          summaryLine: Object.freeze({ firstReadyAt: null, kind: "warming" }),
        })}
      />,
    );

    act(() => vi.advanceTimersByTime(310_000));
    expect(navigation.router.refresh).toHaveBeenCalledTimes(30);
    expect(
      screen.getByRole("button", { name: "Refresh sending setup" }),
    ).toBeVisible();

    fireEvent.click(
      screen.getByRole("button", { name: "Refresh sending setup" }),
    );
    expect(navigation.router.refresh).toHaveBeenCalledTimes(31);
  });

  it("offers the setup flow when no domain has been ordered", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          campaignId: null,
          campaignInboxId: null,
          campaignLockVersion: null,
          domain: null,
          inboxes: Object.freeze([]),
          sendingCapacity: null,
          state: "no_domain",
          summaryLine: null,
        })}
      />,
    );

    expect(screen.getByRole("button", { name: "Setup Sending" })).toBeEnabled();
    expect(
      screen.getByText(
        sendingCopy.noDomainDescription.replace("{company}", "Warp"),
      ),
    ).toBeVisible();
  });

  // Every mailbox is a person. One identity for the whole Role would put one
  // person's name on another's address, so the card names each of them.
  it("names the person behind every mailbox", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox({ sendable: false, warmupStatus: "warming" }),
            inbox({
              email: "priya@warpcareers.com",
              id: "77777777-7777-4777-8777-777777777777",
              isCampaignInbox: false,
              localPart: "priya",
              sendable: false,
              sendsAs: "Priya Raman",
              title: "Recruiting Lead",
              warmupStatus: "warming",
            }),
          ]),
          sendingCapacity: null,
          state: "warming",
          summaryLine: Object.freeze({ firstReadyAt: null, kind: "warming" }),
        })}
      />,
    );

    // The title reads beside the name, because the two together are what the
    // composed closing puts in front of a candidate.
    expect(screen.getByText("Sarah Chen · Head of Talent")).toBeVisible();
    expect(screen.getByText("sarah@warpcareers.com")).toBeVisible();
    expect(screen.getByText("Priya Raman · Recruiting Lead")).toBeVisible();
    expect(screen.getByText("priya@warpcareers.com")).toBeVisible();
  });

  // A domain with no mailbox cannot send, and the honest answer is to set
  // sending up again rather than to offer a control that does not exist.
  it("says a domain holding no mailbox has none", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([]),
          sendingCapacity: null,
          state: "no_inbox",
          summaryLine: Object.freeze({
            kind: "needs_attention",
            reason: "no_inbox",
          }),
        })}
      />,
    );

    expect(screen.getByText("No mailboxes yet")).toBeVisible();
    expect(screen.getByText(/has no mailboxes/iu)).toBeVisible();
    expect(badgeNamed("No mailboxes")).toBeVisible();
    expect(descriptionText()).toBe(
      "Needs attention · no mailboxes on the domain",
    );
  });

  // PRD V1-OUT-5: the cap belongs to the mailbox, so a Role's throughput is
  // Provena's per-mailbox figure times the mailboxes it holds. Showing one
  // mailbox's ceiling would understate it.
  it("shows the Role's capacity across every mailbox it holds", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox(),
            inbox({
              email: "priya@warpcareers.com",
              id: "77777777-7777-4777-8777-777777777777",
              isCampaignInbox: false,
              localPart: "priya",
              sendsAs: "Priya Raman",
              title: "Recruiting Lead",
            }),
            inbox({
              email: "tom@warpcareers.com",
              id: "88888888-8888-4888-8888-888888888888",
              isCampaignInbox: false,
              localPart: "tom",
              sendsAs: "Tom Alvarez",
              title: "Talent Partner",
            }),
          ]),
          sendingCapacity: 45,
          summaryLine: Object.freeze({
            capacity: 45,
            kind: "ready",
            mailboxCount: 3,
          }),
        })}
      />,
    );

    expect(descriptionText()).toBe(
      "Eligible to send: 3 mailboxes · policy capacity 45 a day",
    );
  });

  it("does not call a launched campaign's zero eligible mailboxes ready", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          state: "live",
          inboxes: Object.freeze([
            inbox({
              sendable: false,
              warmupStatus: "paused",
              unusableReason: "warmup_paused",
            }),
            notStartedInbox({
              id: "77777777-7777-4777-8777-777777777777",
              email: "priya@warpcareers.com",
              localPart: "priya",
              isCampaignInbox: false,
            }),
          ]),
          sendingCapacity: null,
          summaryLine: { kind: "ready", capacity: 0, mailboxCount: 0 },
        })}
      />,
    );

    expect(descriptionText()).toBe(
      "Eligible to send: 0 mailboxes · policy capacity 0 a day",
    );
    expect(descriptionText()).not.toMatch(/ready/iu);
    expect(badgeNamed("Launched")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Toggle sending setup details" }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("labels the eligible subset rather than the total number of mailboxes", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox(),
            notStartedInbox({
              id: "77777777-7777-4777-8777-777777777777",
              email: "priya@warpcareers.com",
              localPart: "priya",
              isCampaignInbox: false,
            }),
          ]),
        })}
      />,
    );

    expect(descriptionText()).toBe(
      "Eligible to send: 1 mailbox · policy capacity 15 a day",
    );
    expect(descriptionText()).not.toContain("2 mailboxes");
  });

  // The collapsed line reads the next actionable fact: while nothing can send
  // that is the date the first mailbox is projected to clear the floor.
  it("names the first projected date while nothing can send", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox({
              healthScore: 61,
              sendable: false,
              unmet: Object.freeze(["health_below_threshold" as const]),
              warmupStatus: "warming",
            }),
          ]),
          sendingCapacity: null,
          state: "warming",
          summaryLine: Object.freeze({
            firstReadyAt: "2026-09-08T12:00:00.000Z",
            kind: "warming",
          }),
        })}
      />,
    );

    expect(descriptionText()).toMatch(
      /^Warming · first mailbox ready .*2026$/u,
    );
    expect(badgeNamed("Warming up")).toBeVisible();
  });

  it("names the unmet health operand on a warming inbox", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox({
              elapsedHours: 120,
              healthScore: 72,
              safeToSendAt: isoHoursBefore(24),
              sendable: false,
              unmet: Object.freeze(["health_below_threshold"] as const),
              warmupStatus: "warming",
            }),
          ]),
          sendingCapacity: null,
          state: "warming",
        })}
      />,
    );

    expect(screen.getByText(/health 72, needs 90/iu)).toBeVisible();
    expect(screen.getByText(/72 of 90 needed/iu)).toBeVisible();
    expect(screen.getAllByText("Warming").length).toBeGreaterThan(0);
  });

  it("names the time floor and the projected date while the clock runs", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox({
              elapsedHours: 24,
              healthScore: 97,
              safeToSendAt: new Date(
                now.getTime() + 72 * 3_600_000,
              ).toISOString(),
              sendable: false,
              timeProgress: 0.25,
              unmet: Object.freeze(["time_floor"] as const),
              warmupStatus: "warming",
            }),
          ]),
          sendingCapacity: null,
          state: "warming",
        })}
      />,
    );

    expect(screen.getByText(/24 of 96 hours warmed/iu)).toBeVisible();
  });

  // PRD V1-OUT-5, amended: the provider owns the cap it reports, so the card
  // reports it and never offers a control. An unreported cap says so rather
  // than showing a number nobody has confirmed.
  it("shows Provena's cap and offers no control over it", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox({
              sendable: false,
              warmupStatus: "warming",
            }),
          ]),
          sendingCapacity: null,
          state: "warming",
        })}
      />,
    );

    expect(screen.getByText("Ramping toward 15 per day")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Lower cap" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
  });

  // A freshly ordered domain has handed nothing to a provider, so no clock is
  // running. Labelling it "Warming up" invites the CPL to wait for a date that
  // will never arrive, so the badge reads the stored domain status first.
  it("reads ordering, not warming, while the provider has not accepted the order", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          domain: domain({ provisioningStartedAt: null, status: "requested" }),
          inboxes: Object.freeze([notStartedInbox()]),
          sendingCapacity: null,
          state: "ordering",
          summaryLine: Object.freeze({ kind: "ordering" }),
        })}
      />,
    );

    const badge = badgeNamed("Ordering");
    expect(badge).toBeVisible();
    expect(badge.querySelector("svg")).not.toBeNull();
    expect(screen.queryByText("Warming up")).toBeNull();
    expect(descriptionText()).toBe(
      "Ordering · waiting for the provider to accept",
    );
    // The card stays open while the CPL is waiting on the provider, and the
    // mailboxes named at order time are listed with no clock running.
    expect(screen.getByText("Sarah Chen · Head of Talent")).toBeVisible();
    expect(screen.getByText(/warm-up has not started/iu)).toBeVisible();
  });

  it("reads provisioning once the provider has the order", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          domain: domain({ status: "provisioning" }),
          inboxes: Object.freeze([notStartedInbox()]),
          sendingCapacity: null,
          state: "provisioning",
          summaryLine: Object.freeze({ kind: "provisioning" }),
        })}
      />,
    );

    const badge = badgeNamed("Provisioning");
    expect(badge).toBeVisible();
    expect(badge.querySelector("svg")).toHaveClass("animate-spin");
    expect(descriptionText()).toBe("Provisioning · mailboxes being created");
    expect(
      screen.getByText(/provider accepted the order .*2026/iu),
    ).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reads launched from the campaign with a sending icon", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          launchGates: Object.freeze([]),
          memberCounts: { ...emptyMemberCounts, eligible: 22 },
          state: "live",
        })}
      />,
    );

    const badge = badgeNamed("Launched");
    expect(badge.querySelector("svg")).not.toBeNull();
    expect(descriptionText()).toBe(
      "Eligible to send: 1 mailbox · policy capacity 15 a day",
    );
  });

  // A paused campaign is recorded in Provena, while provider stop truth lives
  // in Launch progress. An archived Role is stopped outright rather than shown
  // under a line that says how much it sends a day.
  it.each([
    [
      "paused",
      "Paused",
      "Paused in Provena · verify provider status in Launch",
    ],
    ["stopped", "Stopped", "Stopped · the role is archived"],
  ] as const)(
    "separates the %s campaign from the launched one",
    (state, pill, line) => {
      renderWithIntl(
        <SendingSetupCard
          view={view({
            launchGates: Object.freeze([]),
            memberCounts: { ...emptyMemberCounts, eligible: 22 },
            state,
            summaryLine: Object.freeze({ kind: state }),
          })}
        />,
      );

      expect(badgeNamed(pill).querySelector("svg")).not.toBeNull();
      expect(descriptionText()).toBe(line);
    },
  );

  // The QA finding behind SND-17: an archived Role kept offering new work.
  it("offers no new sending work while the role is archived", () => {
    renderWithIntl(
      <SendingSetupCard
        roleArchived
        view={view({
          campaignId: null,
          campaignInboxId: null,
          campaignLockVersion: null,
          domain: null,
          inboxes: Object.freeze([]),
          sendingCapacity: null,
          state: "no_domain",
          summaryLine: null,
        })}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Setup Sending" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("This role is archived")).toBeVisible();
  });

  it("withdraws the mailbox controls of an archived role", () => {
    const archived = view({
      launchGates: Object.freeze([]),
      memberCounts: { ...emptyMemberCounts, eligible: 22 },
      state: "stopped",
      summaryLine: Object.freeze({ kind: "stopped" }),
    });
    const editLabel = "Edit sarah@warpcareers.com";
    // The stopped card is collapsed, so the mailbox rows are opened before
    // asserting that the correction they normally carry is absent.
    function expand() {
      fireEvent.click(
        screen.getByRole("button", { name: "Toggle sending setup details" }),
      );
    }

    const archivedRender = renderWithIntl(
      <SendingSetupCard roleArchived view={archived} />,
    );
    expand();

    expect(screen.getByText("This role is archived")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /add mailbox/iu }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: editLabel }),
    ).not.toBeInTheDocument();

    // The same mailbox on an active Role still offers it, so the absence above
    // is the Role's status rather than the mailbox's own state.
    archivedRender.unmount();
    renderWithIntl(<SendingSetupCard view={archived} />);
    expand();
    expect(screen.getByRole("button", { name: editLabel })).toBeVisible();
  });

  it("pairs the ready badge with an icon rather than colour alone", () => {
    renderWithIntl(<SendingSetupCard view={view()} />);

    // The card is collapsed once a mailbox can send, so only the domain badge
    // is in the document; it carries an icon beside the colour.
    expect(badgeNamed("Ready").querySelector("svg")).not.toBeNull();
  });

  // Failures are split by who can act. A refused name is the CPL's to change,
  // so the copy names the fix and the control that performs it is offered; a
  // failure only Provena can act on offers nothing to press.
  describe("a failed order", () => {
    function failedView(
      failure: NonNullable<
        NonNullable<OutreachSendingView["domain"]>["failure"]
      >,
    ): OutreachSendingView {
      return view({
        domain: domain({
          failure,
          failureCode: failure.code === "unknown" ? null : failure.code,
          provisioningStartedAt: null,
          status: "failed",
        }),
        inboxes: Object.freeze([notStartedInbox()]),
        sendingCapacity: null,
        state: "order_failed",
        summaryLine: Object.freeze({
          kind: "needs_attention",
          reason: failure.code,
        }),
      });
    }

    it("names the fix for a CPL-fixable refusal", () => {
      renderWithIntl(
        <SendingSetupCard
          view={failedView({
            code: "domain_unavailable",
            kind: "cpl_fixable",
          })}
        />,
      );

      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent("Sending setup needs a change");
      expect(alert).toHaveTextContent(
        /warpcareers\.com is already registered to someone else/u,
      );
      expect(alert).toHaveTextContent(/the mailboxes you named are kept/iu);
      expect(alert.querySelector("svg")).not.toBeNull();
      expect(
        screen.getByRole("button", { name: "Choose a different domain" }),
      ).toBeEnabled();
      expect(descriptionText()).toBe("Needs attention · domain unavailable");
      const badge = badgeNamed("Needs attention");
      expect(badge.querySelector("svg")).not.toBeNull();
    });

    it("says Provena has been notified of a Provena-ops failure", () => {
      renderWithIntl(
        <SendingSetupCard
          view={failedView({ code: "payment_failed", kind: "provena_ops" })}
        />,
      );

      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent("Sending setup is waiting on Provena");
      expect(alert).toHaveTextContent(/provena has been notified/iu);
      // Retiring a domain whose order Provena is still working through would
      // hide the failure without fixing it, so the control is absent.
      expect(
        screen.queryByRole("button", { name: "Choose a different domain" }),
      ).toBeNull();
      expect(descriptionText()).toBe("Needs attention · payment failed");
    });

    it("hands an unrecorded reason to Provena without raw provider text", () => {
      renderWithIntl(
        <SendingSetupCard
          view={failedView({ code: "unknown", kind: "provena_ops" })}
        />,
      );

      expect(screen.getByRole("alert")).toHaveTextContent(
        "The provider refused the order. Provena has been notified and will look into it.",
      );
      expect(descriptionText()).toBe("Needs attention · order refused");
    });

    it("keeps the failure visible when the detail is collapsed", () => {
      renderWithIntl(
        <SendingSetupCard
          view={failedView({ code: "domain_invalid", kind: "cpl_fixable" })}
        />,
      );

      fireEvent.click(
        screen.getByRole("button", { name: "Toggle sending setup details" }),
      );

      expect(screen.getByRole("alert")).toBeVisible();
    });
  });

  // A score is only as current as the report behind it. Past the sync window
  // the card says when the provider last reported, and says nothing about age
  // while the report is fresh or absent.
  it("dates a health score whose report has gone stale", () => {
    const { unmount } = renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox({
              healthSyncStale: true,
              lastHealthSyncAt: isoHoursBefore(3),
              sendable: false,
              warmupStatus: "warming",
            }),
          ]),
          sendingCapacity: null,
          state: "warming",
          summaryLine: Object.freeze({ firstReadyAt: null, kind: "warming" }),
        })}
      />,
    );

    expect(
      screen.getByText("96 of 90 needed · last checked 3 hours ago"),
    ).toBeVisible();
    unmount();

    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox({ sendable: false, warmupStatus: "warming" }),
          ]),
          sendingCapacity: null,
          state: "warming",
          summaryLine: Object.freeze({ firstReadyAt: null, kind: "warming" }),
        })}
      />,
    );

    expect(screen.getByText("96 of 90 needed")).toBeVisible();
    expect(screen.queryByText(/last checked/iu)).toBeNull();
  });

  // Provena's cap leads and the provider's is shown only when it disagrees, so
  // a discrepancy is visible rather than silently resolved.
  it("shows the provider's cap only when it differs from Provena's", () => {
    const { unmount } = renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox({ providerReportedDailyCap: 30, slowRampEnabled: false }),
          ]),
        })}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Toggle sending setup details" }),
    );

    expect(screen.getByText("15 per day · provider reports 30")).toBeVisible();
    unmount();

    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox({ providerReportedDailyCap: 15, slowRampEnabled: false }),
          ]),
        })}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Toggle sending setup details" }),
    );

    expect(screen.getByText("15 per day")).toBeVisible();
    expect(screen.queryByText(/provider reports/iu)).toBeNull();
  });

  it("shows a provider ramp even after the mailbox has finished warming", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox({
              sendable: true,
              warmupStatus: "ready",
              slowRampEnabled: true,
              providerReportedDailyCap: 15,
            }),
          ]),
        })}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Toggle sending setup details" }),
    );

    expect(screen.getByText("Ramping toward 15 per day")).toBeVisible();
    expect(screen.queryByText("15 per day")).not.toBeInTheDocument();
  });

  // The wireframe collapses the setup card once an inbox is warmed, and opens
  // it while the CPL is still waiting on one.
  it("collapses once an inbox is warmed and stays open while warming", () => {
    const { unmount } = renderWithIntl(<SendingSetupCard view={view()} />);

    // The per-inbox detail is what the collapse hides, so its absence is what
    // proves the card closed rather than merely rendered.
    expect(screen.queryByText("Safe to send from")).not.toBeInTheDocument();
    unmount();

    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox({ sendable: false, warmupStatus: "warming" }),
          ]),
          sendingCapacity: null,
          state: "warming",
        })}
      />,
    );

    expect(screen.getByText("Safe to send from")).toBeVisible();
  });

  it("renders an error state rather than an empty card", () => {
    renderWithIntl(<SendingSetupUnavailableCard />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      /temporarily unreadable/iu,
    );
  });

  it("renders an empty state for a role with no stored record", () => {
    renderWithIntl(<SendingSetupMissingRoleCard />);

    expect(screen.getByText("No sending setup for this role")).toBeVisible();
  });
});

describe("LaunchCard", () => {
  beforeEach(() => {
    mocks.launchCampaignAction.mockReset();
  });

  it.each([
    [emptyMemberCounts, "No candidates published yet"],
    [
      { ...emptyMemberCounts, pending: 3, linkedinOnly: 2 },
      "3 still finding an email",
    ],
    [
      { ...emptyMemberCounts, linkedinOnly: 2, blocked: 1 },
      launchGateCopy("noneEligibleWithLinkedIn", {
        count: 3,
        linkedinCount: 2,
      }),
    ],
    [
      { ...emptyMemberCounts, linkedinOnly: 1, blocked: 2 },
      launchGateCopy("noneEligibleWithLinkedIn", {
        count: 3,
        linkedinCount: 1,
      }),
    ],
  ] as const)(
    "explains an unmet email gate without treating publication as eligibility %#",
    (memberCounts, detail) => {
      renderWithIntl(
        <LaunchCard
          view={view({
            memberCounts,
            launchGates: ["published_members"],
            state: "published",
          })}
        />,
      );
      expect(badgeNamed(detail)).toBeVisible();
      expect(screen.getByLabelText("Candidates published")).not.toBeChecked();
      expect(
        screen.getByRole("button", { name: "Launch campaign" }),
      ).toBeDisabled();
    },
  );

  it.each(["blocked", "enrolled", "completed"] as const)(
    "does not imply %s members lack verified email or offer CSV outreach",
    (status) => {
      renderWithIntl(
        <LaunchCard
          view={view({
            memberCounts: { ...emptyMemberCounts, [status]: 2 },
            launchGates: ["published_members"],
            state: "published",
          })}
        />,
      );
      expect(badgeNamed("2 published, none eligible for email")).toBeVisible();
      expect(screen.queryByText(/HeyReach/iu)).not.toBeInTheDocument();
      expect(screen.getByLabelText("Candidates published")).not.toBeChecked();
      expect(
        screen.getByRole("button", { name: "Launch campaign" }),
      ).toBeDisabled();
    },
  );

  it("shows the missing-name blocker even when candidates have verified emails", () => {
    renderWithIntl(
      <LaunchCard
        runtimeAvailable
        view={view({
          unusableRecipientNameCount: 2,
          memberCounts: { ...emptyMemberCounts, eligible: 3 },
          launchGates: ["published_members"],
          state: "published",
        })}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Candidate names need attention",
    );
    expect(badgeNamed("2 candidates need first names")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Launch campaign" }),
    ).toBeDisabled();
  });

  it("shows the eligible count rather than the mixed campaign total", () => {
    renderWithIntl(
      <LaunchCard
        runtimeAvailable
        progress={{
          ...pauseProgress("paused"),
          campaignStatus: known("draft"),
          providerCampaigns: [],
          mailboxes: [],
        }}
        view={view({
          memberCounts: {
            ...emptyMemberCounts,
            eligible: 1,
            pending: 3,
            blocked: 2,
          },
          launchGates: [],
          state: "published",
        })}
      />,
    );
    expect(badgeNamed("1 with a verified email")).toBeVisible();
    expect(screen.getByLabelText("Candidates published")).toBeChecked();
    expect(
      screen.getByRole("button", { name: "Launch campaign" }),
    ).toBeEnabled();
  });

  // PRD V1-OUT-4 is a hard block, and PRD V1-OUT-28/16 are separate blocks. The
  // card must not imply the warm-up gate is the only one.
  it("shows all four gates and disables launch while any is unmet", () => {
    renderWithIntl(<LaunchCard runtimeAvailable view={view()} />);

    expect(screen.getByLabelText("Warmed mailbox")).toBeChecked();
    expect(screen.getByLabelText("Client reviewed")).not.toBeChecked();
    expect(screen.getByLabelText("Candidates published")).not.toBeChecked();
    expect(
      screen.getByRole("button", { name: "Launch campaign" }),
    ).toBeDisabled();
    expect(screen.getByText("3 gates are not met.")).toBeVisible();
  });

  it.each([
    [
      "provider check",
      { unusableReason: "account_unavailable" },
      "inbox_unusable",
      sendingCopy.connectedInbox.unavailable,
    ],
    [
      "identity",
      { identityStatus: "pending", unusableReason: null },
      "sender_identity",
      sendingCopy.inbox.gates.identityPending,
    ],
    [
      "provider limit",
      { unusableReason: "provider_capacity_unknown" },
      "inbox_unusable",
      sendingCopy.connectedInbox.capacityUnknown,
    ],
  ] as const)(
    "explains a connected mailbox's %s blocker without requiring a domain or warm-up",
    (_state, overrides, gate, detail) => {
      renderWithIntl(
        <LaunchCard
          runtimeAvailable
          view={view({
            domain: null,
            state: "no_domain",
            inboxes: [
              inbox({
                origin: "client_connected",
                sendable: false,
                warmupStatus: "not_started",
                safeToSendAt: null,
                ...overrides,
              }),
            ],
            launchGates: [gate],
          })}
        />,
      );
      expect(
        screen.getByLabelText(sendingCopy.launch.gates.connectedInbox),
      ).not.toBeChecked();
      expect(screen.getByText(detail)).toBeVisible();
      expect(
        screen.queryByLabelText(sendingCopy.launch.gates.warmedInbox),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText(sendingCopy.launch.gates.noDomain),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText(sendingCopy.launch.gates.warmingUnknown),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: sendingCopy.launch.action }),
      ).toBeDisabled();
    },
  );

  it.each([false, true])(
    "keeps a ready connected mailbox subject to sending approval (%s)",
    (approved) => {
      const mailbox = inbox({ origin: "client_connected", safeToSendAt: null });
      renderWithIntl(
        <LaunchCard
          runtimeAvailable
          progress={{
            ...pauseProgress("paused"),
            campaignStatus: known("draft"),
            sendingApprovalRecorded: approved,
            providerCampaigns: [],
            mailboxes: [],
          }}
          view={view({
            domain: null,
            inboxes: [mailbox],
            launchGates: [],
            state: "published",
          })}
        />,
      );
      expect(
        screen.getByLabelText(sendingCopy.launch.gates.connectedInbox),
      ).toBeChecked();
      expect(
        screen.getByText(
          sendingCopy.launch.gates.inboxReady.replace("{inbox}", mailbox.email),
        ),
      ).toBeVisible();
      const button = screen.getByRole("button", {
        name: sendingCopy.launch.action,
      });
      if (approved) expect(button).toBeEnabled();
      else expect(button).toBeDisabled();
    },
  );

  it("uses the selected provisioned mailbox's gate when a role also has a connected inbox", () => {
    renderWithIntl(
      <LaunchCard
        view={view({
          inboxes: [
            notStartedInbox(),
            inbox({
              id: "99999999-9999-4999-8999-999999999999",
              origin: "client_connected",
              sendable: false,
              unusableReason: "account_unavailable",
            }),
          ],
          launchGates: ["warmup_not_started"],
          state: "warming",
        })}
      />,
    );
    expect(
      screen.getByLabelText(sendingCopy.launch.gates.warmedInbox),
    ).not.toBeChecked();
    expect(
      screen.getByText(sendingCopy.launch.gates.warmingUnknown),
    ).toBeVisible();
    expect(
      screen.queryByLabelText(sendingCopy.launch.gates.connectedInbox),
    ).not.toBeInTheDocument();
  });

  it("reports a connected mailbox becoming unavailable during launch without a warm-up instruction", async () => {
    mocks.launchCampaignAction.mockResolvedValue({
      status: "blocked",
      block: {
        unmet: ["inbox_unusable"],
        healthScore: null,
        minimumHealthScore: 90,
        minimumWarmupHours: 96,
        safeToSendAt: null,
      },
    });
    renderWithIntl(
      <LaunchCard
        runtimeAvailable
        progress={{
          ...pauseProgress("paused"),
          campaignStatus: known("draft"),
          providerCampaigns: [],
          mailboxes: [],
        }}
        view={view({
          domain: null,
          inboxes: [inbox({ origin: "client_connected" })],
          launchGates: [],
          state: "published",
        })}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: sendingCopy.launch.action }),
    );
    expect(
      await screen.findByText(
        sendingCopy.launch.reasons.connectedInboxUnusable,
      ),
    ).toBeVisible();
    expect(
      screen.queryByText(sendingCopy.launch.reasons.inboxUnusable),
    ).not.toBeInTheDocument();
  });

  it("reports a warming inbox as the unmet warm-up gate", () => {
    renderWithIntl(
      <LaunchCard
        view={view({
          inboxes: Object.freeze([
            inbox({
              healthScore: 72,
              safeToSendAt: isoHoursBefore(24),
              sendable: false,
              unmet: Object.freeze(["health_below_threshold"] as const),
              warmupStatus: "warming",
            }),
          ]),
          launchGates: Object.freeze([
            "warmup_health",
            "client_review",
            "published_members",
          ] as const),
          sendingCapacity: null,
          state: "warming",
        })}
      />,
    );

    expect(screen.getByLabelText("Warmed mailbox")).not.toBeChecked();
    expect(
      screen.getByRole("button", { name: "Launch campaign" }),
    ).toBeDisabled();
  });

  // Before the provider has accepted the order there is no warm-up to report
  // on, so the gate row says what it is really waiting for.
  it.each([
    ["ordering", "Domain order not yet accepted"],
    ["provisioning", "Domain being provisioned"],
    ["order_failed", "Domain order failed"],
  ] as const)("names the %s domain on the warm-up gate", (state, detail) => {
    renderWithIntl(
      <LaunchCard
        view={view({
          inboxes: Object.freeze([notStartedInbox()]),
          launchGates: Object.freeze([
            "warmup_not_started",
            "client_review",
            "published_members",
          ] as const),
          sendingCapacity: null,
          state,
        })}
      />,
    );

    expect(screen.getByLabelText("Warmed mailbox")).not.toBeChecked();
    expect(screen.getByText(detail)).toBeVisible();
  });

  it.each([false, null])(
    "keeps launch closed when approval is %s",
    (approval) => {
      renderWithIntl(
        <LaunchCard
          runtimeAvailable
          progress={
            approval === null
              ? null
              : {
                  ...pauseProgress("paused"),
                  campaignStatus: known("draft"),
                  sendingApprovalRecorded: approval,
                  providerCampaigns: [],
                  mailboxes: [],
                }
          }
          view={view({
            launchGates: [],
            memberCounts: { ...emptyMemberCounts, eligible: 1 },
          })}
        />,
      );
      expect(
        screen.getByRole("button", { name: "Launch campaign" }),
      ).toBeDisabled();
      expect(screen.getByLabelText("Sending approval")).not.toBeChecked();
      expect(
        screen.queryByText("All launch gates are complete."),
      ).not.toBeInTheDocument();
    },
  );

  it("enables launch only when no gate remains", () => {
    renderWithIntl(
      <LaunchCard
        runtimeAvailable
        progress={{
          ...pauseProgress("paused"),
          campaignStatus: known("draft"),
          providerCampaigns: [],
          mailboxes: [],
        }}
        view={view({
          launchGates: Object.freeze([]),
          memberCounts: { ...emptyMemberCounts, eligible: 22 },
        })}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Launch campaign" }),
    ).toBeEnabled();
    expect(screen.getByText("All launch gates are complete.")).toBeVisible();
  });

  it("keeps launch unavailable until the campaign release runtime is deployed", () => {
    renderWithIntl(
      <LaunchCard
        view={view({
          launchGates: Object.freeze([]),
          memberCounts: { ...emptyMemberCounts, eligible: 22 },
        })}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Launch campaign" }),
    ).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(
      /campaign release worker is not available/iu,
    );
    expect(
      screen.queryByText("All launch gates are complete."),
    ).not.toBeInTheDocument();
  });

  it("keeps launch disabled when there is no campaign to launch", () => {
    renderWithIntl(
      <LaunchCard
        view={view({
          campaignId: null,
          campaignLockVersion: null,
          launchGates: Object.freeze([]),
        })}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Launch campaign" }),
    ).toBeDisabled();
  });

  // Recording launch intent cannot substitute for provider evidence, and a
  // setup mailbox cannot substitute for the mailbox mapped to that campaign.
  it("reports the launched campaign without claiming it has sent", () => {
    renderWithIntl(
      <LaunchCard
        control={control()}
        runtimeAvailable
        view={view({ launchGates: Object.freeze([]), state: "live" })}
      />,
    );

    expect(screen.getByText("Launch requested")).toBeVisible();
    expect(
      screen.getByText(
        "Your launch request is saved. Sending progress below shows whether the provider has started sending.",
      ),
    ).toBeVisible();
    expect(screen.getByText("Sending has not been confirmed")).toBeVisible();
    expect(screen.queryByText(/under way/iu)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Launch campaign" }),
    ).not.toBeInTheDocument();
  });

  // Decision M1: the campaign is paused and resumed from the surface that
  // stays open once it is launched.
  it("offers the pause on the launched campaign", () => {
    renderWithIntl(
      <LaunchCard
        control={control()}
        runtimeAvailable
        view={view({ launchGates: Object.freeze([]), state: "live" })}
      />,
    );

    expect(screen.getByRole("button", { name: "Pause to edit" })).toBeEnabled();
  });

  it("names the mapped provider mailbox without attributing launch to the setup's older mailbox", () => {
    const base = pauseProgress("pausing");
    const provider = {
      ...base.providerCampaigns[0]!,
      mailboxEmail: "actual-sender@synthetic.example",
    };
    renderWithIntl(
      <LaunchCard
        control={control()}
        runtimeAvailable
        view={view({ state: "live" })}
        progress={{
          ...base,
          aggregateState: "launching",
          providerCampaigns: [provider],
          mailboxes: [{ kind: "provider", value: provider }],
        }}
      />,
    );
    expect(screen.getByText("actual-sender@synthetic.example")).toBeVisible();
    expect(
      screen.queryByText(/sarah@warpcareers.com/u),
    ).not.toBeInTheDocument();
  });

  it("keeps archived provider stop progress visible without recovery actions", () => {
    const base = pauseProgress("waiting_for_evidence");
    const provider = {
      ...base.providerCampaigns[0]!,
      mailboxHealthHalt: {
        haltedAt: now.toISOString(),
        reason: "bounce_rate" as const,
        waitingCandidateCount: 1,
      },
    };
    renderWithIntl(
      <LaunchCard
        roleArchived
        runtimeAvailable
        view={view({ state: "stopped" })}
        progress={{
          ...base,
          campaignStatus: known("archived"),
          providerCampaigns: [provider],
          mailboxes: [{ kind: "provider", value: provider }],
        }}
      />,
    );
    expect(
      screen.getByText("Waiting for provider stop confirmation"),
    ).toBeVisible();
    expect(screen.getAllByText("sarah@warpcareers.com")).toHaveLength(2);
    expect(
      screen.getByText("Pausing sending · Waiting for Instantly to confirm"),
    ).toBeVisible();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("only confirms an archived provider stop from observed stop evidence", () => {
    const base = pauseProgress("paused");
    const provider = {
      ...base.providerCampaigns[0]!,
      launchState: known("stopped" as const),
      observedState: known("stopped" as const),
      desiredState: known("stopped" as const),
    };
    renderWithIntl(
      <LaunchCard
        roleArchived
        view={view({ state: "stopped" })}
        progress={{
          ...base,
          campaignStatus: known("archived"),
          aggregateState: "stopped",
          providerCampaigns: [provider],
          mailboxes: [{ kind: "provider", value: provider }],
        }}
      />,
    );
    expect(
      screen.getByText("Provider stop confirmed — role archived"),
    ).toBeVisible();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  // The archive makes no provider call, so only Instantly's readback of
  // every mailbox campaign as Paused or Completed can confirm the stop.
  // "unread" is a Completed row whose last mapped readback predates the newest
  // pause, so it is not current evidence.
  function archivedProgress(
    observed: readonly ("active" | "paused" | "stopped" | "unread")[],
  ): CampaignSendingStateView {
    const base = pauseProgress("paused");
    const template = base.providerCampaigns[0]!;
    return toCampaignSendingStateView({
      roleId: base.roleId,
      campaignId: base.campaignId,
      campaignStatus: known("archived"),
      currentVersionId: base.currentVersionId,
      launchedVersionId: base.launchedVersionId,
      observedAt: base.observedAt,
      sendingApprovalRecorded: false,
      providerCampaigns: observed.map((observedState, index) =>
        observedState === "stopped" || observedState === "unread"
          ? {
              ...template,
              id: `77777777-7777-4777-8777-77777777777${index}`,
              sendingInboxId: `11111111-1111-4111-8111-11111111111${index}`,
              mailboxEmail: `completed-${index}@synthetic.example`,
              launchState: known("live"),
              observedGeneration: 1,
              observedState: known("stopped"),
              currentEvidence: {
                ...template.currentEvidence,
                generation: false,
                statusReadback: observedState === "stopped",
              },
              latestTransition: {
                ...template.latestTransition!,
                state: known("pending"),
                createdAt: new Date(now.valueOf() - 60_000).toISOString(),
                settledAt: null,
              },
            }
          : {
              ...template,
              id: `77777777-7777-4777-8777-77777777777${index}`,
              sendingInboxId: `11111111-1111-4111-8111-11111111111${index}`,
              mailboxEmail: `${observedState}-${index}@synthetic.example`,
              launchState: known(
                observedState === "paused" ? "paused" : "live",
              ),
              observedState: known(observedState),
            },
      ),
    });
  }

  it("confirms an archived Role's stop once Instantly reads every mailbox Paused or Completed", () => {
    renderWithIntl(
      <LaunchCard
        roleArchived
        view={view({ state: "stopped" })}
        progress={archivedProgress(["paused", "stopped"])}
      />,
    );
    const stopped = englishMessages.Product.Outreach.sending.launch.stopped;
    const progress = englishMessages.Product.Outreach.sending.progress;
    expect(screen.getByText(stopped.confirmedTitle)).toBeVisible();
    expect(screen.getByText(stopped.confirmedDescription)).toBeVisible();
    expect(screen.queryByText(stopped.pendingTitle)).not.toBeInTheDocument();
    expect(
      screen.queryByText(progress.waitingForConfirmation),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("paused-0@synthetic.example").closest("li"),
    ).toHaveTextContent(progress.launchStates.paused);
    expect(
      screen.getByText("completed-1@synthetic.example").closest("li"),
    ).toHaveTextContent(progress.completed);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it.each([
    ["any mailbox is read Active", ["paused", "active"] as const],
    [
      "a Completed readback predates the newest pause",
      ["paused", "unread"] as const,
    ],
  ])("keeps an archived Role waiting while %s", (_label, observed) => {
    renderWithIntl(
      <LaunchCard
        roleArchived
        view={view({ state: "stopped" })}
        progress={archivedProgress(observed)}
      />,
    );
    const stopped = englishMessages.Product.Outreach.sending.launch.stopped;
    expect(screen.getByText(stopped.pendingTitle)).toBeVisible();
    expect(screen.getByText(stopped.pendingDescription)).toBeVisible();
    expect(screen.queryByText(stopped.confirmedTitle)).not.toBeInTheDocument();
    expect(
      screen.getByText(
        englishMessages.Product.Outreach.sending.progress
          .waitingForConfirmation,
      ),
    ).toBeVisible();
  });

  it("allows a pause request while explaining that provider confirmation is pending", () => {
    renderWithIntl(
      <LaunchCard
        control={control()}
        view={view({ launchGates: Object.freeze([]), state: "live" })}
      />,
    );

    const pause = screen.getByRole("button", { name: "Pause to edit" });

    expect(pause).toBeEnabled();
    expect(
      screen.getByText(/you can request a pause.*instantly may keep sending/iu),
    ).toBeVisible();
    // The button is actionable here, so its one caveat has to be announced at
    // the control rather than only sitting on the page beside it.
    expect(pause).toHaveAccessibleDescription(
      /you can request a pause.*instantly may keep sending/iu,
    );
  });

  it("says why the campaign cannot be paused when the sequence is unreadable", () => {
    renderWithIntl(
      <LaunchCard
        view={view({ launchGates: Object.freeze([]), state: "live" })}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Pause to edit" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/pausing and resuming are unavailable here/iu),
    ).toBeVisible();
  });

  it.each(["pausing", "waiting_for_evidence"] as const)(
    "does not claim delivery stopped while provider pause is %s",
    (aggregateState) => {
      renderWithIntl(
        <LaunchCard
          control={control()}
          progress={pauseProgress(aggregateState)}
          runtimeAvailable
          view={view({
            launchGates: Object.freeze([]),
            state: "paused",
            summaryLine: Object.freeze({ kind: "paused" }),
          })}
        />,
      );

      expect(
        screen.getByText("Waiting for provider pause confirmation"),
      ).toBeVisible();
      expect(screen.getByText(/sending may still continue/iu)).toBeVisible();
      expect(
        screen.queryByText(/nothing is sending/iu),
      ).not.toBeInTheDocument();
    },
  );

  it("claims the provider pause only from confirmed persisted readback", () => {
    renderWithIntl(
      <LaunchCard
        control={control()}
        progress={pauseProgress("paused")}
        runtimeAvailable
        view={view({
          launchGates: Object.freeze([]),
          state: "paused",
          summaryLine: Object.freeze({ kind: "paused" }),
        })}
      />,
    );

    expect(screen.getByText("Provider pause confirmed")).toBeVisible();
    expect(
      screen.getByText(/every provider campaign is observed paused/iu),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Resume" })).toBeEnabled();
    expect(screen.queryByText("Launch requested")).not.toBeInTheDocument();
  });

  it("blocks resume while campaign execution is unavailable", () => {
    renderWithIntl(
      <LaunchCard
        control={control()}
        view={view({
          launchGates: Object.freeze([]),
          state: "paused",
          summaryLine: Object.freeze({ kind: "paused" }),
        })}
      />,
    );

    expect(screen.getByRole("button", { name: "Resume" })).toBeDisabled();
    expect(
      screen.getByText(/campaign controls are unavailable/iu),
    ).toBeVisible();
  });

  // Resuming fences on the version it read; without one the command would be
  // refused, so the card refuses first and says so in words.
  it("refuses the resume when no current version could be read", () => {
    renderWithIntl(
      <LaunchCard
        control={control({ versionId: null })}
        view={view({
          launchGates: Object.freeze([]),
          state: "paused",
          summaryLine: Object.freeze({ kind: "paused" }),
        })}
      />,
    );

    expect(screen.getByRole("button", { name: "Resume" })).toBeDisabled();
    expect(
      screen.getByText(/current sequence version could not be read/iu),
    ).toBeVisible();
  });

  // The QA finding: an archived Role must not offer a launch, and must not
  // claim more about the provider than Provena recorded.
  it.each([
    ["the role status", { roleArchived: true, state: "published" } as const],
    [
      "the stopped campaign",
      { roleArchived: false, state: "stopped" } as const,
    ],
  ])("reports an archived role as stopped from %s", (_label, options) => {
    renderWithIntl(
      <LaunchCard
        roleArchived={options.roleArchived}
        view={view({
          launchGates: Object.freeze([]),
          memberCounts: { ...emptyMemberCounts, eligible: 22 },
          state: options.state,
        })}
      />,
    );

    expect(screen.getByText("Role archived")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Launch campaign" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Resume" }),
    ).not.toBeInTheDocument();
  });
});

// PRD V1-OUT-1: `{client}careers.com` is the proposal the CPL starts from, not
// a constraint. Nothing below this component restricts the suffix, so a client
// who wants a different lookalike is an edit rather than a code change.
describe("SetupSendingDialog", () => {
  beforeEach(() => {
    mocks.setupRoleSendingAction.mockReset();
    mocks.loadSendingDomainSuggestions.mockReset();
    mocks.loadSendingDomainSuggestions.mockResolvedValue([]);
    mocks.checkSendingDomainAction.mockReset();
    mocks.checkSendingDomainAction.mockResolvedValue({ outcome: "available" });
  });

  function openSetupDialog(
    onOrdered?: (note: "confirmed_at_order" | null) => void,
    overrides: Partial<OutreachSendingView> = {},
  ) {
    return renderWithIntl(
      <SetupSendingDialog
        defaultOpen
        {...(onOrdered === undefined ? {} : { onOrdered })}
        view={view({
          campaignId: null,
          campaignInboxId: null,
          campaignLockVersion: null,
          domain: null,
          inboxes: Object.freeze([]),
          sendingCapacity: null,
          state: "no_domain",
          ...overrides,
        })}
      />,
    );
  }

  function typePerson(
    position: number,
    person: Readonly<{
      firstName: string;
      lastName: string;
      localPart: string;
      title: string;
    }>,
  ) {
    // The labels repeat per mailbox, so a row is addressed by its position in
    // the list rather than by a label that would name several fields.
    const index = position - 1;
    fireEvent.change(screen.getAllByLabelText("Mailbox address")[index]!, {
      target: { value: person.localPart },
    });
    fireEvent.change(screen.getAllByLabelText("First name")[index]!, {
      target: { value: person.firstName },
    });
    fireEvent.change(screen.getAllByLabelText("Last name")[index]!, {
      target: { value: person.lastName },
    });
    fireEvent.change(screen.getAllByLabelText("Title")[index]!, {
      target: { value: person.title },
    });
  }

  it("prefills the company website and retains an edited destination after a refusal", async () => {
    mocks.setupRoleSendingAction.mockResolvedValue({
      status: "error",
      code: "domain-already-ordered",
    });
    openSetupDialog();
    const forwarding = screen.getByLabelText(
      sendingCopy.order.fields.forwardingDomain,
    );
    expect(forwarding).toHaveValue("warp.example.test");
    fireEvent.change(forwarding, {
      target: {
        value: "https://Jobs.Example.test/Careers?Team=Product#Openings",
      },
    });
    fireEvent.blur(forwarding);
    expect(forwarding).toHaveValue(
      "https://jobs.example.test/Careers?Team=Product#Openings",
    );
    typePerson(1, {
      firstName: "Jamie",
      lastName: "Example",
      localPart: "jamie",
      title: "Founder",
    });
    fireEvent.click(
      screen.getByRole("button", { name: sendingCopy.order.confirm }),
    );
    await waitFor(() =>
      expect(mocks.setupRoleSendingAction).toHaveBeenCalledTimes(1),
    );
    const submitted = mocks.setupRoleSendingAction.mock
      .calls[0]?.[1] as FormData;
    expect(submitted.get("forwardingDomain")).toBe(
      "https://jobs.example.test/Careers?Team=Product#Openings",
    );
    expect(
      await screen.findByText(sendingCopy.order.feedback.domainTaken),
    ).toBeVisible();
    expect(forwarding).toHaveValue(
      "https://jobs.example.test/Careers?Team=Product#Openings",
    );
  });

  it("requires the company website when the company has no domain", () => {
    openSetupDialog(undefined, { companyPrimaryDomain: null });
    typePerson(1, {
      firstName: "Jamie",
      lastName: "Example",
      localPart: "jamie",
      title: "Founder",
    });
    const forwarding = screen.getByLabelText(
      sendingCopy.order.fields.forwardingDomain,
    );
    expect(forwarding).toHaveValue("");
    expect(
      screen.getByRole("button", { name: sendingCopy.order.confirm }),
    ).toBeDisabled();
    fireEvent.blur(forwarding);
    expect(forwarding).toHaveAttribute("aria-invalid", "true");
    expect(
      screen.getByText(sendingCopy.order.fields.forwardingInvalid),
    ).toBeVisible();
    fireEvent.change(forwarding, { target: { value: "client.example.test" } });
    expect(
      screen.getByRole("button", { name: sendingCopy.order.confirm }),
    ).toBeEnabled();
  });

  it.each([
    ["warpcareers.com", sendingCopy.order.fields.forwardingSelf],
    [
      "https://warpcareers.com/careers",
      sendingCopy.order.fields.forwardingSelf,
    ],
    [
      "ftp://client.example.test/careers",
      sendingCopy.order.fields.forwardingInvalid,
    ],
  ])("refuses the forwarding destination %s", (destination, message) => {
    openSetupDialog();
    typePerson(1, {
      firstName: "Jamie",
      lastName: "Example",
      localPart: "jamie",
      title: "Founder",
    });
    const forwarding = screen.getByLabelText(
      sendingCopy.order.fields.forwardingDomain,
    );
    fireEvent.change(forwarding, { target: { value: destination } });
    fireEvent.blur(forwarding);
    expect(screen.getByText(message)).toBeVisible();
    expect(
      screen.getByRole("button", { name: sendingCopy.order.confirm }),
    ).toBeDisabled();
  });

  // The mailbox fields travel to the action as one JSON value, so an address
  // can never be paired with a different mailbox's person.
  it("lets the CPL name a person and carries that pairing to the action", () => {
    openSetupDialog();

    const domain = screen.getByLabelText("Domain");
    expect(domain).toHaveValue("warpcareers.com");
    expect(domain).toHaveAttribute("name", "domainName");

    fireEvent.change(domain, { target: { value: "warprecruiting.com" } });
    typePerson(1, {
      firstName: "Sarah",
      lastName: "Chen",
      localPart: "sarah",
      title: "Head of Talent",
    });

    // The address preview follows the edited domain rather than the proposal.
    expect(screen.getByText("@warprecruiting.com")).toBeVisible();
    // The dialog renders through a portal, so the hidden field is on the
    // document rather than under the render container.
    expect(
      document.querySelector<HTMLInputElement>('input[name="inboxes"]')?.value,
    ).toBe(
      JSON.stringify([
        {
          firstName: "Sarah",
          lastName: "Chen",
          localPart: "sarah",
          title: "Head of Talent",
        },
      ]),
    );
    expect(
      screen.getByRole("button", { name: "Set up sending" }),
    ).toBeEnabled();
  });

  // The provider refuses the whole order on a blank last name, so the dialog
  // asks for both names on every row and holds the order until it has them.
  it("asks for a first and a last name on every mailbox", () => {
    openSetupDialog();
    fireEvent.click(
      screen.getByRole("button", { name: "Add another mailbox" }),
    );

    expect(screen.getAllByLabelText("First name")).toHaveLength(2);
    expect(screen.getAllByLabelText("Last name")).toHaveLength(2);
    expect(screen.getAllByLabelText("Mailbox address")).toHaveLength(2);
    expect(screen.getAllByLabelText("Title")).toHaveLength(2);

    typePerson(1, {
      firstName: "Sarah",
      lastName: "  ",
      localPart: "sarah",
      title: "Head of Talent",
    });
    typePerson(2, {
      firstName: "Priya",
      lastName: "Raman",
      localPart: "priya",
      title: "Recruiting Lead",
    });

    expect(
      screen.getByRole("button", { name: "Set up sending" }),
    ).toBeDisabled();
  });

  // A refusal from the action names the row and the field, and the dialog
  // puts it on that input rather than leaving the CPL to guess which of three
  // people it meant.
  it("places a refused name on the mailbox row the action named", async () => {
    mocks.setupRoleSendingAction.mockResolvedValue({
      code: "invalid-inbox-fields",
      inboxFields: [{ field: "lastName", position: 2 }],
      status: "error",
    });
    openSetupDialog();
    fireEvent.click(
      screen.getByRole("button", { name: "Add another mailbox" }),
    );
    typePerson(1, {
      firstName: "Sarah",
      lastName: "Chen",
      localPart: "sarah",
      title: "Head of Talent",
    });
    typePerson(2, {
      firstName: "Priya",
      lastName: "Raman",
      localPart: "priya",
      title: "Recruiting Lead",
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Set up sending" }));
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Check mailbox 2.",
    );
    const lastNames = screen.getAllByLabelText("Last name");
    expect(lastNames[1]).toHaveAttribute("aria-invalid", "true");
    expect(lastNames[0]).toHaveAttribute("aria-invalid", "false");
    expect(
      screen.getByText("Enter a last name of up to 60 characters."),
    ).toBeVisible();

    fireEvent.change(lastNames[1]!, { target: { value: "Nair" } });
    expect(lastNames[1]).toHaveAttribute("aria-invalid", "false");
    expect(
      screen.queryByText("Enter a last name of up to 60 characters."),
    ).not.toBeInTheDocument();
  });

  it("refuses a malformed domain before the action is called", () => {
    openSetupDialog();

    typePerson(1, {
      firstName: "Sarah",
      lastName: "Chen",
      localPart: "sarah",
      title: "Head of Talent",
    });
    fireEvent.change(screen.getByLabelText("Domain"), {
      target: { value: "https://warp" },
    });

    expect(screen.getByLabelText("Domain")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByText(/enter a domain name/iu)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Set up sending" }),
    ).toBeDisabled();
    expect(mocks.setupRoleSendingAction).not.toHaveBeenCalled();
  });

  // Each sending domain can provision at most three mailboxes.
  it("stops the CPL adding a fourth mailbox", () => {
    openSetupDialog();

    const add = screen.getByRole("button", { name: "Add another mailbox" });
    fireEvent.click(add);
    fireEvent.click(add);

    expect(screen.getAllByLabelText("Mailbox address")[2]).toBeVisible();
    expect(add).toBeDisabled();
  });

  function availabilityStatus(): HTMLElement {
    // The live region sits beside the domain field; the page's other status
    // regions are the warm-up notice and the feedback alert.
    return screen
      .getAllByRole("status")
      .find((element) => element.tagName === "SPAN")!;
  }

  // The provider allows thirty domain checks a minute across the account, so
  // the field asks once when the CPL leaves it and never while they type.
  it("checks the domain on blur and never on a keystroke", async () => {
    openSetupDialog();
    const domain = screen.getByLabelText("Domain");

    for (const value of ["warpc", "warpca", "warpcareers.com"]) {
      fireEvent.change(domain, { target: { value } });
    }
    expect(mocks.checkSendingDomainAction).not.toHaveBeenCalled();
    expect(availabilityStatus()).toBeEmptyDOMElement();

    fireEvent.blur(domain);

    expect(mocks.checkSendingDomainAction).toHaveBeenCalledTimes(1);
    expect(mocks.checkSendingDomainAction).toHaveBeenCalledWith(
      "warpcareers.com",
    );
    expect(await screen.findByText("Available")).toBeVisible();
    expect(screen.getByText("Free to order.")).toBeVisible();

    // Leaving an already-settled name again does not spend another check.
    fireEvent.blur(domain);
    expect(mocks.checkSendingDomainAction).toHaveBeenCalledTimes(1);
  });

  // PRO-38: the check is an early hint, not a gate. Pressing confirm is what
  // blurs the field, so a confirm that goes inert while its own check runs
  // swallows the click that started it. The order is still held by a settled
  // refusal, which the cases below cover.
  it("announces the check while it runs and leaves the order pressable", async () => {
    let answer: (value: { outcome: "available" }) => void = () => undefined;
    mocks.checkSendingDomainAction.mockImplementation(
      () =>
        new Promise<{ outcome: "available" }>((resolve) => {
          answer = resolve;
        }),
    );
    openSetupDialog();
    typePerson(1, {
      firstName: "Sarah",
      lastName: "Chen",
      localPart: "sarah",
      title: "Head of Talent",
    });

    fireEvent.blur(screen.getByLabelText("Domain"));

    const status = availabilityStatus();
    expect(status).toHaveTextContent("Checking availability…");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(
      screen.getByRole("button", { name: "Set up sending" }),
    ).toBeEnabled();

    answer({ outcome: "available" });

    expect(await screen.findByText("Available")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Set up sending" }),
    ).toBeEnabled();
  });

  /**
   * A pointer press blurs whatever held focus before the click is dispatched,
   * and neither a browser nor jsdom submits a form from a control the press
   * has just disabled. Every other case here leaves the domain field before
   * pressing anything, which is the habit that hid PRO-38.
   */
  function pressWithPointer(control: HTMLElement): void {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused !== control) {
      fireEvent.blur(focused);
    }
    fireEvent.click(control);
  }

  // PRO-38: the CPL who is certain what they want types it and goes straight
  // for the button, so the press itself is what leaves the field and starts
  // the check. The order must go through on that press, and say it is going.
  it("orders on the first press even though that press starts the check", async () => {
    let recordOrder: (value: {
      code: "domain-ordered";
      note: null;
      status: "success";
    }) => void = () => undefined;
    mocks.setupRoleSendingAction.mockImplementation(
      () =>
        new Promise<{
          code: "domain-ordered";
          note: null;
          status: "success";
        }>((resolve) => {
          recordOrder = resolve;
        }),
    );
    // React holds an async action open until it settles, and an action left
    // pending by a failed assertion stalls the commits every later test in
    // this file waits on. Settle it however this case ends.
    onTestFinished(() => {
      recordOrder({ code: "domain-ordered", note: null, status: "success" });
    });
    // The check never answers, so the press lands squarely while it is in
    // flight rather than depending on how fast the provider replies.
    mocks.checkSendingDomainAction.mockImplementation(
      () => new Promise<never>(() => undefined),
    );
    const onOrdered = vi.fn();
    openSetupDialog(onOrdered);
    typePerson(1, {
      firstName: "Sarah",
      lastName: "Chen",
      localPart: "sarah",
      title: "Head of Talent",
    });
    const domain = screen.getByLabelText("Domain");
    domain.focus();
    fireEvent.change(domain, { target: { value: "warprecruiting.com" } });

    pressWithPointer(screen.getByRole("button", { name: "Set up sending" }));

    await waitFor(() => {
      expect(mocks.setupRoleSendingAction).toHaveBeenCalledTimes(1);
    });
    // One press, one check. Confirming disables the domain field, which blurs
    // it a second time while the first check is still in flight, and that
    // second blur must not spend another of the account's thirty checks a
    // minute on a name already being checked.
    expect(mocks.checkSendingDomainAction).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByRole("button", { name: "Setting up…" }),
    ).toBeVisible();

    recordOrder({ code: "domain-ordered", note: null, status: "success" });

    await waitFor(() => {
      expect(onOrdered).toHaveBeenCalledWith(null);
    });
    expect(mocks.setupRoleSendingAction).toHaveBeenCalledTimes(1);
  });

  // A settled verdict is a refusal with a message attached rather than a race,
  // so it still holds the order however the CPL presses.
  it("holds the order on a settled taken verdict and says why", async () => {
    mocks.checkSendingDomainAction.mockResolvedValue({
      outcome: "taken",
      suggestions: ["warphiring.com"],
    });
    openSetupDialog();
    typePerson(1, {
      firstName: "Sarah",
      lastName: "Chen",
      localPart: "sarah",
      title: "Head of Talent",
    });
    const domain = screen.getByLabelText("Domain");
    domain.focus();

    fireEvent.blur(domain);

    expect(await screen.findByText("Taken")).toBeVisible();
    const confirm = screen.getByRole("button", { name: "Set up sending" });
    expect(confirm).toBeDisabled();
    expect(
      screen.getByText(
        "Someone already owns this domain. Pick an alternative below or edit the name.",
      ),
    ).toBeVisible();

    pressWithPointer(confirm);

    expect(mocks.setupRoleSendingAction).not.toHaveBeenCalled();
  });

  it("offers a taken domain's alternatives and checks the one picked", async () => {
    mocks.checkSendingDomainAction
      .mockResolvedValueOnce({
        outcome: "taken",
        suggestions: [],
      })
      .mockResolvedValueOnce({ outcome: "available" });
    mocks.loadSendingDomainSuggestions.mockResolvedValue([
      "warphiring.com",
      "warptalent.org",
    ]);
    openSetupDialog();
    typePerson(1, {
      firstName: "Sarah",
      lastName: "Chen",
      localPart: "sarah",
      title: "Head of Talent",
    });
    const domain = screen.getByLabelText("Domain");

    fireEvent.blur(domain);

    expect(await screen.findByText("Taken")).toBeVisible();
    expect(domain).toHaveAttribute("aria-invalid", "true");
    expect(
      screen.getByRole("button", { name: "Set up sending" }),
    ).toBeDisabled();
    const alternatives = await screen.findByRole("group", {
      name: "Available alternatives",
    });
    expect(
      within(alternatives)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["warphiring.com", "warptalent.org"]);

    fireEvent.click(
      within(alternatives).getByRole("button", { name: "Use warptalent.org" }),
    );

    expect(domain).toHaveValue("warptalent.org");
    expect(mocks.checkSendingDomainAction).toHaveBeenCalledTimes(2);
    expect(mocks.checkSendingDomainAction).toHaveBeenLastCalledWith(
      "warptalent.org",
    );
    expect(await screen.findByText("Available")).toBeVisible();
    expect(screen.getByText("@warptalent.org")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Set up sending" }),
    ).toBeEnabled();
  });

  it("shows taken and blocks setup while suggestions are still pending", async () => {
    mocks.checkSendingDomainAction.mockResolvedValue({
      outcome: "taken",
      suggestions: [],
    });
    let finish!: (suggestions: readonly string[]) => void;
    mocks.loadSendingDomainSuggestions.mockReturnValue(
      new Promise<readonly string[]>((resolve) => {
        finish = resolve;
      }),
    );
    openSetupDialog();
    typePerson(1, {
      firstName: "Sarah",
      lastName: "Chen",
      localPart: "sarah",
      title: "Recruiter",
    });
    fireEvent.blur(screen.getByLabelText("Domain"));
    expect(await screen.findByText("Taken")).toBeVisible();
    expect(screen.getByText(/Looking for alternatives/u)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Set up sending" }),
    ).toBeDisabled();
    expect(mocks.loadSendingDomainSuggestions).toHaveBeenCalledWith(
      "warpcareers.com",
    );
    fireEvent.blur(screen.getByLabelText("Domain"));
    expect(mocks.loadSendingDomainSuggestions).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish(["warphiring.com"]);
    });
    expect(
      screen.getByRole("button", { name: "Use warphiring.com" }),
    ).toBeVisible();
    expect(screen.getByText("Taken")).toBeVisible();
  });

  it("keeps a taken verdict when no suggestions can be fetched", async () => {
    mocks.checkSendingDomainAction.mockResolvedValue({
      outcome: "taken",
      suggestions: [],
    });
    mocks.loadSendingDomainSuggestions.mockResolvedValue([]);
    openSetupDialog();
    fireEvent.blur(screen.getByLabelText("Domain"));
    expect(
      await screen.findByText(
        "Someone already owns this domain. Edit the name and try another.",
      ),
    ).toBeVisible();
    expect(screen.getByText("Taken")).toBeVisible();
    expect(screen.queryByText("Not confirmed")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Set up sending" }),
    ).toBeDisabled();
  });

  it("ignores stale suggestions while a new domain check completes independently", async () => {
    mocks.checkSendingDomainAction
      .mockResolvedValueOnce({ outcome: "taken", suggestions: [] })
      .mockResolvedValueOnce({ outcome: "available" });
    let finish!: (suggestions: readonly string[]) => void;
    mocks.loadSendingDomainSuggestions.mockReturnValue(
      new Promise<readonly string[]>((resolve) => {
        finish = resolve;
      }),
    );
    openSetupDialog();
    const domain = screen.getByLabelText("Domain");
    fireEvent.blur(domain);
    expect(await screen.findByText("Taken")).toBeVisible();
    fireEvent.change(domain, { target: { value: "warptalent.org" } });
    fireEvent.blur(domain);
    expect(await screen.findByText("Available")).toBeVisible();
    await act(async () => {
      finish(["warphiring.com"]);
    });
    expect(screen.getByText("Available")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Use warphiring.com" }),
    ).not.toBeInTheDocument();
  });

  it("says a restricted domain cannot be ordered", async () => {
    mocks.checkSendingDomainAction.mockResolvedValue({ outcome: "restricted" });
    openSetupDialog();

    fireEvent.blur(screen.getByLabelText("Domain"));

    expect(await screen.findByText("Restricted")).toBeVisible();
    expect(screen.getByText(/cannot order this domain/iu)).toBeVisible();
    expect(screen.getByLabelText("Domain")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  // An outage is not a verdict: the CPL may still confirm and is told the
  // domain is confirmed when the order is placed.
  it("lets an unverified domain through with a note", async () => {
    mocks.checkSendingDomainAction.mockResolvedValue({ outcome: "unverified" });
    openSetupDialog();
    typePerson(1, {
      firstName: "Sarah",
      lastName: "Chen",
      localPart: "sarah",
      title: "Head of Talent",
    });

    fireEvent.blur(screen.getByLabelText("Domain"));

    expect(await screen.findByText("Not confirmed")).toBeVisible();
    expect(
      screen.getByText(/confirm it when the order is placed/iu),
    ).toBeVisible();
    expect(screen.getByLabelText("Domain")).toHaveAttribute(
      "aria-invalid",
      "false",
    );
    expect(
      screen.getByRole("button", { name: "Set up sending" }),
    ).toBeEnabled();
  });

  it("drops a stale verdict once the CPL edits the name", async () => {
    openSetupDialog();
    const domain = screen.getByLabelText("Domain");

    fireEvent.blur(domain);
    expect(await screen.findByText("Available")).toBeVisible();

    fireEvent.change(domain, { target: { value: "warprecruiting.com" } });

    expect(screen.queryByText("Available")).not.toBeInTheDocument();
    expect(availabilityStatus()).toBeEmptyDOMElement();
  });

  it("places a mailbox the simulation refused on its row", async () => {
    mocks.setupRoleSendingAction.mockResolvedValue({
      code: "order-refused",
      mailboxes: [{ position: 2, reason: "last_name_required" }],
      reason: "mailbox_invalid",
      status: "error",
    });
    openSetupDialog();
    fireEvent.click(
      screen.getByRole("button", { name: "Add another mailbox" }),
    );
    typePerson(1, {
      firstName: "Sarah",
      lastName: "Chen",
      localPart: "sarah",
      title: "Head of Talent",
    });
    typePerson(2, {
      firstName: "Priya",
      lastName: "Raman",
      localPart: "priya",
      title: "Recruiting Lead",
    });

    fireEvent.click(screen.getByRole("button", { name: "Set up sending" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The provider refused a mailbox. Check mailbox 2.",
    );
    const lastNames = screen.getAllByLabelText("Last name");
    expect(lastNames[1]).toHaveAttribute("aria-invalid", "true");
    expect(lastNames[0]).toHaveAttribute("aria-invalid", "false");
    expect(
      screen.getByText("The provider requires a last name for this mailbox."),
    ).toBeVisible();
  });

  it("places a domain the simulation refused on the domain field", async () => {
    mocks.setupRoleSendingAction.mockResolvedValue({
      code: "order-refused",
      mailboxes: [],
      reason: "domain_unavailable",
      status: "error",
    });
    openSetupDialog();
    typePerson(1, {
      firstName: "Sarah",
      lastName: "Chen",
      localPart: "sarah",
      title: "Head of Talent",
    });

    fireEvent.click(screen.getByRole("button", { name: "Set up sending" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /already taken/iu,
    );
    const domain = screen.getByLabelText("Domain");
    expect(domain).toHaveAttribute("aria-invalid", "true");

    // Editing the name retires the refusal; it described the old one.
    fireEvent.change(domain, { target: { value: "warprecruiting.com" } });
    expect(domain).toHaveAttribute("aria-invalid", "false");
  });

  it("hands the confirmed-at-order note to the card", async () => {
    mocks.setupRoleSendingAction.mockResolvedValue({
      code: "domain-ordered",
      note: "confirmed_at_order",
      status: "success",
    });
    const onOrdered = vi.fn();
    openSetupDialog(onOrdered);
    typePerson(1, {
      firstName: "Sarah",
      lastName: "Chen",
      localPart: "sarah",
      title: "Head of Talent",
    });

    fireEvent.click(screen.getByRole("button", { name: "Set up sending" }));

    await waitFor(() => {
      expect(onOrdered).toHaveBeenCalledWith("confirmed_at_order");
    });
  });
});

describe("adding a mailbox from the sending card", () => {
  beforeEach(() => {
    mocks.addRoleSendingMailboxAction.mockReset();
  });

  function retiredInbox(id: string): OutreachInboxView {
    return inbox({
      email: `gone-${id}@warpcareers.com`,
      id,
      isCampaignInbox: false,
      localPart: `gone-${id}`,
      sendable: false,
      unusableReason: "retired",
      warmupStatus: "retired",
    });
  }

  function liveInbox(id: string): OutreachInboxView {
    return notStartedInbox({
      email: `mailbox-${id}@warpcareers.com`,
      id,
      isCampaignInbox: false,
      localPart: `mailbox-${id}`,
    });
  }

  function addTrigger(): HTMLElement | null {
    return screen.queryByRole("button", { name: "Add mailbox" });
  }

  it.each([
    ["provisioning" as const],
    ["warming" as const],
    ["ready" as const],
  ])("offers the control on a %s domain below the ceiling", (status) => {
    renderWithIntl(
      <SendingSetupCard view={view({ domain: domain({ status }) })} />,
    );

    expect(addTrigger()).toBeVisible();
  });

  it.each([["requested" as const], ["failed" as const], ["retired" as const]])(
    "keeps existing-mailbox choices but disables ordering on a %s domain",
    (status) => {
      renderWithIntl(
        <SendingSetupCard view={view({ domain: domain({ status }) })} />,
      );

      expect(addTrigger()).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Add mailbox" }));
      expect(
        screen.getByRole("button", { name: "Order new mailbox" }),
      ).toBeDisabled();
    },
  );

  it("keeps existing-mailbox choices at the provisioned mailbox ceiling", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox(),
            liveInbox("22222222-2222-4222-8222-222222222222"),
            liveInbox("33333333-3333-4333-8333-333333333333"),
          ]),
        })}
      />,
    );

    expect(addTrigger()).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Add mailbox" }));
    expect(
      screen.getByRole("button", { name: "Order new mailbox" }),
    ).toBeDisabled();
  });

  it("does not count connected emails against purchased mailbox slots", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: [
            inbox(),
            liveInbox("22222222-2222-4222-8222-222222222222"),
            inbox({
              id: "33333333-3333-4333-8333-333333333333",
              origin: "client_connected",
              email: "owner@company.example",
              effectiveDailyCap: 75,
            }),
          ],
        })}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: sendingCopy.addMailbox.trigger }),
    );
    expect(
      screen.getByRole("button", {
        name: englishMessages.Product.Outreach.clientMailbox.options
          .provisioned,
      }),
    ).toBeEnabled();
  });

  // A retired mailbox keeps its address but does not count toward the ceiling,
  // which is how `private.add_role_sending_mailbox` counts them too.
  // The confirmation sits outside the collapsible detail, because a warmed
  // domain renders the card collapsed and the third mailbox closes the control.
  it("confirms a recorded mailbox on the card itself", async () => {
    mocks.addRoleSendingMailboxAction.mockResolvedValue({
      code: "mailbox-added",
      status: "success",
    });
    renderWithIntl(<SendingSetupCard view={view()} />);

    fireEvent.click(screen.getByRole("button", { name: "Add mailbox" }));
    fireEvent.click(screen.getByRole("button", { name: "Order new mailbox" }));
    fireEvent.change(screen.getByLabelText("Mailbox address"), {
      target: { value: "ana" },
    });
    fireEvent.change(screen.getByLabelText("First name"), {
      target: { value: "Ana" },
    });
    fireEvent.change(screen.getByLabelText("Last name"), {
      target: { value: "Diaz" },
    });
    fireEvent.change(screen.getByLabelText("Title"), {
      target: { value: "Recruiting Lead" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add mailbox" }));

    const announcement = await screen.findByRole("status");
    expect(announcement).toHaveAttribute("aria-live", "polite");
    expect(announcement).toHaveTextContent("nothing has been sent");
  });

  it("keeps the control while a third mailbox is only retired", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox(),
            liveInbox("22222222-2222-4222-8222-222222222222"),
            retiredInbox("44444444-4444-4444-8444-444444444444"),
          ]),
        })}
      />,
    );

    expect(addTrigger()).toBeVisible();
  });
});

describe("connected inbox sending setup", () => {
  it.each([true, false])(
    "shows real connected mailbox readiness without a domain: sendable %s",
    (sendable) => {
      renderWithIntl(
        <SendingSetupCard
          view={view({
            domain: null,
            summaryLine: null,
            inboxes: [
              inbox({
                origin: "client_connected",
                email: "owner@company.example",
                sendable,
                unusableReason: sendable ? null : "account_unavailable",
                effectiveDailyCap: 75,
                safeToSendAt: null,
                timeProgress: null,
              }),
            ],
          })}
        />,
      );
      expect(screen.getByText("owner@company.example")).toBeVisible();
      expect(
        screen.getByText(sendingCopy.connectedInbox.description),
      ).toBeVisible();
      expect(
        screen.getByText(
          sendable
            ? sendingCopy.connectedInbox.readyDescription
            : sendingCopy.connectedInbox.unavailable,
        ),
      ).toBeVisible();
      expect(
        screen.queryByText(sendingCopy.leadTimeTitle),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: sendingCopy.addMailbox.trigger }),
      ).toBeVisible();
    },
  );
});

describe("AddMailboxDialog", () => {
  beforeEach(() => {
    mocks.addRoleSendingMailboxAction.mockReset();
  });

  function openAddDialog() {
    return renderWithIntl(
      <AddMailboxDialog
        defaultOpen
        domainName="warpcareers.com"
        roleId="66666666-6666-4666-8666-666666666666"
      />,
    );
  }

  function typeMailbox(
    person: Readonly<{
      firstName: string;
      lastName: string;
      localPart: string;
      title: string;
    }>,
  ) {
    fireEvent.change(screen.getByLabelText("Mailbox address"), {
      target: { value: person.localPart },
    });
    fireEvent.change(screen.getByLabelText("First name"), {
      target: { value: person.firstName },
    });
    fireEvent.change(screen.getByLabelText("Last name"), {
      target: { value: person.lastName },
    });
    fireEvent.change(screen.getByLabelText("Title"), {
      target: { value: person.title },
    });
  }

  function hiddenValue(name: string): string | undefined {
    return document.querySelector<HTMLInputElement>(`input[name="${name}"]`)
      ?.value;
  }

  it("asks for one mailbox on the domain the Role already has", () => {
    openAddDialog();

    expect(screen.getAllByLabelText("Mailbox address")).toHaveLength(1);
    expect(screen.getByText("@warpcareers.com")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Add another mailbox" }),
    ).toBeNull();
    expect(screen.queryByLabelText("Domain")).toBeNull();
  });

  it("holds the confirmation until the mailbox names a person", () => {
    openAddDialog();

    const confirm = screen.getByRole("button", { name: "Add mailbox" });
    expect(confirm).toBeDisabled();

    typeMailbox({
      firstName: "Ana",
      lastName: "  ",
      localPart: "ana",
      title: "Recruiting Lead",
    });
    expect(confirm).toBeDisabled();

    typeMailbox({
      firstName: "Ana",
      lastName: "Diaz",
      localPart: "ana",
      title: "Recruiting Lead",
    });
    expect(confirm).toBeEnabled();
    expect(hiddenValue("localPart")).toBe("ana");
    expect(hiddenValue("firstName")).toBe("Ana");
    expect(hiddenValue("lastName")).toBe("Diaz");
    expect(hiddenValue("title")).toBe("Recruiting Lead");
    expect(hiddenValue("roleId")).toBe("66666666-6666-4666-8666-666666666666");
  });

  // An address another mailbox holds is a refusal about the address, so it is
  // shown on that input and nowhere else: with one mailbox in this dialog a
  // summary saying the same thing would only stutter.
  it("puts a taken address on the address field and shows no summary", async () => {
    mocks.addRoleSendingMailboxAction.mockResolvedValue({
      code: "local-part-taken",
      status: "error",
    });
    openAddDialog();
    typeMailbox({
      firstName: "Ana",
      lastName: "Diaz",
      localPart: "sarah",
      title: "Recruiting Lead",
    });

    fireEvent.click(screen.getByRole("button", { name: "Add mailbox" }));

    expect(
      await screen.findByText(
        "Another mailbox on this domain uses this address. Choose a different one.",
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("Mailbox address")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.change(screen.getByLabelText("Mailbox address"), {
      target: { value: "ana" },
    });
    expect(screen.getByLabelText("Mailbox address")).toHaveAttribute(
      "aria-invalid",
      "false",
    );
    expect(
      screen.queryByText(
        "Another mailbox on this domain uses this address. Choose a different one.",
      ),
    ).not.toBeInTheDocument();
  });

  // The field message is announced when the input takes focus, not when the
  // form returns, so a refusal with no summary must move focus to be heard.
  it("moves focus to the field a refusal names", async () => {
    mocks.addRoleSendingMailboxAction.mockResolvedValue({
      code: "invalid-inbox-fields",
      inboxFields: [{ field: "lastName", position: 1 }],
      status: "error",
    });
    openAddDialog();
    typeMailbox({
      firstName: "Ana",
      lastName: "Diaz",
      localPart: "ana",
      title: "Recruiting Lead",
    });

    fireEvent.click(screen.getByRole("button", { name: "Add mailbox" }));

    await waitFor(() => {
      expect(screen.getByLabelText("Last name")).toHaveFocus();
    });
    expect(screen.getByLabelText("Last name")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.change(screen.getByLabelText("Last name"), {
      target: { value: "Chen-Okafor" },
    });
    expect(screen.getByLabelText("Last name")).toHaveAttribute(
      "aria-invalid",
      "false",
    );
    expect(
      screen.queryByText("Enter a last name of up to 60 characters."),
    ).not.toBeInTheDocument();
  });

  // A refusal with no field to attach to keeps the summary; it is the only
  // place it could be said.
  it("reports a ceiling reached since the dialog opened", async () => {
    mocks.addRoleSendingMailboxAction.mockResolvedValue({
      code: "too-many-inboxes",
      status: "error",
    });
    openAddDialog();
    typeMailbox({
      firstName: "Ana",
      lastName: "Diaz",
      localPart: "ana",
      title: "Recruiting Lead",
    });

    fireEvent.click(screen.getByRole("button", { name: "Add mailbox" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      sendingCopy.addMailbox.feedback.tooManyMailboxes,
    );
    expect(screen.getByLabelText("Mailbox address")).toHaveAttribute(
      "aria-invalid",
      "false",
    );
  });

  // A recorded mailbox may be the Role's third, which closes this control, so
  // the dialog hands the news to the card and gets out of the way rather than
  // showing a confirmation it may be unmounted before anyone reads.
  it("closes and hands a recorded mailbox to the card", async () => {
    const onAdded = vi.fn();
    mocks.addRoleSendingMailboxAction.mockResolvedValue({
      code: "mailbox-added",
      status: "success",
    });
    renderWithIntl(
      <AddMailboxDialog
        defaultOpen
        domainName="warpcareers.com"
        onAdded={onAdded}
        roleId="66666666-6666-4666-8666-666666666666"
      />,
    );
    typeMailbox({
      firstName: "Ana",
      lastName: "Diaz",
      localPart: "ana",
      title: "Recruiting Lead",
    });

    fireEvent.click(screen.getByRole("button", { name: "Add mailbox" }));

    await waitFor(() => {
      expect(onAdded).toHaveBeenCalledOnce();
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("starts a fresh request after a mailbox was recorded", async () => {
    const requests: FormData[] = [];
    mocks.addRoleSendingMailboxAction.mockImplementation(
      async (_previous, formData: FormData) => {
        requests.push(formData);
        return { code: "mailbox-added", status: "success" } as const;
      },
    );
    openAddDialog();
    typeMailbox({
      firstName: "Ana",
      lastName: "Diaz",
      localPart: "ana",
      title: "Recruiting Lead",
    });
    fireEvent.click(screen.getByRole("button", { name: "Add mailbox" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Add mailbox" }));
    expect(screen.getByLabelText("Mailbox address")).toHaveValue("");
    typeMailbox({
      firstName: "Priya",
      lastName: "Nair",
      localPart: "priya",
      title: "Talent Partner",
    });
    fireEvent.click(screen.getByRole("button", { name: "Add mailbox" }));
    await waitFor(() => expect(requests).toHaveLength(2));

    expect(requests[1]!.get("localPart")).toBe("priya");
    expect(requests[1]!.get("idempotencyKey")).not.toBe(
      requests[0]!.get("idempotencyKey"),
    );
  });
});

describe("correcting who a mailbox sends as", () => {
  beforeEach(() => {
    mocks.updateSendingInboxIdentityAction.mockReset();
  });

  function editTrigger(email: string): HTMLElement | null {
    return screen.queryByRole("button", { name: `Edit ${email}` });
  }

  // A warmed domain renders the card collapsed, and the mailbox rows live in
  // the detail, so every case here opens it first.
  function renderExpanded(overrides: Partial<OutreachSendingView> = {}): void {
    renderWithIntl(<SendingSetupCard view={view(overrides)} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Toggle sending setup details" }),
    );
  }

  it("offers the correction on a mailbox that has never sent", () => {
    renderExpanded();

    expect(editTrigger("sarah@warpcareers.com")).toBeVisible();
    expect(
      screen.queryByText(/the person it sends as is part of that record/iu),
    ).toBeNull();
  });

  // Sent mail is attributed to the mailbox rather than to the name it went out
  // under, so the control disappears and the reason takes its place.
  it("replaces the control with an explanation once the mailbox has sent", () => {
    renderExpanded({ inboxes: Object.freeze([inbox({ hasSent: true })]) });

    expect(editTrigger("sarah@warpcareers.com")).toBeNull();
    expect(
      screen.getByText(/the person it sends as is part of that record/iu),
    ).toBeVisible();
  });

  it("offers no correction on a retired mailbox", () => {
    renderExpanded({
      inboxes: Object.freeze([
        inbox({
          sendable: false,
          unusableReason: "retired",
          warmupStatus: "retired",
        }),
      ]),
    });

    expect(editTrigger("sarah@warpcareers.com")).toBeNull();
  });

  it("opens with the stored person and shows the address as fixed", () => {
    renderExpanded();

    fireEvent.click(editTrigger("sarah@warpcareers.com")!);

    expect(screen.getByLabelText("First name")).toHaveValue("Sarah");
    expect(screen.getByLabelText("Last name")).toHaveValue("Chen");
    expect(screen.getByLabelText("Title")).toHaveValue("Head of Talent");
    expect(screen.queryByLabelText("Mailbox address")).toBeNull();
    expect(
      within(screen.getByRole("dialog")).getByText("sarah@warpcareers.com"),
    ).toBeVisible();
  });

  it("closes once the correction is recorded", async () => {
    mocks.updateSendingInboxIdentityAction.mockResolvedValue({
      code: "identity-updated",
      status: "success",
    });
    renderExpanded();

    fireEvent.click(editTrigger("sarah@warpcareers.com")!);
    fireEvent.change(screen.getByLabelText("Last name"), {
      target: { value: "Chen-Okafor" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(mocks.updateSendingInboxIdentityAction).toHaveBeenCalledOnce();
    });
    const submittedForm = mocks.updateSendingInboxIdentityAction.mock
      .calls[0]![1] as FormData;
    expect(submittedForm.get("expectedFirstName")).toBe("Sarah");
    expect(submittedForm.get("expectedLastName")).toBe("Chen");
    expect(submittedForm.get("expectedTitle")).toBe("Head of Talent");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("reports a mailbox that has sent since the dialog opened", async () => {
    mocks.updateSendingInboxIdentityAction.mockResolvedValue({
      code: "mailbox-has-sent",
      status: "error",
    });
    renderExpanded();

    fireEvent.click(editTrigger("sarah@warpcareers.com")!);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /this mailbox has sent since you opened this/iu,
    );
  });

  it("shows the winning identity after a concurrent edit", async () => {
    mocks.updateSendingInboxIdentityAction.mockResolvedValue({
      code: "mailbox-conflict",
      status: "error",
    });
    const rendered = renderWithIntl(<SendingSetupCard view={view()} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Toggle sending setup details" }),
    );
    fireEvent.click(editTrigger("sarah@warpcareers.com")!);
    fireEvent.change(screen.getByLabelText("Last name"), {
      target: { value: "Chen-Okafor" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /someone else changed this mailbox/iu,
    );

    rendered.rerender(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox({ lastName: "Chen-Smith", title: "Talent Director" }),
          ]),
        })}
      />,
    );

    expect(screen.getByLabelText("Last name")).toHaveValue("Chen-Smith");
    expect(screen.getByLabelText("Title")).toHaveValue("Talent Director");
  });

  // The same rule the other two dialogs follow: a refusal that names a field is
  // shown on that field and nowhere else, and focus moves there so it is
  // announced at all.
  it("moves focus to the field a refusal names and shows no summary", async () => {
    mocks.updateSendingInboxIdentityAction.mockResolvedValue({
      code: "invalid-inbox-fields",
      inboxFields: [{ field: "lastName", position: 1 }],
      status: "error",
    });
    renderExpanded();

    fireEvent.click(editTrigger("sarah@warpcareers.com")!);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(screen.getByLabelText("Last name")).toHaveFocus();
    });
    expect(screen.getByLabelText("Last name")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.change(screen.getByLabelText("Last name"), {
      target: { value: "Chen-Okafor" },
    });
    expect(screen.getByLabelText("Last name")).toHaveAttribute(
      "aria-invalid",
      "false",
    );
    expect(
      screen.queryByText("Enter a last name of up to 60 characters."),
    ).not.toBeInTheDocument();
  });
});

describe("choosing a different domain after a refused order", () => {
  const retiredMailboxes = Object.freeze([
    Object.freeze({
      firstName: "Sarah",
      lastName: "Chen",
      localPart: "sarah",
      title: "Head of Talent",
    }),
  ]);

  function refusedView(): OutreachSendingView {
    return view({
      domain: domain({
        failure: Object.freeze({
          code: "domain_unavailable",
          kind: "cpl_fixable",
        }),
        failureCode: "domain_unavailable",
        provisioningStartedAt: null,
        status: "failed",
      }),
      inboxes: Object.freeze([notStartedInbox()]),
      sendingCapacity: null,
      state: "order_failed",
      summaryLine: Object.freeze({
        kind: "needs_attention",
        reason: "domain_unavailable",
      }),
    });
  }

  beforeEach(() => {
    mocks.retireRoleSendingAction.mockReset();
    mocks.loadSendingDomainSuggestions.mockReset();
    mocks.loadSendingDomainSuggestions.mockResolvedValue([]);
    mocks.checkSendingDomainAction.mockReset();
    mocks.checkSendingDomainAction.mockResolvedValue({ outcome: "available" });
  });

  it("reopens the setup dialog with the mailboxes the retirement returned", async () => {
    mocks.retireRoleSendingAction.mockResolvedValue({
      code: "sending-retired",
      mailboxes: retiredMailboxes,
      status: "success",
    });
    const { rerender } = renderWithIntl(
      <SendingSetupCard view={refusedView()} />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Choose a different domain" }),
    );
    await waitFor(() => {
      expect(mocks.retireRoleSendingAction).toHaveBeenCalledOnce();
    });

    // The server action revalidates the tab, which is what re-renders the card
    // into its no-domain state; the test stands in for that render.
    rerender(
      <SendingSetupCard
        view={view({
          domain: null,
          inboxes: Object.freeze([]),
          sendingCapacity: null,
          state: "no_domain",
          summaryLine: null,
        })}
      />,
    );

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Mailbox address")).toHaveValue(
      "sarah",
    );
    expect(within(dialog).getByLabelText("First name")).toHaveValue("Sarah");
    expect(within(dialog).getByLabelText("Last name")).toHaveValue("Chen");
    expect(within(dialog).getByLabelText("Title")).toHaveValue(
      "Head of Talent",
    );
  });

  it("reports a refusal to retire without opening the setup dialog", async () => {
    mocks.retireRoleSendingAction.mockResolvedValue({
      code: "sending-has-sent",
      status: "error",
    });
    renderWithIntl(<SendingSetupCard view={refusedView()} />);

    fireEvent.click(
      screen.getByRole("button", { name: "Choose a different domain" }),
    );

    expect(
      await screen.findByText(/this domain has already sent mail/iu),
    ).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
