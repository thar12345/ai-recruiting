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
    releasedAt: null,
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

    expect(screen.getByText(/no sending domains yet/iu)).toBeVisible();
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

  // Archiving a Role releases its mailboxes but they still exist with the
  // provider and still cost money, so the register keeps listing them and says
  // they are released rather than reading their warm-up status.
  describe("a released mailbox", () => {
    const released = (overrides: Record<string, unknown> = {}) =>
      inbox({ releasedAt: new Date("2026-12-05T10:00:00.000Z"), ...overrides });

    it("reads as released from its Role rather than ready for it", () => {
      renderWithIntl(
        <CompanySendingRegister domains={[domain([released()])]} />,
      );

      expect(screen.getByText("sarah@warpcareers.com")).toBeVisible();
      expect(screen.getByText("Released from Sr SDR")).toBeVisible();
      expect(screen.queryByText("Set up for Sr SDR")).toBeNull();
      expect(screen.queryByText("Ready")).toBeNull();
      expect(screen.queryByText(/safe to send/iu)).toBeNull();
      // A released mailbox sends for no Role, so it names no sender.
      expect(screen.queryByText(/sends as/iu)).toBeNull();
      // The domain badge and the mailbox badge both read Released, each with
      // an icon beside its colour.
      const badges = screen
        .getAllByText("Released")
        .map((label) => label.closest("[data-slot='badge']"));
      expect(badges).toHaveLength(2);
      for (const badge of badges) {
        expect(badge?.querySelector("svg")).not.toBeNull();
      }
    });

    it.each(["requested", "provisioning", "warming", "ready"] as const)(
      "never reads a %s domain whose mailboxes are all released as anything but released",
      (status) => {
        renderWithIntl(
          <CompanySendingRegister
            domains={[
              domain(
                [
                  released(),
                  released({
                    email: "priya@warpcareers.com",
                    inboxId: "33333333-3333-4333-8333-333333333333",
                    warmupStatus: "warming",
                  }),
                ],
                { status },
              ),
            ]}
          />,
        );

        expect(screen.getAllByText("Released")).toHaveLength(3);
        for (const label of [
          "Ready",
          "Warming",
          "Ordering",
          "Provisioning",
          "No mailboxes",
        ]) {
          expect(screen.queryByText(label)).toBeNull();
        }
      },
    );

    it("raises no failure alert on a domain its archived Role released", () => {
      renderWithIntl(
        <CompanySendingRegister
          domains={[
            domain([released({ warmupStatus: "not_started" })], {
              failureCode: "domain_unavailable",
              status: "failed",
            }),
          ]}
        />,
      );

      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByText("Needs attention")).toBeNull();
    });

    it("reads a domain from the mailboxes its Role still holds", () => {
      renderWithIntl(
        <CompanySendingRegister
          domains={[
            domain([
              released(),
              inbox({
                email: "priya@warpcareers.com",
                inboxId: "33333333-3333-4333-8333-333333333333",
                warmupStatus: "warming",
              }),
            ]),
          ]}
        />,
      );

      // The released mailbox is warm, but only the held one counts, so the
      // domain and the held mailbox both read Warming.
      expect(screen.getAllByText("Warming")).toHaveLength(2);
      expect(screen.getAllByText("Released")).toHaveLength(1);
      expect(screen.queryByText("Ready")).toBeNull();
      expect(screen.getByText("Set up for Sr SDR")).toBeVisible();
      expect(screen.getByText("Released from Sr SDR")).toBeVisible();
      // Both fixtures send as Sarah Chen; only the held mailbox names her.
      expect(screen.getAllByText("Sends as Sarah Chen")).toHaveLength(1);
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
