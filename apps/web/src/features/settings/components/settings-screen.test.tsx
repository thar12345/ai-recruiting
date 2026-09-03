import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/features/settings/member-actions", () => ({
  addMemberAction: vi.fn(),
  revokeMemberAction: vi.fn(),
}));

import { renderWithIntl } from "@/test/render-with-intl";

import { SettingsScreen } from "./settings-screen";
import type { SettingsConnectionView } from "@/features/settings/settings-connection-data";

const currentMemberId = "00000000-0000-4000-8000-000000000101";

const mailboxes = Object.freeze({
  failed: 1,
  notStarted: 4,
  paused: 2,
  ready: 5,
  warming: 3,
});

function connection(
  overrides: Partial<SettingsConnectionView> = {},
): SettingsConnectionView {
  return Object.freeze({
    lastCheckedAt: "2026-09-04T11:45:00.000Z",
    lastErrorCode: null,
    mailboxes,
    status: "connected",
    ...overrides,
  });
}

function render(view: SettingsConnectionView | null): void {
  renderWithIntl(
    <SettingsScreen
      connection={view}
      currentMemberId={currentMemberId}
      members={[]}
    />,
  );
}

function instantlyCard(): HTMLElement {
  const heading = screen.getByText("Instantly");
  const card = heading.closest("[data-slot='card']");
  if (card === null) throw new Error("The Instantly card is not rendered.");
  return card as HTMLElement;
}

describe("SettingsScreen connection cards", () => {
  it("renders a connected Instantly connection with its check time", () => {
    render(connection());
    const card = within(instantlyCard());

    expect(card.getByText("Connected")).toBeInTheDocument();
    expect(card.getByText(/^Last checked /u)).toBeInTheDocument();
    expect(card.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders an unprobed connection as not configured", () => {
    render(connection({ lastCheckedAt: null, status: "pending" }));
    const card = within(instantlyCard());

    expect(card.getByText("Not configured")).toBeInTheDocument();
    expect(
      card.getByText("Provena has not connected this provider yet."),
    ).toBeInTheDocument();
    expect(
      card.getByText("Provena has not checked this connection yet."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Connected")).not.toBeInTheDocument();
  });

  it("renders a degraded connection with the stored code as a warning", () => {
    render(connection({ lastErrorCode: "rate_limited", status: "degraded" }));
    const card = within(instantlyCard());

    expect(card.getByText("Degraded")).toBeInTheDocument();
    expect(card.getByRole("alert")).toHaveTextContent(
      "The provider is rate limiting Provena's checks.",
    );
    expect(screen.queryByText("Connected")).not.toBeInTheDocument();
  });

  it("names an unexplainable code as a problem rather than showing it raw", () => {
    render(connection({ lastErrorCode: "teapot_refused", status: "degraded" }));
    const card = within(instantlyCard());

    expect(card.getByRole("alert")).toHaveTextContent(
      "The provider reported a problem on the last check.",
    );
    expect(card.queryByText(/teapot_refused/u)).not.toBeInTheDocument();
  });

  it("renders a disconnected connection as destructive and notified", () => {
    render(
      connection({
        lastErrorCode: "provider_not_configured",
        status: "disconnected",
      }),
    );
    const card = within(instantlyCard());

    expect(card.getByText("Disconnected")).toBeInTheDocument();
    expect(card.getByRole("alert")).toHaveTextContent(
      "The provider is not configured for this environment. Provena has been notified.",
    );
    expect(screen.queryByText("Connected")).not.toBeInTheDocument();
  });

  it("names a refused credential on a disconnected connection", () => {
    render(
      connection({ lastErrorCode: "unauthorized", status: "disconnected" }),
    );

    expect(within(instantlyCard()).getByRole("alert")).toHaveTextContent(
      "The provider refused Provena's credential. Provena has been notified.",
    );
  });

  it("shows the mailbox counts that are not zero", () => {
    render(connection());
    const card = within(instantlyCard());

    expect(card.getByText("Ready")).toBeInTheDocument();
    expect(card.getByText("5")).toBeInTheDocument();
    expect(card.getByText("Warming")).toBeInTheDocument();
    expect(card.getByText("3")).toBeInTheDocument();
    expect(card.getByText("Not started")).toBeInTheDocument();
    expect(card.getByText("4")).toBeInTheDocument();
    expect(card.getByText("Paused")).toBeInTheDocument();
    expect(card.getByText("Failed")).toBeInTheDocument();
    expect(card.queryByText("No mailboxes yet.")).not.toBeInTheDocument();
  });

  it("says so when there is no mailbox to count", () => {
    render(
      connection({
        mailboxes: {
          failed: 0,
          notStarted: 0,
          paused: 0,
          ready: 0,
          warming: 0,
        },
      }),
    );
    const card = within(instantlyCard());

    expect(card.getByText("No mailboxes yet.")).toBeInTheDocument();
    expect(card.queryByText("Ready")).not.toBeInTheDocument();
  });

  it("reports an unreadable connection as unavailable, not as unconfigured", () => {
    render(null);
    const card = within(instantlyCard());

    expect(card.getByText("Status unavailable")).toBeInTheDocument();
    expect(card.getByRole("alert")).toHaveTextContent(
      "Connection status is temporarily unavailable. Try again.",
    );
    expect(screen.queryByText("Connected")).not.toBeInTheDocument();
    expect(card.queryByText("Not configured")).not.toBeInTheDocument();
  });

  it("keeps the connections without a slice explicitly unconnected", () => {
    render(connection());

    expect(screen.getByText("HeyReach")).toBeInTheDocument();
    expect(screen.getByText("Slack — Provena agent")).toBeInTheDocument();
    // The Instantly card is the only one that may say "Connected", and only
    // because a stored row says so.
    expect(screen.getAllByText("Connected")).toHaveLength(1);
    expect(screen.getAllByText("Not configured")).toHaveLength(2);
    expect(screen.queryByText("Healthy")).not.toBeInTheDocument();
  });
});

describe("SettingsScreen member allowlist", () => {
  it("keeps the connection cards readable when the member dependency fails", () => {
    renderWithIntl(
      <SettingsScreen
        connection={connection()}
        currentMemberId={currentMemberId}
        members={null}
      />,
    );

    expect(
      screen.getByText("Member access is temporarily unavailable. Try again."),
    ).toBeInTheDocument();
    expect(screen.getByText("Instantly")).toBeInTheDocument();
    expect(within(instantlyCard()).getByText("Connected")).toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: "Google email" }),
    ).not.toBeInTheDocument();
  });
});
