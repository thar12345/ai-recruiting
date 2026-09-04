import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { CompanySendingDomainSnapshot } from "@provena/application";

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

function domain(
  inboxes: readonly ReturnType<typeof inbox>[],
  overrides: Partial<CompanySendingDomainSnapshot> = {},
): CompanySendingDomainSnapshot {
  return Object.freeze({
    domainId: "22222222-2222-4222-8222-222222222222",
    domainName: "warpcareers.com",
    failureCode: null,
    inboxes: Object.freeze(inboxes),
    orderedAt: new Date("2026-08-01T00:00:00.000Z"),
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

  // The register speaks the Outreach tab's vocabulary, derived by the same
  // rule from the stored domain status first and the mailboxes second. Every
  // badge carries an icon beside its colour.
  describe("the domain state", () => {
    const notStarted = () =>
      inbox({
        safeToSendAt: null,
        warmupHealthScore: null,
        warmupStartedAt: null,
        warmupStatus: "not_started",
      });

    it.each([
      ["Ordering", "requested"],
      ["Provisioning", "provisioning"],
      ["Needs attention", "failed"],
    ] as const)("reads %s from the stored domain status", (label, status) => {
      renderWithIntl(
        <CompanySendingRegister
          domains={[domain([notStarted()], { status })]}
        />,
      );

      const badge = badgeNamed(label);
      expect(badge).toBeVisible();
      expect(badge.querySelector("svg")).not.toBeNull();
    });

    it("reads warming and ready from the mailboxes once the domain is past the order", () => {
      const { unmount } = renderWithIntl(
        <CompanySendingRegister
          domains={[
            domain([inbox({ warmupStatus: "warming" })], { status: "ready" }),
          ]}
        />,
      );

      // The domain badge and the mailbox badge both read Warming.
      expect(screen.getAllByText("Warming")).toHaveLength(2);
      expect(screen.queryByText("Ready")).toBeNull();
      unmount();

      renderWithIntl(
        <CompanySendingRegister
          domains={[
            domain(
              [
                inbox(),
                inbox({
                  email: "priya@warpcareers.com",
                  inboxId: "33333333-3333-4333-8333-333333333333",
                  warmupStatus: "warming",
                }),
              ],
              { status: "warming" },
            ),
          ]}
        />,
      );

      // The domain badge and the warm mailbox both read Ready; the warming
      // mailbox keeps its own word.
      expect(screen.getAllByText("Ready")).toHaveLength(2);
      expect(badgeNamed("Warming")).toBeVisible();
      for (const badge of document.querySelectorAll("[data-slot='badge']")) {
        if (badge.textContent?.startsWith("Sends as")) continue;
        expect(badge.querySelector("svg")).not.toBeNull();
      }
    });

    it("says a domain holding no mailbox needs attention", () => {
      renderWithIntl(
        <CompanySendingRegister domains={[domain([], { status: "ready" })]} />,
      );

      expect(badgeNamed("No mailboxes")).toBeVisible();
    });
  });

  describe("a failed order", () => {
    it("sends a CPL-fixable refusal to the role's Outreach tab", () => {
      renderWithIntl(
        <CompanySendingRegister
          domains={[
            domain([], { failureCode: "domain_unavailable", status: "failed" }),
          ]}
        />,
      );

      expect(screen.getByRole("alert")).toHaveTextContent(
        "Needs a change from the role's Outreach tab: domain unavailable.",
      );
    });

    it("says Provena has been notified of a payment failure", () => {
      renderWithIntl(
        <CompanySendingRegister
          domains={[
            domain([], { failureCode: "payment_failed", status: "failed" }),
          ]}
        />,
      );

      expect(screen.getByRole("alert")).toHaveTextContent(
        "Provena has been notified: payment failed.",
      );
      expect(screen.queryByRole("button")).toBeNull();
    });

    it("hands a failure with no recorded reason to Provena", () => {
      renderWithIntl(
        <CompanySendingRegister domains={[domain([], { status: "failed" })]} />,
      );

      expect(screen.getByRole("alert")).toHaveTextContent(
        "Provena has been notified: order refused.",
      );
    });

    it("raises no alert on a domain that has not failed", () => {
      renderWithIntl(<CompanySendingRegister domains={[domain([inbox()])]} />);

      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("names every mailbox status with a word and an icon", () => {
    renderWithIntl(
      <CompanySendingRegister
        domains={[
          domain([
            inbox({ warmupStatus: "not_started" }),
            inbox({
              inboxId: "33333333-3333-4333-8333-333333333333",
              warmupStatus: "paused",
            }),
            inbox({
              inboxId: "44444444-4444-4444-8444-444444444444",
              warmupStatus: "failed",
            }),
          ]),
        ]}
      />,
    );

    for (const label of ["Not started", "Paused", "Failed"]) {
      expect(badgeNamed(label).querySelector("svg")).not.toBeNull();
    }
  });
});
