import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/features/settings/member-actions", () => ({
  addMemberAction: vi.fn(),
  revokeMemberAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { renderWithIntl } from "@/test/render-with-intl";

import { SettingsScreen } from "./settings-screen";
import type { SettingsConnectionView } from "@/features/settings/settings-connection-data";
import type { SettingsCrustCapabilityView } from "@/features/settings/settings-crust-capability-data";
import type { SettingsSlackView } from "@/features/settings/settings-slack-data";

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
    globalUnmatchedReplyCount: 0,
    lastCheckedAt: "2026-09-04T11:45:00.000Z",
    lastErrorCode: null,
    mailboxes,
    status: "connected",
    webhookState: "unknown",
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

  it("does not hide the independent health state when connection status fails", () => {
    renderWithIntl(
      <SettingsScreen
        connection={null}
        currentMemberId={currentMemberId}
        members={[]}
        sendingHealth={{ kind: "unavailable" }}
      />,
    );

    const card = within(instantlyCard());
    expect(card.getByText("Sending health")).toBeVisible();
    expect(
      card.getByText(/Sending health is temporarily unavailable/u),
    ).toBeVisible();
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

describe("prepared Crust connection card", () => {
  const health = {
    provider: "crust" as const,
    status: "connected" as const,
    lastHealthCheckAt: "2026-09-07T12:00:00.000Z",
    lastErrorCode: null,
  };
  function crustCard(): HTMLElement {
    const card = screen
      .getByText("Crust Data")
      .closest<HTMLElement>("[data-slot='card']");
    if (card === null) throw new Error("Missing Crust card");
    return card;
  }
  function renderCrust(
    enrichment: import("@/features/settings/settings-enrichment-data").SettingsEnrichmentView,
    sending: SettingsConnectionView | null = connection(),
    members: null | readonly [] = [],
    crustCapabilities?: SettingsCrustCapabilityView,
  ) {
    renderWithIntl(
      <SettingsScreen
        connection={sending}
        enrichment={enrichment}
        currentMemberId={currentMemberId}
        members={members}
        {...(crustCapabilities === undefined ? {} : { crustCapabilities })}
      />,
    );
    return within(crustCard());
  }
  const figures = { outcome: "unavailable" as const };
  it("remains absent until the M5 page supplies its protected read", () => {
    render(connection());
    expect(screen.queryByText("Crust Data")).not.toBeInTheDocument();
  });
  it("SE1 names no row as not configured, with no invented historical figures", () => {
    const card = renderCrust({
      health: { ...health, status: "pending", lastHealthCheckAt: null },
      credits: { outcome: "available", remaining: null },
      figures,
    });
    expect(card.getByText("Not configured")).toBeInTheDocument();
    expect(
      card.getByText("Provena has not checked this connection yet."),
    ).toBeInTheDocument();
    expect(
      card.queryByText("Verified personal email rate"),
    ).not.toBeInTheDocument();
    expect(
      card.queryByText(/No enrichment attempts|0 of 100|0%/),
    ).not.toBeInTheDocument();
  });
  it.each([null, 42, 12.5])(
    "SE2 shows the observed balance %s while historical figures remain unavailable",
    (remaining) => {
      const card = renderCrust({
        health,
        credits: { outcome: "available", remaining },
        figures,
      });
      expect(card.getByText("Connected")).toHaveAttribute(
        "data-variant",
        "success",
      );
      expect(card.getByText(/^Last checked /)).toBeInTheDocument();
      expect(
        card.getByText("Enrichment figures are temporarily unavailable."),
      ).toBeInTheDocument();
      expect(
        card.getByText(
          remaining === null
            ? "Credits not reported."
            : `${remaining} credits remaining.`,
        ),
      ).toBeInTheDocument();
      expect(
        crustCard().querySelector('[aria-live="polite"][aria-atomic="true"]'),
      ).not.toBeNull();
      expect(
        card.queryByText(/No enrichment attempts|0 of 100|0%/),
      ).not.toBeInTheDocument();
    },
  );
  it.each([
    [
      "provider_not_entitled",
      "Contact enrichment isn't enabled on the account.",
    ],
    [
      "provider_credits_exhausted",
      "The Crust Data account has no credits left.",
    ],
    [
      "provider_discovery_billed",
      "Crust Data charged for an account check. Further checks are paused until Provena reviews the charge.",
    ],
  ] as const)(
    "SE3/SE4 renders %s as amber with recovery guidance",
    (lastErrorCode, reason) => {
      const card = renderCrust({
        health: { ...health, status: "degraded", lastErrorCode },
        credits: { outcome: "available", remaining: 0 },
        figures,
      });
      expect(card.getByText("Degraded")).toHaveAttribute(
        "data-variant",
        "warning",
      );
      expect(card.getByRole("alert")).toHaveTextContent(reason);
      expect(card.getByRole("alert")).toHaveTextContent(
        "Retry the batch from the Role's Outreach tab once this is fixed.",
      );
      expect(card.getByText("0 credits remaining.")).toBeInTheDocument();
      expect(
        card.queryByText("No enrichment attempts yet."),
      ).not.toBeInTheDocument();
    },
  );
  it.each([
    [
      "provider_authentication_failed",
      "The provider refused Provena's credential.",
    ],
    [
      "provider_not_configured",
      "The provider is not configured for this environment.",
    ],
  ] as const)(
    "SE5 preserves disconnected %s in red",
    (lastErrorCode, reason) => {
      const card = renderCrust({
        health: { ...health, status: "disconnected", lastErrorCode },
        credits: { outcome: "unavailable" },
        figures,
      });
      expect(card.getByText("Disconnected")).toHaveAttribute(
        "data-variant",
        "destructive",
      );
      expect(card.getByRole("alert")).toHaveTextContent(
        `${reason} Check the provider configuration. Provena will retry this connection automatically.`,
      );
      expect(card.getByRole("alert")).not.toHaveTextContent(
        "Provena has been notified.",
      );
      expect(card.queryByText("Degraded")).not.toBeInTheDocument();
    },
  );
  it("SE6 keeps an independently readable balance when health and allowlist fail", () => {
    const card = renderCrust(
      {
        health: null,
        credits: { outcome: "available", remaining: 7 },
        figures,
      },
      connection(),
      null,
    );
    expect(card.getByText("Status unavailable")).toHaveAttribute(
      "data-variant",
      "secondary",
    );
    expect(card.getByText("7 credits remaining.")).toBeInTheDocument();
    expect(within(instantlyCard()).getByText("Connected")).toBeInTheDocument();
    expect(
      screen.getByText("Member access is temporarily unavailable. Try again."),
    ).toBeInTheDocument();
  });
  it("keeps Crust health readable when Instantly and credit reads fail", () => {
    const card = renderCrust(
      { health, credits: { outcome: "unavailable" }, figures },
      null,
    );
    expect(card.getByText("Connected")).toBeInTheDocument();
    expect(
      card.getByText("Credits remaining are temporarily unavailable."),
    ).toBeInTheDocument();
    expect(
      within(instantlyCard()).getByText("Status unavailable"),
    ).toBeInTheDocument();
  });

  it("renders Search, profile and contact capability independently", () => {
    const card = renderCrust(
      { health, credits: { outcome: "available", remaining: 350 }, figures },
      connection(),
      [],
      {
        provider: "crust",
        global: {
          status: "available",
          observedAt: "2026-09-07T12:00:00.000Z",
          creditsRemaining: 350,
          tokenLimitRpm: null,
        },
        capabilities: {
          search: { status: "available", effectiveRateLimitRpm: 30 },
          profileEnrich: { status: "denied", effectiveRateLimitRpm: null },
          contactEnrichment: {
            status: "available",
            effectiveRateLimitRpm: 15,
          },
        },
      },
    );

    expect(card.getByText("Account capabilities")).toBeInTheDocument();
    expect(card.getByText("Candidate search")).toBeInTheDocument();
    expect(card.getByText("Professional-profile lookup")).toBeInTheDocument();
    expect(card.getByText("Contact enrichment")).toBeInTheDocument();
    expect(card.getByText("Up to 30 requests per minute.")).toBeInTheDocument();
    expect(card.getByText("Up to 15 requests per minute.")).toBeInTheDocument();
    expect(
      card.getByText("This capability is not enabled on the account."),
    ).toBeInTheDocument();
    expect(card.getAllByText("Available")).toHaveLength(2);
    expect(card.getByText("Not enabled")).toHaveAttribute(
      "data-variant",
      "destructive",
    );
  });

  it("keeps legacy contact health when the independent capability read fails", () => {
    const unavailable = {
      status: "unavailable" as const,
      effectiveRateLimitRpm: null,
    };
    const card = renderCrust(
      { health, credits: { outcome: "available", remaining: 7 }, figures },
      connection(),
      [],
      {
        provider: "crust",
        global: {
          status: "unavailable",
          observedAt: null,
          creditsRemaining: null,
          tokenLimitRpm: null,
        },
        capabilities: {
          search: unavailable,
          profileEnrich: unavailable,
          contactEnrichment: unavailable,
        },
      },
    );

    expect(card.getByText("Connected")).toBeInTheDocument();
    expect(card.getByText("7 credits remaining.")).toBeInTheDocument();
    expect(card.getByRole("alert")).toHaveTextContent(
      "Capability status is temporarily unavailable. Contact enrichment health is unaffected.",
    );
    expect(card.getAllByText("Unavailable")).toHaveLength(3);
  });

  it("reports stale capability evidence without changing connection health", () => {
    const staleCard = renderCrust(
      { health, credits: { outcome: "unavailable" }, figures },
      connection(),
      [],
      {
        provider: "crust",
        global: {
          status: "stale",
          observedAt: "2026-09-07T11:45:00.000Z",
          creditsRemaining: null,
          tokenLimitRpm: null,
        },
        capabilities: {
          search: { status: "stale", effectiveRateLimitRpm: 30 },
          profileEnrich: { status: "denied", effectiveRateLimitRpm: null },
          contactEnrichment: {
            status: "available",
            effectiveRateLimitRpm: null,
          },
        },
      },
    );
    expect(staleCard.getByRole("alert")).toHaveTextContent(
      "The last capability check is stale.",
    );
    expect(staleCard.getByText("Check stale")).toBeInTheDocument();
    expect(staleCard.getByText("Rate limit not reported.")).toBeInTheDocument();
  });
});

describe("SettingsScreen Slack card", () => {
  function slackCard(): HTMLElement {
    const heading = screen.getByText("Slack — Provena agent");
    const card = heading.closest("[data-slot='card']");
    if (card === null) throw new Error("The Slack card is not rendered.");
    return card as HTMLElement;
  }

  function renderSlack(slack: SettingsSlackView) {
    renderWithIntl(
      <SettingsScreen
        connection={connection()}
        currentMemberId={currentMemberId}
        members={[]}
        slack={slack}
      />,
    );
    return within(slackCard());
  }

  const rows = [
    {
      channelName: "provena-warp",
      companyName: "Warp",
      companySlug: "warp",
      id: "00000000-0000-4000-8000-000000000302",
      pill: "connected" as const,
    },
    {
      channelName: "provena-northwind",
      companyName: "Northwind",
      companySlug: "northwind",
      id: "00000000-0000-4000-8000-000000000402",
      pill: "unhealthy" as const,
    },
    {
      channelName: "provena-acme",
      companyName: "Acme",
      companySlug: "acme",
      id: "00000000-0000-4000-8000-000000000502",
      pill: "pending" as const,
    },
  ];

  it("OS35 says how to configure Slack and offers nothing else", () => {
    const card = renderSlack({ status: "not_configured" });
    expect(card.getByText("Not configured")).toBeInTheDocument();
    expect(
      card.getByText(
        "Set SLACK_BOT_TOKEN and SLACK_SIGNING_SECRET on the web deployment to enable client approvals.",
      ),
    ).toBeInTheDocument();
    expect(card.queryByRole("link")).not.toBeInTheDocument();
    expect(card.queryByRole("button")).not.toBeInTheDocument();
  });

  it("OS36 names the workspace, the check time and every channel with its Company link", () => {
    const card = renderSlack({
      channels: rows,
      generatedAt: "2026-01-01T00:00:00.000Z",
      lastCheckedAt: "2025-12-31T23:55:00.000Z",
      status: "connected",
      teamName: "Provena",
    });
    expect(
      card.getByText("Connected", { selector: "[data-connection-status]" }),
    ).toBeInTheDocument();
    expect(
      card.getByText(
        "Provena bot in workspace Provena · checked 5 minutes ago.",
      ),
    ).toBeInTheDocument();
    expect(
      card.getByRole("link", { name: "#provena-warp · Warp" }),
    ).toHaveAttribute("href", "/companies/warp");
    expect(
      card.getByRole("link", { name: "#provena-northwind · Northwind" }),
    ).toHaveAttribute("href", "/companies/northwind");
    expect(card.getByText("Needs attention")).toBeInTheDocument();
    expect(card.getByText("Waiting for Acme")).toBeInTheDocument();
    expect(card.getAllByText("Connected")).toHaveLength(2);
  });

  it("OS36 says when no channel exists yet", () => {
    const card = renderSlack({
      channels: [],
      generatedAt: "2026-01-01T00:00:00.000Z",
      lastCheckedAt: null,
      status: "connected",
      teamName: null,
    });
    expect(card.getByText("Provena bot connected.")).toBeInTheDocument();
    expect(
      card.getByText(
        "No Slack Connect channels yet. Connect one from a Company page.",
      ),
    ).toBeInTheDocument();
  });

  it("renders a degraded connection with the degraded tile state", () => {
    const card = renderSlack({
      channels: [],
      generatedAt: "2026-01-01T00:00:00.000Z",
      lastCheckedAt: "2025-12-31T23:55:00.000Z",
      status: "degraded",
      teamName: "Provena",
    });
    expect(
      card.getByText("Degraded", { selector: "[data-connection-status]" }),
    ).toBeInTheDocument();
    expect(
      card.getByText(
        "Provena bot in workspace Provena · checked 5 minutes ago.",
      ),
    ).toBeInTheDocument();
  });

  it("OS37 quotes the refused token and keeps the Company rows", () => {
    const card = renderSlack({
      channels: rows.map((row) => ({ ...row, pill: "unhealthy" as const })),
      code: "invalid_auth",
      status: "disconnected",
    });
    expect(card.getByText("Disconnected")).toBeInTheDocument();
    expect(card.getByRole("alert")).toHaveTextContent(
      "Slack refused the bot's token: invalid_auth. Cards for every Company are held.",
    );
    expect(card.getAllByText("Needs attention")).toHaveLength(3);
    expect(card.getAllByRole("link")).toHaveLength(3);
  });

  it("OS38 offers Try again and leaves the Instantly card alone", () => {
    const card = renderSlack({ status: "unavailable" });
    expect(card.getByText("Status unavailable")).toBeInTheDocument();
    expect(card.getByRole("alert")).toHaveTextContent(
      "Slack status could not be loaded.",
    );
    expect(card.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(within(instantlyCard()).getByText("Connected")).toBeInTheDocument();
  });
});
