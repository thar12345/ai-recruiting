import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";
import { SendingHealth } from "./sending-health";

const connection = {
  globalUnmatchedReplyCount: 2,
  lastCheckedAt: "2026-09-10T12:00:00Z",
  lastErrorCode: null,
  mailboxes: { failed: 0, notStarted: 0, paused: 1, ready: 0, warming: 0 },
  status: "connected" as const,
  webhookState: "lagging" as const,
};
const health = {
  kind: "available" as const,
  generatedAt: "2026-09-10T12:00:00Z",
  operatorAttentionCount: 1,
  today: {
    kind: "measured" as const,
    allowance: 30,
    carriedOver: 2,
    mailboxCount: 1,
    over: false,
    released: 14,
    sent: 12,
  },
  mailboxes: [
    {
      roleId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      sendingInboxId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      email: "sender@example.test",
      today: {
        kind: "measured" as const,
        allowance: 30,
        carriedOver: 2,
        policyDay: "2026-09-10",
        rampDay: 3,
        released: 14,
        sent: 12,
        over: false,
      },
      sevenDay: { kind: "unknown" as const },
      allTime: {
        kind: "measured" as const,
        bounceRate: 0.01,
        bounced: 2,
        sent: 200,
      },
      complaints: {
        kind: "unavailable" as const,
        reason: "capability_unavailable" as const,
      },
      halt: {
        kind: "halted" as const,
        haltedAt: "2026-09-10T11:00:00Z",
        rate: 0.03,
        reason: "bounce_rate" as const,
        windowSent: 60,
      },
      waitingCandidateCount: 3,
      bounceRateThreshold: 0.02,
      complaintRateThreshold: 0.001,
      minimumWindowSends: 50,
    },
  ],
};

describe("SendingHealth", () => {
  it("links every unmatched reply to Triage under All roles when the inbox is open", () => {
    renderWithIntl(
      <SendingHealth
        connection={connection}
        health={health}
        triageInboxEnabled
      />,
    );
    expect(
      screen.getByRole("link", { name: "2 unmatched replies" }),
    ).toHaveAttribute("href", "/triage?tab=unmatched&scope=all_roles");
    expect(
      screen.queryByText(/Reply matching in Triage is not available yet/u),
    ).not.toBeInTheDocument();
  });

  it("keeps the unmatched copy and no Triage link while the inbox is closed", () => {
    renderWithIntl(
      <SendingHealth
        connection={connection}
        health={{ kind: "unavailable" as const }}
      />,
    );
    expect(
      screen.getByText(/Reply matching in Triage is not available yet/u),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("renders lag, actual sending, incomplete coverage and operator truth", () => {
    renderWithIntl(<SendingHealth connection={connection} health={health} />);
    expect(screen.getByText(/Webhooks: lagging/u)).toBeInTheDocument();
    expect(screen.getAllByText(/14 released/u)).toHaveLength(2);
    expect(screen.getAllByText(/2 carried over/u)).toHaveLength(2);
    expect(screen.getByText(/Bounce rate unavailable/u)).toBeInTheDocument();
    expect(screen.getByText(/Complaints unavailable/u)).toBeInTheDocument();
    expect(
      screen.getByText(/Sending from sender@example.test is paused/u),
    ).toBeInTheDocument();
    expect(screen.getByText(/2 email replies await/u)).toBeInTheDocument();
    expect(screen.getByText(/1 sending item needs/u)).toBeInTheDocument();
  });

  it("uses a keyboard-operable pressed-state rate window", () => {
    renderWithIntl(<SendingHealth connection={connection} health={health} />);
    const allTime = screen.getByRole("button", { name: "All time" });
    expect(allTime).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(allTime);
    expect(allTime).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/1% bounced/u)).toBeInTheDocument();
  });

  it("keeps unavailable and empty states explicit", () => {
    const { rerender } = renderWithIntl(
      <SendingHealth
        connection={connection}
        health={{ kind: "unavailable" }}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "temporarily unavailable",
    );
    rerender(
      <SendingHealth
        connection={connection}
        health={{ ...health, mailboxes: [] }}
      />,
    );
    expect(
      screen.getByText("No active sending mailboxes yet."),
    ).toBeInTheDocument();
  });

  it("keeps health evidence visible when the connection summary fails", () => {
    renderWithIntl(<SendingHealth connection={null} health={health} />);

    expect(screen.getByText("Webhooks: status unavailable.")).toBeVisible();
    expect(screen.getAllByText(/14 released/u)).toHaveLength(2);
    expect(screen.queryByText(/email replies await/u)).not.toBeInTheDocument();
  });
});
