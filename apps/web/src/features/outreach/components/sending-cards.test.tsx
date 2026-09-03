import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  launchCampaignAction: vi.fn(),
  setupRoleSendingAction: vi.fn(),
}));

vi.mock("@/features/outreach/sending-actions", () => ({
  launchCampaignAction: mocks.launchCampaignAction,
  setupRoleSendingAction: mocks.setupRoleSendingAction,
}));

import { renderWithIntl } from "@/test/render-with-intl";

import { LaunchCard } from "./launch-card";
import {
  SendingSetupCard,
  SendingSetupMissingRoleCard,
  SendingSetupUnavailableCard,
} from "./sending-setup-card";
import { SetupSendingDialog } from "./setup-sending-dialog";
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
    effectiveDailyCap: 15,
    elapsedHours: 500,
    email: "sarah@warpcareers.com",
    healthScore: 96,
    id: "11111111-1111-4111-8111-111111111111",
    isCampaignInbox: true,
    localPart: "sarah",
    safeToSendAt: isoHoursBefore(404),
    sendable: true,
    sendsAs: "Sarah Chen",
    signatureText: "Sarah Chen\nWarp",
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
    proposedInboxLocalParts: Object.freeze([] as const),
    proposedFirstName: "Sarah",
    proposedLastName: "Chen",
    proposedSignatureText: "Sarah Chen\nWarp",
    publishedMemberCount: 0,
    roleId: "66666666-6666-4666-8666-666666666666",
    sendingCapacity: 15,
    state: "ready",
    ...overrides,
  });
}

describe("SendingSetupCard", () => {
  beforeEach(() => {
    mocks.setupRoleSendingAction.mockReset();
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
        })}
      />,
    );

    expect(screen.getByRole("button", { name: "Setup Sending" })).toBeEnabled();
    expect(screen.getByText(/no sending domain yet/iu)).toBeVisible();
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
              signatureText: "Priya",
              warmupStatus: "warming",
            }),
          ]),
          sendingCapacity: null,
          state: "warming",
        })}
      />,
    );

    expect(screen.getByText("Sarah Chen")).toBeVisible();
    expect(screen.getByText("sarah@warpcareers.com")).toBeVisible();
    expect(screen.getByText("Priya Raman")).toBeVisible();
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
        })}
      />,
    );

    expect(screen.getByText("No mailboxes yet")).toBeVisible();
    expect(screen.getByText(/has no mailboxes/iu)).toBeVisible();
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
              signatureText: "Priya",
            }),
            inbox({
              email: "tom@warpcareers.com",
              id: "88888888-8888-4888-8888-888888888888",
              isCampaignInbox: false,
              localPart: "tom",
              sendsAs: "Tom Alvarez",
              signatureText: "Tom",
            }),
          ]),
          sendingCapacity: 45,
        })}
      />,
    );

    // The summary composes several fragments, so match the element's own text.
    expect(
      screen.getByText(
        (_, element) => element?.textContent?.includes("45 per day") === true,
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
              warmupStatus: "not_started",
            }),
          ]),
          sendingCapacity: null,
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
          sendingCapacity: null,
        })}
      />,
    );

    expect(screen.getByText("Warming up")).toBeVisible();
    expect(screen.queryByText("Ordered, not started")).toBeNull();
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
          sendingCapacity: null,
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
describe("SetupSendingDialog", () => {
  beforeEach(() => {
    mocks.setupRoleSendingAction.mockReset();
  });

  function openSetupDialog() {
    return renderWithIntl(
      <SetupSendingDialog
        defaultOpen
        view={view({
          campaignId: null,
          campaignInboxId: null,
          campaignLockVersion: null,
          domain: null,
          inboxes: Object.freeze([]),
          sendingCapacity: null,
          state: "no_domain",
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
      signatureText: string;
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
    fireEvent.change(screen.getAllByLabelText("Signs off as")[index]!, {
      target: { value: person.signatureText },
    });
  }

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
      signatureText: "Sarah Chen",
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
          signatureText: "Sarah Chen",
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
    expect(screen.getAllByLabelText("Signs off as")).toHaveLength(2);

    typePerson(1, {
      firstName: "Sarah",
      lastName: "  ",
      localPart: "sarah",
      signatureText: "Sarah Chen",
    });
    typePerson(2, {
      firstName: "Priya",
      lastName: "Raman",
      localPart: "priya",
      signatureText: "Priya Raman",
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
      signatureText: "Sarah Chen",
    });
    typePerson(2, {
      firstName: "Priya",
      lastName: "Raman",
      localPart: "priya",
      signatureText: "Priya Raman",
    });

    fireEvent.click(screen.getByRole("button", { name: "Set up sending" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Check mailbox 2.",
    );
    const lastNames = screen.getAllByLabelText("Last name");
    expect(lastNames[1]).toHaveAttribute("aria-invalid", "true");
    expect(lastNames[0]).toHaveAttribute("aria-invalid", "false");
    expect(
      screen.getByText("Enter a last name of up to 60 characters."),
    ).toBeVisible();
  });

  it("refuses a malformed domain before the action is called", () => {
    openSetupDialog();

    typePerson(1, {
      firstName: "Sarah",
      lastName: "Chen",
      localPart: "sarah",
      signatureText: "Sarah Chen",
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

  // A Role holds at most three mailboxes: three at fifteen a day is the
  // forty-five the weekly approval target assumes.
  it("stops the CPL adding a fourth mailbox", () => {
    openSetupDialog();

    const add = screen.getByRole("button", { name: "Add another mailbox" });
    fireEvent.click(add);
    fireEvent.click(add);

    expect(screen.getAllByLabelText("Mailbox address")[2]).toBeVisible();
    expect(add).toBeDisabled();
  });
});
