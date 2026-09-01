import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { CompanySendingRegister } from "./company-sending-register";

function inbox(overrides: Record<string, unknown> = {}) {
  return Object.freeze({
    dailyCap: null,
    dailyCapCeiling: 30,
    email: "recruiting@warpcareers.com",
    holdingRoleId: "66666666-6666-4666-8666-666666666666",
    holdingRoleTitle: "Sr SDR",
    inboxId: "11111111-1111-4111-8111-111111111111",
    localPart: "recruiting",
    providerAccountType: "dfy_mailbox",
    safeToSendAt: new Date("2026-08-20T00:00:00.000Z"),
    warmupHealthScore: 96,
    warmupStartedAt: new Date("2026-08-10T00:00:00.000Z"),
    warmupStatus: "ready",
    ...overrides,
  });
}

function domain(inboxes: readonly ReturnType<typeof inbox>[]) {
  return Object.freeze({
    domainId: "22222222-2222-4222-8222-222222222222",
    domainName: "warpcareers.com",
    inboxes: Object.freeze(inboxes),
    orderedAt: new Date("2026-08-01T00:00:00.000Z"),
    status: "ready",
  });
}

describe("the Company sending register", () => {
  // Naming the holder is the point: the cap belongs to the mailbox, so knowing
  // an inbox is spoken for is what stops a second Role being pointed at it.
  it("names the Role holding each inbox and marks the spares", () => {
    renderWithIntl(
      <CompanySendingRegister
        domains={[
          domain([
            inbox(),
            inbox({
              dailyCapCeiling: 20,
              email: "talent@warpcareers.com",
              holdingRoleId: null,
              holdingRoleTitle: null,
              inboxId: "33333333-3333-4333-8333-333333333333",
              localPart: "talent",
              providerAccountType: "airmail_mailbox",
              warmupStatus: "warming",
            }),
          ]),
        ]}
      />,
    );

    expect(screen.getByText("Held by Sr SDR")).toBeVisible();
    expect(screen.getByText(/unassigned/iu)).toBeVisible();
  });

  // The ceiling derives from the ordered account type, so two inboxes on one
  // domain can legitimately differ. A literal here is what made the fixture
  // card disagree with the Outreach tab.
  it("shows each inbox its own derived cap", () => {
    renderWithIntl(
      <CompanySendingRegister
        domains={[
          domain([
            inbox(),
            inbox({
              dailyCapCeiling: 20,
              email: "talent@warpcareers.com",
              inboxId: "33333333-3333-4333-8333-333333333333",
              localPart: "talent",
              providerAccountType: "airmail_mailbox",
            }),
          ]),
        ]}
      />,
    );

    expect(screen.getByText(/30\/day/iu)).toBeVisible();
    expect(screen.getByText(/20\/day/iu)).toBeVisible();
  });

  it("says an inbox with no account type has no cap yet", () => {
    renderWithIntl(
      <CompanySendingRegister
        domains={[
          domain([inbox({ dailyCapCeiling: null, providerAccountType: null })]),
        ]}
      />,
    );

    expect(screen.getByText(/no cap until/iu)).toBeVisible();
  });

  it("renders an empty state rather than a blank card", () => {
    renderWithIntl(<CompanySendingRegister domains={[]} />);

    expect(screen.getByText(/no sending infrastructure yet/iu)).toBeVisible();
  });
});
