import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { CompanySendingRegister } from "./company-sending-register";

function inbox(overrides: Record<string, unknown> = {}) {
  return Object.freeze({
    email: "sarah@warpcareers.com",
    firstName: "Sarah",
    holdingRoleId: "66666666-6666-4666-8666-666666666666",
    holdingRoleTitle: "Sr SDR",
    inboxId: "11111111-1111-4111-8111-111111111111",
    lastName: "Chen",
    localPart: "sarah",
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
  // Naming the Role is the point: a domain belongs to exactly one Role, so
  // every mailbox on it is that Role's and no second Role can be pointed at it.
  it("names the Role each domain was set up for", () => {
    renderWithIntl(
      <CompanySendingRegister
        domains={[
          domain([
            inbox(),
            inbox({
              email: "priya@warpcareers.com",
              inboxId: "33333333-3333-4333-8333-333333333333",
              localPart: "priya",
              firstName: "Priya",
              lastName: "Raman",
              warmupStatus: "warming",
            }),
          ]),
        ]}
      />,
    );

    expect(screen.getAllByText("Set up for Sr SDR")).toHaveLength(2);
  });

  // Every mailbox sends the same number a day, so the person is what separates
  // one from another and is what this card exists to show.
  it("names the person each mailbox sends as", () => {
    renderWithIntl(
      <CompanySendingRegister
        domains={[
          domain([
            inbox(),
            inbox({
              email: "priya@warpcareers.com",
              inboxId: "33333333-3333-4333-8333-333333333333",
              localPart: "priya",
              firstName: "Priya",
              lastName: "Raman",
            }),
          ]),
        ]}
      />,
    );

    expect(screen.getByText("Sends as Sarah Chen")).toBeVisible();
    expect(screen.getByText("Sends as Priya Raman")).toBeVisible();
  });

  it("renders an empty state rather than a blank card", () => {
    renderWithIntl(<CompanySendingRegister domains={[]} />);

    expect(screen.getByText(/no sending infrastructure yet/iu)).toBeVisible();
  });
});
