import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  claimSendingInboxAction: vi.fn(),
  configureInboxDailyCapAction: vi.fn(),
  launchCampaignAction: vi.fn(),
  orderSendingDomainAction: vi.fn(),
}));

vi.mock("@/features/outreach/sending-actions", () => ({
  claimSendingInboxAction: mocks.claimSendingInboxAction,
  configureInboxDailyCapAction: mocks.configureInboxDailyCapAction,
  launchCampaignAction: mocks.launchCampaignAction,
  orderSendingDomainAction: mocks.orderSendingDomainAction,
}));

import { renderWithIntl } from "@/test/render-with-intl";

import { LaunchCard } from "./launch-card";
import { OrderDomainDialog } from "./order-domain-dialog";
import {
  SendingSetupCard,
  SendingSetupMissingRoleCard,
  SendingSetupUnavailableCard,
} from "./sending-setup-card";
import type {
  OutreachInboxView,
  OutreachSendingView,
} from "@/features/outreach/sending-view-model";

const now = new Date("2026-09-04T12:00:00.000Z");

function isoHoursBefore(hours: number): string {
  return new Date(now.getTime() - hours * 3_600_000).toISOString();
}

function inbox(overrides: Partial<OutreachInboxView> = {}): OutreachInboxView {
  return Object.freeze({
    configuredDailyCap: null,
    dailyCapCeiling: 30,
    effectiveDailyCap: 30,
    elapsedHours: 500,
    email: "recruiting@warpcareers.com",
    healthScore: 96,
    id: "11111111-1111-4111-8111-111111111111",
    isCampaignInbox: true,
    localPart: "recruiting",
    safeToSendAt: isoHoursBefore(404),
    sendable: true,
    slowRampEnabled: true,
    timeProgress: 1,
    unmet: [],
    unusableReason: null,
    warmupStatus: "ready",
    ...overrides,
  });
}

function view(
  overrides: Partial<OutreachSendingView> = {},
): OutreachSendingView {
  return Object.freeze({
    campaignId: "33333333-3333-4333-8333-333333333333",
    campaignInboxId: "11111111-1111-4111-8111-111111111111",
    campaignLockVersion: "0",
    companyName: "Warp",
    domain: Object.freeze({
      name: "warpcareers.com",
      orderedAt: isoHoursBefore(600),
      status: "ready",
    }),
    hiringManagerName: "Sarah Chen",
    inboxes: Object.freeze([inbox()]),
    launchGates: Object.freeze(["client_review", "published_members"] as const),
    minimumHealthScore: 90,
    minimumWarmupHours: 96,
    proposedDomainName: "warpcareers.com",
    proposedInboxLocalParts: Object.freeze(["recruiting"] as const),
    proposedSenderDisplayName: "Sarah Chen at Warp",
    proposedSignatureText: "Sarah Chen",
    publishedMemberCount: 0,
    sendingCapacity: 30,
    spareInboxes: Object.freeze([]),
    roleId: "66666666-6666-4666-8666-666666666666",
    senderDisplayName: "Sarah Chen at Warp",
    signatureText: "Sarah Chen",
    state: "ready",
    ...overrides,
  });
}

describe("SendingSetupCard", () => {
  beforeEach(() => {
    mocks.configureInboxDailyCapAction.mockReset();
    mocks.orderSendingDomainAction.mockReset();
  });

  it("offers the order flow when no domain has been ordered", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          campaignId: null,
          campaignInboxId: null,
          campaignLockVersion: null,
          domain: null,
          inboxes: Object.freeze([]),
          state: "no_domain",
        })}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Order sending domain" }),
    ).toBeEnabled();
    expect(screen.getByText(/no sending domain yet/iu)).toBeVisible();
  });

  // PRD V1-OUT-26/27: the card shows the status, both operands, and the date.
  // PRD V1-OUT-5: the cap belongs to the mailbox, so a Role holding two inboxes
  // has both their caps. Showing one ceiling would understate it and hide that
  // more volume needs another mailbox rather than a setting.
  // A second Role at a Company whose domain is already sending. It holds no
  // inbox, and the Company plainly has a domain - so telling it there is no
  // domain, and offering to order another, would be false twice over.
  it("offers a warm spare rather than a second domain", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([]),
          sendingCapacity: null,
          spareInboxes: Object.freeze([
            inbox({
              email: "talent@warpcareers.com",
              id: "77777777-7777-4777-8777-777777777777",
              localPart: "talent",
            }),
          ]),
        })}
      />,
    );

    expect(screen.getByText(/this role has no inbox yet/iu)).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: "Use talent@warpcareers.com for this role",
      }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Order sending domain" }),
    ).toBeNull();
  });

  // With every inbox held, the honest answer is that another mailbox has to be
  // bought and warmed - not that a button will fix it.
  it("says another mailbox must be ordered when no spare is free", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([]),
          sendingCapacity: null,
          spareInboxes: Object.freeze([]),
        })}
      />,
    );

    expect(screen.getByText(/no warmed inbox is free/iu)).toBeVisible();
    expect(screen.getByText(/warms for 4 days/iu)).toBeVisible();
  });

  // A Role that already sends can still be short of capacity, and capacity is
  // the sum of the caps it holds. Hiding the spare once the first inbox lands
  // would make that sum unreachable past one term.
  it("offers a free spare to a Role that already holds an inbox", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox({ sendable: false, warmupStatus: "warming" }),
          ]),
          sendingCapacity: null,
          state: "warming",
          spareInboxes: Object.freeze([
            inbox({
              email: "talent@warpcareers.com",
              id: "77777777-7777-4777-8777-777777777777",
              localPart: "talent",
            }),
          ]),
        })}
      />,
    );

    expect(screen.getByText(/add another inbox/iu)).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: "Use talent@warpcareers.com for this role",
      }),
    ).toBeEnabled();
  });

  it("shows the Role's capacity as the sum of the inboxes it holds", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox(),
            inbox({
              dailyCapCeiling: 20,
              effectiveDailyCap: 20,
              email: "talent@warpcareers.com",
              id: "77777777-7777-4777-8777-777777777777",
              localPart: "talent",
            }),
          ]),
          sendingCapacity: 50,
        })}
      />,
    );

    // The summary composes several fragments, so match the element's own text.
    expect(
      screen.getByText(
        (_, element) =>
          element?.textContent?.includes("50 per day across 2 inboxes") ===
          true,
        { selector: "[data-slot='card-description']" },
      ),
    ).toBeVisible();
  });

  it("says a Role with nothing sendable has no capacity yet", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox({
              effectiveDailyCap: null,
              healthScore: 61,
              sendable: false,
              unmet: Object.freeze(["health_below_threshold" as const]),
              warmupStatus: "warming",
            }),
          ]),
          sendingCapacity: null,
        })}
      />,
    );

    expect(
      screen.getByText(
        (_, element) =>
          element?.textContent?.toLowerCase().includes("no capacity yet") ===
          true,
        { selector: "[data-slot='card-description']" },
      ),
    ).toBeVisible();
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
          state: "warming",
        })}
      />,
    );

    expect(screen.getByText(/24 of 96 hours warmed/iu)).toBeVisible();
  });

  // PRD V1-OUT-5: no account type means no cap, and the card says so rather
  // than offering a control that cannot work.
  it("refuses to offer a cap control without a provider account type", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox({
              dailyCapCeiling: null,
              effectiveDailyCap: null,
              sendable: false,
              unusableReason: "account_type_unknown",
            }),
          ]),
        })}
      />,
    );

    expect(screen.getByText("No daily cap yet")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Lower cap" }),
    ).not.toBeInTheDocument();
  });

  it("caps the cap input at the effective cap so it can only go down", () => {
    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox({
              configuredDailyCap: 12,
              effectiveDailyCap: 12,
              sendable: false,
              unmet: Object.freeze(["health_below_threshold"] as const),
              warmupStatus: "warming",
            }),
          ]),
          state: "warming",
        })}
      />,
    );

    const input = screen.getByLabelText(
      "Daily cap for recruiting@warpcareers.com",
    );

    expect(input).toHaveAttribute("max", "12");
    expect(input).toHaveAttribute("min", "1");
    expect(screen.getByText(/only lowers the cap/iu)).toBeVisible();
  });

  // The wireframe collapses the setup card once an inbox is warmed, and opens
  // it while the CPL is still waiting on one.
  // A freshly ordered domain has handed nothing to a provider, so no clock is
  // running. Labelling it "Warming up" invites the CPL to wait for a date that
  // will never arrive, so the badge distinguishes the two.
  it("does not claim a freshly ordered domain is warming", () => {
    const { unmount } = renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox({
              elapsedHours: null,
              healthScore: null,
              safeToSendAt: null,
              sendable: false,
              timeProgress: null,
              unusableReason: "account_type_unknown",
              warmupStatus: "not_started",
            }),
          ]),
        })}
      />,
    );

    expect(screen.getByText("Ordered, not started")).toBeVisible();
    expect(screen.queryByText("Warming up")).toBeNull();
    unmount();

    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox({ sendable: false, warmupStatus: "warming" }),
          ]),
        })}
      />,
    );

    expect(screen.getByText("Warming up")).toBeVisible();
    expect(screen.queryByText("Ordered, not started")).toBeNull();
  });

  it("collapses once an inbox is warmed and stays open while warming", () => {
    const { unmount } = renderWithIntl(<SendingSetupCard view={view()} />);

    expect(
      screen.queryByLabelText("Daily cap for recruiting@warpcareers.com"),
    ).not.toBeInTheDocument();
    unmount();

    renderWithIntl(
      <SendingSetupCard
        view={view({
          inboxes: Object.freeze([
            inbox({ sendable: false, warmupStatus: "warming" }),
          ]),
          state: "warming",
        })}
      />,
    );

    expect(
      screen.getByLabelText("Daily cap for recruiting@warpcareers.com"),
    ).toBeVisible();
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

  // PRD V1-OUT-4 is a hard block, and PRD V1-OUT-28/16 are separate blocks. The
  // card must not imply the warm-up gate is the only one.
  it("shows all three gates and disables launch while any is unmet", () => {
    renderWithIntl(<LaunchCard view={view()} />);

    expect(screen.getByLabelText("Warmed inbox")).toBeChecked();
    expect(screen.getByLabelText("Client reviewed")).not.toBeChecked();
    expect(screen.getByLabelText("Candidates published")).not.toBeChecked();
    expect(
      screen.getByRole("button", { name: "Launch campaign" }),
    ).toBeDisabled();
    expect(screen.getByText("2 gates are not met.")).toBeVisible();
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
          state: "warming",
        })}
      />,
    );

    expect(screen.getByLabelText("Warmed inbox")).not.toBeChecked();
    expect(
      screen.getByRole("button", { name: "Launch campaign" }),
    ).toBeDisabled();
  });

  it("enables launch only when no gate remains", () => {
    renderWithIntl(
      <LaunchCard
        view={view({
          launchGates: Object.freeze([]),
          publishedMemberCount: 22,
        })}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Launch campaign" }),
    ).toBeEnabled();
    expect(screen.getByText("All launch gates are complete.")).toBeVisible();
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

  it("reports the live campaign rather than its gates", () => {
    renderWithIntl(
      <LaunchCard
        view={view({ launchGates: Object.freeze([]), state: "live" })}
      />,
    );

    expect(screen.getByText("The campaign is live")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Launch campaign" }),
    ).not.toBeInTheDocument();
  });
});

// PRD V1-OUT-1: `{client}careers.com` is the proposal the CPL starts from, not
// a constraint. Nothing below this component restricts the suffix, so a client
// who wants a different lookalike is an edit rather than a code change.
describe("OrderDomainDialog", () => {
  beforeEach(() => {
    mocks.orderSendingDomainAction.mockReset();
  });

  function openOrderDialog() {
    return renderWithIntl(
      <OrderDomainDialog
        defaultOpen
        view={view({
          campaignId: null,
          campaignInboxId: null,
          campaignLockVersion: null,
          domain: null,
          inboxes: Object.freeze([]),
          state: "no_domain",
        })}
      />,
    );
  }

  it("proposes the lookalike domain and lets the CPL replace it", () => {
    openOrderDialog();

    const domain = screen.getByLabelText("Domain");
    expect(domain).toHaveValue("warpcareers.com");

    fireEvent.change(domain, { target: { value: "warprecruiting.com" } });

    expect(domain).toHaveValue("warprecruiting.com");
    expect(domain).toHaveAttribute("name", "domainName");
    // The inbox preview follows the edited domain rather than the proposal.
    expect(
      screen.getByDisplayValue("recruiting@warprecruiting.com"),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Order domain and inboxes" }),
    ).toBeEnabled();
  });

  it("refuses a malformed domain before the action is called", () => {
    openOrderDialog();

    const domain = screen.getByLabelText("Domain");
    fireEvent.change(domain, { target: { value: "https://warp" } });

    expect(domain).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/enter a domain name/iu)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Order domain and inboxes" }),
    ).toBeDisabled();
    expect(mocks.orderSendingDomainAction).not.toHaveBeenCalled();
  });
});
