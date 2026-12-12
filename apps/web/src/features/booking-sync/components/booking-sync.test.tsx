import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type {
  BookingHiringManager,
  PublicBookingInvitation,
} from "@provena/application";
import type { BookingLinkTool, BookingProvider } from "@provena/contracts";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("../public-booking-actions", () => ({
  submitCalcomApiKeyAction: vi.fn(),
  startBookingOAuthAction: vi.fn(),
  disconnectBookingPublicAction: vi.fn(),
}));
vi.mock("../booking-sync-actions", () => ({
  inviteBookingAction: vi.fn(),
  disconnectBookingAction: vi.fn(),
  resolveMeetingBookingAction: vi.fn(),
}));

import {
  disconnectBookingPublicAction,
  startBookingOAuthAction,
  submitCalcomApiKeyAction,
} from "../public-booking-actions";
import {
  bookingStatus,
  CompanyBookingSyncCard,
} from "./company-booking-sync-card";
import { PublicBookingConnection } from "./public-booking-connection";

const copy = englishMessages.Product.BookingConnection;
const card = englishMessages.Product.Company.bookingSync;
const providerNames = englishMessages.Product.BookingSync.providers;
const toolNames = englishMessages.Product.BookingSync.linkTools;
const id = "00000000-0000-4000-8000-000000000001";
const token = "x".repeat(43);

const fill = (template: string, values: Record<string, string>) =>
  Object.entries(values).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, value),
    template,
  );

function view(
  status: "pending" | "connecting" | "connected" | "failed" | "disconnected",
  overrides: Partial<
    Extract<PublicBookingInvitation, { outcome: "loaded" }>
  > = {},
  oauth = false,
) {
  return {
    status: "ready" as const,
    providers: [{ provider: "calcom" as const, oauth, apiKey: true }],
    view: {
      outcome: "loaded" as const,
      invitationId: id,
      companyName: "Synthetic Co",
      email: "manager@example.test",
      expiresAt: "2026-12-02T00:00:00Z",
      status,
      errorCode: null,
      provider: status === "pending" ? null : ("calcom" as const),
      liveProvider: status === "connected" ? ("calcom" as const) : null,
      ...overrides,
    },
    oauthAbandonedProvider: null as BookingProvider | null,
  };
}

describe("public booking connection page", () => {
  it("offers cal.com's API key form with a labelled password field", () => {
    renderWithIntl(
      <PublicBookingConnection data={view("pending")} token={token} />,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: copy.title }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 2, name: providerNames.calcom }),
    ).toBeVisible();
    const field = screen.getByLabelText(copy.calcom.apiKeyLabel);
    expect(field).toHaveAttribute("type", "password");
    expect(
      screen.getByRole("button", { name: copy.calcom.submitApiKey }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("button", {
        name: fill(copy.connectOAuth, { provider: providerNames.calcom }),
      }),
    ).toBeNull();
    expect(screen.getByText(copy.privacyKeep)).toBeVisible();
    expect(screen.getByText(copy.calcom.privacyRead)).toBeVisible();
    // The privacy policy link belongs to Google's disclosure only.
    expect(screen.queryByRole("link", { name: /privacy policy/iu })).toBeNull();
  });

  it("offers OAuth first when it is configured, naming the provider", () => {
    const { container } = renderWithIntl(
      <PublicBookingConnection
        data={view("pending", {}, true)}
        token={token}
      />,
    );
    expect(
      screen.getByRole("button", {
        name: fill(copy.connectOAuth, { provider: providerNames.calcom }),
      }),
    ).toBeVisible();
    expect(screen.getByText(copy.calcom.orApiKey)).toBeVisible();
    expect(container.querySelector('input[name="provider"]')).toHaveAttribute(
      "value",
      "calcom",
    );
  });

  it("shows progress, success with disconnect, failure, and an unusable link", () => {
    const named = { provider: providerNames.calcom };
    const { unmount } = renderWithIntl(
      <PublicBookingConnection data={view("connecting")} token={token} />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      fill(copy.pendingTitle, named),
    );
    unmount();
    const connected = renderWithIntl(
      <PublicBookingConnection data={view("connected")} token={token} />,
    );
    expect(screen.getByText(fill(copy.completeTitle, named))).toBeVisible();
    expect(
      screen.getByRole("button", { name: fill(copy.disconnect, named) }),
    ).toBeVisible();
    expect(screen.getByText(copy.calcom.revokeHelp)).toBeVisible();
    expect(
      screen.queryByText(fill(copy.otherProvider.title, named)),
    ).toBeNull();
    connected.unmount();
    const failed = renderWithIntl(
      <PublicBookingConnection data={view("failed")} token={token} />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      fill(copy.failedTitle, named),
    );
    failed.unmount();
    renderWithIntl(
      <PublicBookingConnection
        data={{ status: "unavailable" }}
        token={token}
      />,
    );
    expect(screen.getByText(copy.unavailableTitle)).toBeVisible();
    expect(screen.queryByLabelText(copy.calcom.apiKeyLabel)).toBeNull();
  });

  it("with another provider live, offers nothing and says how to switch", () => {
    renderWithIntl(
      <PublicBookingConnection
        data={view("pending", { liveProvider: "calendly" })}
        token={token}
      />,
    );
    const named = { provider: providerNames.calendly };
    const note = screen.getByRole("note");
    expect(note).toHaveTextContent(fill(copy.liveProvider.title, named));
    expect(note).toHaveTextContent(fill(copy.liveProvider.description, named));
    expect(screen.queryByLabelText(copy.calcom.apiKeyLabel)).toBeNull();
    expect(
      screen.queryByRole("heading", { level: 2, name: providerNames.calcom }),
    ).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.queryByText(fill(copy.otherProvider.title, named)),
    ).toBeNull();
  });

  it("names the live provider when the OAuth door refuses for another provider", async () => {
    vi.mocked(startBookingOAuthAction).mockResolvedValueOnce({
      status: "error",
      code: "already_connected_other_provider",
      liveProvider: "google_calendar",
    });
    renderWithIntl(
      <PublicBookingConnection
        data={view("pending", {}, true)}
        token={token}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: fill(copy.connectOAuth, { provider: providerNames.calcom }),
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      fill(copy.otherProvider.title, {
        provider: providerNames.google_calendar,
      }),
    );
    expect(screen.queryByText(copy.requestFailed)).toBeNull();
  });

  it("names the live provider when the API key door refuses for another provider", async () => {
    vi.mocked(submitCalcomApiKeyAction).mockResolvedValueOnce({
      status: "error",
      code: "already_connected_other_provider",
      liveProvider: "calendly",
    });
    renderWithIntl(
      <PublicBookingConnection data={view("pending")} token={token} />,
    );
    fireEvent.change(screen.getByLabelText(copy.calcom.apiKeyLabel), {
      target: { value: "cal_live_0123456789abcdef" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: copy.calcom.submitApiKey }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      fill(copy.otherProvider.description, {
        provider: providerNames.calendly,
      }),
    );
  });

  it.each(["calcom", "calendly", "google_calendar"] as const)(
    "confirms a %s disconnect after the refreshed link no longer reads",
    async (provider) => {
      vi.mocked(disconnectBookingPublicAction).mockResolvedValueOnce({
        status: "disconnected",
        provider,
      });
      const named = { provider: providerNames[provider] };
      const page = renderWithIntl(
        <PublicBookingConnection
          data={view("connected", { provider, liveProvider: provider })}
          token={token}
        />,
      );
      fireEvent.click(
        screen.getByRole("button", { name: fill(copy.disconnect, named) }),
      );
      expect(
        await screen.findByText(fill(copy.disconnectedTitle, named)),
      ).toBeVisible();
      // Disconnecting revoked the link, so the refreshed page reads nothing.
      page.rerender(
        <PublicBookingConnection
          data={{ status: "unavailable" }}
          token={token}
        />,
      );
      const notice = page.container.querySelector(
        '[data-booking-connection="disconnected"]',
      );
      expect(notice).toHaveTextContent(fill(copy.disconnectedTitle, named));
      expect(notice).toHaveTextContent(copy.disconnectedDescription);
      expect(screen.queryByText(copy.unavailableTitle)).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
    },
  );

  it("confirms a disconnect without naming a provider it could not read", async () => {
    vi.mocked(disconnectBookingPublicAction).mockResolvedValueOnce({
      status: "disconnected",
      provider: null,
    });
    const page = renderWithIntl(
      <PublicBookingConnection data={view("connected")} token={token} />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: fill(copy.disconnect, { provider: providerNames.calcom }),
      }),
    );
    await screen.findByText(
      fill(copy.disconnectedTitle, { provider: providerNames.calcom }),
    );
    page.rerender(
      <PublicBookingConnection
        data={{ status: "unavailable" }}
        token={token}
      />,
    );
    expect(
      screen.getByText(
        fill(copy.disconnectedTitle, { provider: copy.anyProvider }),
      ),
    ).toBeVisible();
  });

  const bothProviders = (
    status: "pending" | "connected" | "failed",
    overrides: Partial<
      Extract<PublicBookingInvitation, { outcome: "loaded" }>
    > = {},
  ) => ({
    ...view(status, overrides, true),
    providers: [
      { provider: "calcom" as const, oauth: true, apiKey: true },
      { provider: "calendly" as const, oauth: true, apiKey: false },
    ],
  });

  it("offers Calendly by sign-in beside cal.com, with its own privacy notes", () => {
    renderWithIntl(
      <PublicBookingConnection data={bothProviders("pending")} token={token} />,
    );
    const calendly = screen
      .getByRole("heading", { level: 2, name: providerNames.calendly })
      .closest("section");
    expect(calendly).not.toBeNull();
    const button = within(calendly as HTMLElement).getByRole("button", {
      name: fill(copy.connectOAuth, { provider: providerNames.calendly }),
    });
    expect(button).toBeEnabled();
    expect(button).toHaveAttribute("type", "submit");
    expect(
      (calendly as HTMLElement).querySelector('input[name="provider"]'),
    ).toHaveAttribute("value", "calendly");
    // Calendly takes no pasted key: the only key field is cal.com's.
    expect(within(calendly as HTMLElement).queryByRole("textbox")).toBeNull();
    expect(
      (calendly as HTMLElement).querySelector('input[name="apiKey"]'),
    ).toBeNull();
    expect(
      within(calendly as HTMLElement).queryByText(copy.calcom.orApiKey),
    ).toBeNull();
    expect(screen.getAllByLabelText(copy.calcom.apiKeyLabel)).toHaveLength(1);
    expect(screen.getByText(copy.calendly.privacyRead)).toBeVisible();
    expect(screen.getByText(copy.calendly.privacyWebhook)).toBeVisible();
    expect(screen.getByText(copy.calcom.privacyRead)).toBeVisible();
  });

  it("offers Calendly alone with only its sign-in button", () => {
    renderWithIntl(
      <PublicBookingConnection
        data={{
          ...bothProviders("pending"),
          providers: [{ provider: "calendly", oauth: true, apiKey: false }],
        }}
        token={token}
      />,
    );
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(
      screen.getByRole("button", {
        name: fill(copy.connectOAuth, { provider: providerNames.calendly }),
      }),
    ).toBeVisible();
    expect(screen.queryByLabelText(copy.calcom.apiKeyLabel)).toBeNull();
    expect(screen.queryByText(copy.calcom.privacyRead)).toBeNull();
  });

  it("tells the hiring manager how to revoke a connected Calendly", () => {
    renderWithIntl(
      <PublicBookingConnection
        data={bothProviders("connected", {
          provider: "calendly",
          liveProvider: "calendly",
        })}
        token={token}
      />,
    );
    const named = { provider: providerNames.calendly };
    expect(screen.getByText(fill(copy.completeTitle, named))).toBeVisible();
    expect(screen.getByText(copy.calendly.revokeHelp)).toBeVisible();
    expect(screen.queryByText(copy.calcom.revokeHelp)).toBeNull();
    expect(
      screen.getByRole("button", { name: fill(copy.disconnect, named) }),
    ).toBeVisible();
  });

  it("offers every configured provider when nothing is live", () => {
    renderWithIntl(
      <PublicBookingConnection data={bothProviders("pending")} token={token} />,
    );
    expect(screen.queryByRole("note")).toBeNull();
    for (const provider of [providerNames.calcom, providerNames.calendly])
      expect(
        screen.getByRole("button", {
          name: fill(copy.connectOAuth, { provider }),
        }),
      ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: copy.calcom.submitApiKey }),
    ).toBeEnabled();
  });

  it("with Calendly live, offers only a Calendly reconnect and hides cal.com", () => {
    renderWithIntl(
      <PublicBookingConnection
        data={bothProviders("pending", { liveProvider: "calendly" })}
        token={token}
      />,
    );
    const named = { provider: providerNames.calendly };
    expect(screen.getByRole("note")).toHaveTextContent(
      fill(copy.liveProvider.title, named),
    );
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: fill(copy.reconnect, named) }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("heading", { level: 2, name: providerNames.calcom }),
    ).toBeNull();
    expect(screen.queryByLabelText(copy.calcom.apiKeyLabel)).toBeNull();
    expect(screen.getByText(copy.calendly.privacyRead)).toBeVisible();
    expect(screen.queryByText(copy.calcom.privacyRead)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("with cal.com live, offers only a cal.com reconnect and hides Calendly", () => {
    renderWithIntl(
      <PublicBookingConnection
        data={bothProviders("pending", { liveProvider: "calcom" })}
        token={token}
      />,
    );
    const named = { provider: providerNames.calcom };
    expect(screen.getByRole("note")).toHaveTextContent(
      fill(copy.liveProvider.description, named),
    );
    expect(
      screen.getByRole("button", { name: fill(copy.reconnect, named) }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: copy.calcom.reconnectApiKey }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: copy.calcom.submitApiKey }),
    ).toBeNull();
    expect(
      screen.queryByRole("heading", {
        level: 2,
        name: providerNames.calendly,
      }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: fill(copy.connectOAuth, { provider: providerNames.calendly }),
      }),
    ).toBeNull();
  });

  it("keeps the server's refusal as the backstop when a provider went live elsewhere", async () => {
    vi.mocked(startBookingOAuthAction).mockResolvedValueOnce({
      status: "error",
      code: "already_connected_other_provider",
      liveProvider: "calcom",
    });
    renderWithIntl(
      <PublicBookingConnection data={bothProviders("pending")} token={token} />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: fill(copy.connectOAuth, { provider: providerNames.calendly }),
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      fill(copy.otherProvider.description, { provider: providerNames.calcom }),
    );
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("explains a Calendly setup that lacked a permission, and keeps generic copy otherwise", () => {
    const named = { provider: providerNames.calendly };
    const scope = renderWithIntl(
      <PublicBookingConnection
        data={bothProviders("failed", {
          provider: "calendly",
          errorCode: "calendly_scope_missing",
        })}
        token={token}
      />,
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(fill(copy.failedTitle, named));
    expect(alert).toHaveTextContent(copy.calendly.scopeMissing);
    expect(alert).not.toHaveTextContent(fill(copy.failedDescription, named));
    expect(
      screen.getByRole("button", { name: fill(copy.connectOAuth, named) }),
    ).toBeEnabled();
    scope.unmount();
    const refused = renderWithIntl(
      <PublicBookingConnection
        data={bothProviders("failed", {
          provider: "calendly",
          errorCode: "calendly_access_refused",
        })}
        token={token}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      copy.calendly.accessRefused,
    );
    expect(screen.queryByText(copy.calendly.scopeMissing)).toBeNull();
    refused.unmount();
    renderWithIntl(
      <PublicBookingConnection
        data={bothProviders("failed", {
          provider: "calendly",
          errorCode: "setup_failed",
        })}
        token={token}
      />,
    );
    // Calendly takes no key, so its generic failure never asks for one.
    expect(screen.getByRole("alert")).toHaveTextContent(
      copy.calendly.failedDescription,
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent(
      fill(copy.failedDescription, named),
    );
    expect(screen.queryByText(copy.calendly.scopeMissing)).toBeNull();
  });

  it("explains a callback refused for another provider only while that provider is live", () => {
    const { unmount } = renderWithIntl(
      <PublicBookingConnection
        data={view("pending")}
        token={token}
        refusedForOtherProvider
      />,
    );
    // The other connection was disconnected since: the refusal no longer holds.
    expect(screen.queryByText(copy.otherProvider.unknownTitle)).toBeNull();
    unmount();
    renderWithIntl(
      <PublicBookingConnection
        data={view("pending", { liveProvider: "calendly" })}
        token={token}
        refusedForOtherProvider
      />,
    );
    expect(
      screen.getByText(
        fill(copy.otherProvider.title, { provider: providerNames.calendly }),
      ),
    ).toBeVisible();
  });
});

function googleView(
  status: "pending" | "connected" | "failed",
  overrides: Partial<
    Extract<PublicBookingInvitation, { outcome: "loaded" }>
  > = {},
) {
  const base = view(status, {
    provider: status === "pending" ? null : "google_calendar",
    liveProvider: status === "connected" ? "google_calendar" : null,
    ...overrides,
  });
  return {
    ...base,
    providers: [
      { provider: "google_calendar" as const, oauth: true, apiKey: false },
    ],
  };
}

describe("public booking connection page for Google Calendar", () => {
  const google = { provider: providerNames.google_calendar };
  const connectGoogle = () =>
    screen.getByRole("button", { name: fill(copy.connectOAuth, google) });
  const follows = (first: Element, second: Element) =>
    (first.compareDocumentPosition(second) &
      Node.DOCUMENT_POSITION_FOLLOWING) !==
    0;

  it("discloses what Provena reads, keeps and tells, with the policy and how to leave, above the button", () => {
    const { container } = renderWithIntl(
      <PublicBookingConnection data={googleView("pending")} token={token} />,
    );
    const privacy = screen.getByRole("region", { name: copy.privacyTitle });
    for (const line of [
      copy.google.privacyRead,
      copy.google.privacyKeep,
      copy.google.privacyNotify,
      copy.google.disconnectHelp,
      copy.noLogin,
    ])
      expect(within(privacy).getByText(line)).toBeVisible();
    // Google's own keep line says what is kept and dropped; the cal.com
    // wording about bookings is not repeated.
    expect(within(privacy).queryByText(copy.privacyKeep)).toBeNull();
    const policy = within(privacy).getByRole("link", {
      name: /privacy policy/iu,
    });
    expect(policy).toHaveAttribute("href", "/privacy");
    expect(policy.closest("li")).toHaveTextContent(
      copy.privacyPolicy.replace(/<\/?link>/gu, ""),
    );
    expect(follows(within(privacy).getByText(copy.noLogin), policy)).toBe(true);
    expect(follows(privacy, connectGoogle())).toBe(true);
    expect(container.querySelector('input[name="provider"]')).toHaveAttribute(
      "value",
      "google_calendar",
    );
    expect(screen.queryByLabelText(copy.calcom.apiKeyLabel)).toBeNull();
  });

  it("still discloses Google before its consent when the link's last setup failed on cal.com", () => {
    const data = googleView("failed", {
      provider: "calcom",
      errorCode: "calcom_credential_rejected",
    });
    renderWithIntl(
      <PublicBookingConnection
        data={{
          ...data,
          providers: [
            { provider: "calcom" as const, oauth: false, apiKey: true },
            ...data.providers,
          ],
        }}
        token={token}
      />,
    );
    const privacy = screen.getByRole("region", { name: copy.privacyTitle });
    for (const line of [
      copy.google.privacyRead,
      copy.google.privacyKeep,
      copy.google.privacyNotify,
      copy.google.disconnectHelp,
    ])
      expect(within(privacy).getByText(line)).toBeVisible();
    expect(follows(privacy, connectGoogle())).toBe(true);
    // cal.com's line says it never reads a calendar, so each tool's lines sit
    // under its own name rather than in one list.
    const groups = privacy.querySelectorAll("[data-booking-privacy-provider]");
    expect(
      Array.from(groups, (group) =>
        group.getAttribute("data-booking-privacy-provider"),
      ),
    ).toEqual(["calcom", "google_calendar"]);
    const [calcom, googleGroup] = Array.from(groups) as HTMLElement[];
    if (calcom === undefined || googleGroup === undefined)
      throw new Error("missing provider groups");
    expect(within(calcom).getByText(copy.calcom.privacyRead)).toBeVisible();
    expect(within(calcom).queryByText(copy.google.privacyRead)).toBeNull();
    expect(
      within(googleGroup).getByText(fill(copy.privacyFor, google)),
    ).toBeVisible();
    expect(
      within(googleGroup).getByText(copy.google.privacyRead),
    ).toBeVisible();
  });

  it("tells the hiring manager to book onto the primary calendar and accept every invitation", () => {
    renderWithIntl(
      <PublicBookingConnection data={googleView("pending")} token={token} />,
    );
    const guidance = screen.getByRole("region", {
      name: copy.google.guidanceTitle,
    });
    expect(
      within(guidance).getByText(copy.google.guidancePrimary),
    ).toBeVisible();
    expect(
      within(guidance).getByText(copy.google.guidanceInvitations),
    ).toBeVisible();
    expect(follows(guidance, connectGoogle())).toBe(true);
  });

  it("says a Workspace admin may need to allow Provena after a sign-in that never came back, and offers a retry", () => {
    const { unmount } = renderWithIntl(
      <PublicBookingConnection
        data={{
          ...googleView("pending"),
          oauthAbandonedProvider: "google_calendar",
        }}
        token={token}
      />,
    );
    expect(screen.getByText(copy.signIn.adminBlockedTitle)).toBeVisible();
    expect(screen.getByText(copy.signIn.adminBlockedDescription)).toBeVisible();
    expect(connectGoogle()).toBeEnabled();
    unmount();
    const fromCallback = renderWithIntl(
      <PublicBookingConnection
        data={googleView("pending")}
        token={token}
        signInRefusal="admin_blocked"
      />,
    );
    expect(screen.getByText(copy.signIn.adminBlockedTitle)).toBeVisible();
    fromCallback.unmount();
    // cal.com alone offers no Google retry, so the guidance would mislead.
    renderWithIntl(
      <PublicBookingConnection
        data={{
          ...view("pending"),
          oauthAbandonedProvider: "google_calendar",
        }}
        token={token}
      />,
    );
    expect(screen.queryByText(copy.signIn.adminBlockedTitle)).toBeNull();
  });

  it("explains a declined or failed sign-in", () => {
    const { unmount } = renderWithIntl(
      <PublicBookingConnection
        data={googleView("pending")}
        token={token}
        signInRefusal="declined"
      />,
    );
    expect(screen.getByText(copy.signIn.declinedTitle)).toBeVisible();
    expect(screen.getByText(copy.signIn.declinedDescription)).toBeVisible();
    expect(screen.queryByText(copy.signIn.adminBlockedTitle)).toBeNull();
    unmount();
    renderWithIntl(
      <PublicBookingConnection
        data={{
          ...googleView("pending"),
          oauthAbandonedProvider: "google_calendar",
        }}
        token={token}
        signInRefusal="failed"
      />,
    );
    expect(screen.getByText(copy.signIn.failedTitle)).toBeVisible();
    expect(screen.queryByText(copy.signIn.adminBlockedTitle)).toBeNull();
  });

  it.each([
    ["google_calendar_scope_missing", copy.failure.scopeMissing],
    ["google_calendar_too_many_events", copy.failure.tooManyEvents],
    ["google_calendar_refresh_token_missing", copy.failure.refreshTokenMissing],
    ["google_calendar_oauth_rejected", copy.failure.oauthRejected],
    [
      "google_calendar_credential_rejected_profile_401",
      copy.failure.credentialRejected,
    ],
    ["google_calendar_id_token_invalid", copy.failedDescription],
  ])("explains a setup that stopped with %s", (errorCode, template) => {
    renderWithIntl(
      <PublicBookingConnection
        data={googleView("failed", { errorCode })}
        token={token}
      />,
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(fill(copy.failedTitle, google));
    expect(alert).toHaveTextContent(fill(template, google));
    expect(connectGoogle()).toBeEnabled();
  });

  it("shows how to revoke once connected, without the disconnect note twice", () => {
    renderWithIntl(
      <PublicBookingConnection data={googleView("connected")} token={token} />,
    );
    expect(screen.getByText(fill(copy.completeTitle, google))).toBeVisible();
    expect(screen.getByText(copy.google.revokeHelp)).toBeVisible();
    expect(screen.queryByText(copy.google.disconnectHelp)).toBeNull();
    expect(screen.getByText(copy.google.privacyKeep)).toBeVisible();
    expect(
      screen.getByRole("button", { name: fill(copy.disconnect, google) }),
    ).toBeVisible();
  });
});

function manager(
  overrides: Partial<BookingHiringManager> = {},
): BookingHiringManager {
  return {
    email: "manager@example.test",
    roles: [
      { roleId: id, title: "Engineer", linkTool: null, schedulingUrl: null },
    ],
    connection: null,
    invitation: null,
    ...overrides,
  };
}

const connection = {
  id,
  provider: "calcom" as BookingProvider,
  status: "connected" as const,
  workOperation: null,
  lastErrorCode: null,
  connectedAt: null,
  emailMismatch: false,
  schedulingUrl: null,
};

describe("Company booking sync card", () => {
  it("derives one status per hiring manager", () => {
    expect(bookingStatus(manager())).toBe("none");
    expect(
      bookingStatus(
        manager({
          invitation: {
            id,
            status: "pending",
            expiresAt: "2026-12-02T00:00:00Z",
          },
        }),
      ),
    ).toBe("invited");
    expect(bookingStatus(manager({ connection }))).toBe("connected");
    expect(
      bookingStatus(
        manager({ connection: { ...connection, status: "revoked" } }),
      ),
    ).toBe("revoked");
    expect(
      bookingStatus(
        manager({
          connection: {
            ...connection,
            status: "pending",
            workOperation: "setup",
          },
        }),
      ),
    ).toBe("connecting");
  });

  it("lets a newer link outrank a disconnected connection but not a live one", () => {
    const disconnected = { ...connection, status: "disconnected" as const };
    const link = (status: "pending" | "connecting" | "failed" | "expired") => ({
      id,
      status,
      expiresAt: "2026-12-02T00:00:00Z",
    });
    expect(bookingStatus(manager({ connection: disconnected }))).toBe(
      "disconnected",
    );
    expect(
      bookingStatus(
        manager({ connection: disconnected, invitation: link("pending") }),
      ),
    ).toBe("invited");
    expect(
      bookingStatus(
        manager({ connection: disconnected, invitation: link("connecting") }),
      ),
    ).toBe("connecting");
    expect(
      bookingStatus(
        manager({ connection: disconnected, invitation: link("failed") }),
      ),
    ).toBe("failed");
    expect(
      bookingStatus(
        manager({ connection: disconnected, invitation: link("expired") }),
      ),
    ).toBe("expired");
    expect(
      bookingStatus(
        manager({
          connection: disconnected,
          invitation: { ...link("pending"), status: "connected" },
        }),
      ),
    ).toBe("disconnected");
    for (const [status, expected] of [
      ["connected", "connected"],
      ["revoked", "revoked"],
      ["degraded", "attention"],
    ] as const)
      expect(
        bookingStatus(
          manager({
            connection: { ...connection, status },
            invitation: link("pending"),
          }),
        ),
      ).toBe(expected);
    expect(
      bookingStatus(
        manager({
          connection: { ...disconnected, workOperation: "setup" },
          invitation: link("pending"),
        }),
      ),
    ).toBe("connecting");
  });

  it("shows a new link made after a disconnect with its expiry and a new-link button", () => {
    const { container } = renderWithIntl(
      <CompanyBookingSyncCard
        view={{
          outcome: "loaded",
          companyId: id,
          hiringManagers: [
            manager({
              connection: { ...connection, status: "disconnected" },
              invitation: {
                id,
                status: "pending",
                expiresAt: "2026-12-02T00:00:00Z",
              },
            }),
          ],
        }}
      />,
    );
    const row = within(
      container.querySelector<HTMLElement>(
        '[data-booking-manager="manager@example.test"]',
      ) ?? document.body,
    );
    expect(row.getByText(card.status.invited, { exact: true })).toBeVisible();
    expect(row.queryByText(card.status.disconnected)).toBeNull();
    const validUntil = card.invitedUntil.split("{date}")[0] ?? "";
    expect(
      row.getByText(
        (text) =>
          text.startsWith(validUntil) && text.length > validUntil.length,
      ),
    ).toBeVisible();
    expect(row.getByRole("button", { name: card.newLink })).toBeVisible();
    expect(row.queryByRole("button", { name: card.createLink })).toBeNull();
  });

  it("lists hiring managers with their action, provider and an email mismatch", () => {
    renderWithIntl(
      <CompanyBookingSyncCard
        view={{
          outcome: "loaded",
          companyId: id,
          hiringManagers: [
            manager(),
            manager({
              email: "other@example.test",
              connection: { ...connection, emailMismatch: true },
            }),
          ],
        }}
      />,
    );
    expect(screen.getByRole("button", { name: card.createLink })).toBeVisible();
    expect(screen.getByRole("button", { name: card.disconnect })).toBeVisible();
    expect(
      screen.getByText(
        fill(card.connectionProvider, { provider: providerNames.calcom }),
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        fill(card.emailMismatch, { provider: providerNames.calcom }),
      ),
    ).toBeVisible();
  });

  const mismatch = (
    title: string,
    tool: BookingLinkTool,
    provider: BookingProvider,
  ) =>
    fill(card.linkToolMismatch, {
      title,
      tool: toolNames[tool],
      provider: providerNames[provider],
    });

  it.each<[BookingLinkTool | null, BookingProvider, boolean]>([
    ["calcom", "calcom", false],
    ["calendly", "calcom", true],
    ["other", "calcom", true],
    ["google_calendar", "calendly", true],
    ["calendly", "google_calendar", false],
    ["other", "google_calendar", false],
    [null, "calcom", false],
  ])(
    "shows a %s link beside a %s connection, warning in words: %s",
    (tool, provider, warns) => {
      const { container } = renderWithIntl(
        <CompanyBookingSyncCard
          view={{
            outcome: "loaded",
            companyId: id,
            hiringManagers: [
              manager({
                roles: [
                  {
                    roleId: id,
                    title: "Engineer",
                    linkTool: tool,
                    schedulingUrl: null,
                  },
                ],
                connection: { ...connection, provider },
              }),
            ],
          }}
        />,
      );
      const roles = screen.getByRole("list", { name: card.rolesLabel });
      expect(
        within(roles).getByText(
          tool === null
            ? fill(card.roleNoLink, { title: "Engineer" })
            : fill(card.roleLink, {
                title: "Engineer",
                tool: toolNames[tool],
              }),
        ),
      ).toBeVisible();
      if (tool !== null && warns)
        expect(
          within(roles).getByText(mismatch("Engineer", tool, provider)),
        ).toBeVisible();
      expect(
        container.querySelectorAll("[data-booking-link-mismatch]"),
      ).toHaveLength(warns ? 1 : 0);
    },
  );

  it("does not warn about a link when the connection is disconnected or absent", () => {
    const { container } = renderWithIntl(
      <CompanyBookingSyncCard
        view={{
          outcome: "loaded",
          companyId: id,
          hiringManagers: [
            manager({
              roles: [
                {
                  roleId: id,
                  title: "Engineer",
                  linkTool: "calendly",
                  schedulingUrl: null,
                },
              ],
              connection: { ...connection, status: "disconnected" },
            }),
            manager({
              email: "new@example.test",
              roles: [
                {
                  roleId: id,
                  title: "Designer",
                  linkTool: "calendly",
                  schedulingUrl: null,
                },
              ],
            }),
          ],
        }}
      />,
    );
    expect(
      container.querySelectorAll("[data-booking-link-mismatch]"),
    ).toHaveLength(0);
  });

  it.each([
    ["revoked", null],
    ["disconnected", null],
    ["pending", null],
    ["pending", "setup"],
    ["degraded", null],
  ] as const)(
    "names the provider and compares links only while a %s connection (%s) can sync",
    (status, workOperation) => {
      const live =
        status === "degraded" ||
        (status === "pending" && workOperation === "setup");
      const { container } = renderWithIntl(
        <CompanyBookingSyncCard
          view={{
            outcome: "loaded",
            companyId: id,
            hiringManagers: [
              manager({
                roles: [
                  {
                    roleId: id,
                    title: "Engineer",
                    linkTool: "calendly",
                    schedulingUrl: null,
                  },
                ],
                connection: { ...connection, status, workOperation },
              }),
            ],
          }}
        />,
      );
      expect(
        screen.queryByText(
          fill(card.connectionProvider, { provider: providerNames.calcom }),
        ) !== null,
      ).toBe(live);
      expect(
        container.querySelectorAll("[data-booking-link-mismatch]"),
      ).toHaveLength(live ? 1 : 0);
    },
  );
  it("explains why a Google Calendar connection stopped", () => {
    renderWithIntl(
      <CompanyBookingSyncCard
        view={{
          outcome: "loaded",
          companyId: id,
          hiringManagers: [
            manager({
              connection: {
                ...connection,
                provider: "google_calendar",
                status: "revoked",
                lastErrorCode: "google_calendar_credential_rejected",
              },
            }),
          ],
        }}
      />,
    );
    const google = { provider: providerNames.google_calendar };
    expect(
      screen.getByText(fill(card.failure.credentialRejected, google)),
    ).toBeVisible();
    expect(screen.getByText(card.status.revoked)).toBeVisible();
  });

  it("says nothing extra for a healthy connection or an unknown code", () => {
    const { container } = renderWithIntl(
      <CompanyBookingSyncCard
        view={{
          outcome: "loaded",
          companyId: id,
          hiringManagers: [
            manager({
              connection: {
                ...connection,
                lastErrorCode: "google_calendar_scope_missing",
              },
            }),
            manager({
              email: "other@example.test",
              connection: {
                ...connection,
                status: "degraded",
                lastErrorCode: "webhook_unhealthy",
              },
            }),
          ],
        }}
      />,
    );
    expect(container.querySelectorAll("[data-booking-failure]")).toHaveLength(
      0,
    );
  });

  it("explains a degraded connection with a known code", () => {
    renderWithIntl(
      <CompanyBookingSyncCard
        view={{
          outcome: "loaded",
          companyId: id,
          hiringManagers: [
            manager({
              connection: {
                ...connection,
                provider: "google_calendar",
                status: "degraded",
                lastErrorCode: "google_calendar_too_many_events",
              },
            }),
          ],
        }}
      />,
    );
    expect(
      screen.getByText(
        fill(card.failure.tooManyEvents, {
          provider: providerNames.google_calendar,
        }),
      ),
    ).toBeVisible();
  });

  const own = "https://calendly.com/lee";
  const team = "https://calendly.com/acme-team/round-robin";
  const notOwned = (title: string) =>
    fill(card.calendlyLinkNotOwned, { title });

  it.each<
    [string, BookingProvider, string | null, BookingLinkTool, string, boolean]
  >([
    ["a team link", "calendly", own, "calendly", team, true],
    [
      "another user's link",
      "calendly",
      own,
      "calendly",
      "https://calendly.com/leah/intro",
      true,
    ],
    [
      "a one-off link",
      "calendly",
      own,
      "calendly",
      "https://calendly.com/d/abc-123/intro",
      true,
    ],
    [
      "the user's own event",
      "calendly",
      own,
      "calendly",
      "https://calendly.com/lee/intro",
      false,
    ],
    [
      "the user's own page in another case",
      "calendly",
      own,
      "calendly",
      "https://www.Calendly.com/LEE",
      false,
    ],
    ["no recorded page", "calendly", null, "calendly", team, false],
    [
      "a link on another tool",
      "calendly",
      own,
      "other",
      "https://example.test/lee",
      false,
    ],
    ["a cal.com connection", "calcom", own, "calendly", team, false],
    [
      "a Google Calendar connection",
      "google_calendar",
      own,
      "calendly",
      team,
      false,
    ],
  ])(
    "with %s beside a %s connection, warns that the link is not theirs: %s",
    (_case, provider, page, linkTool, link, warns) => {
      const { container } = renderWithIntl(
        <CompanyBookingSyncCard
          view={{
            outcome: "loaded",
            companyId: id,
            hiringManagers: [
              manager({
                roles: [
                  {
                    roleId: id,
                    title: "Engineer",
                    linkTool,
                    schedulingUrl: link,
                  },
                ],
                connection: { ...connection, provider, schedulingUrl: page },
              }),
            ],
          }}
        />,
      );
      const roles = screen.getByRole("list", { name: card.rolesLabel });
      expect(within(roles).queryByText(notOwned("Engineer")) !== null).toBe(
        warns,
      );
      expect(
        container.querySelectorAll("[data-booking-link-not-owned]"),
      ).toHaveLength(warns ? 1 : 0);
    },
  );

  it("warns only on the Role whose Calendly link is not the hiring manager's own", () => {
    const { container } = renderWithIntl(
      <CompanyBookingSyncCard
        view={{
          outcome: "loaded",
          companyId: id,
          hiringManagers: [
            manager({
              roles: [
                {
                  roleId: id,
                  title: "Engineer",
                  linkTool: "calendly",
                  schedulingUrl: `${own}/intro`,
                },
                {
                  roleId: "00000000-0000-4000-8000-000000000002",
                  title: "Designer",
                  linkTool: "calendly",
                  schedulingUrl: team,
                },
              ],
              connection: {
                ...connection,
                provider: "calendly",
                schedulingUrl: own,
              },
            }),
          ],
        }}
      />,
    );
    const designer = container.querySelector(
      '[data-booking-role="00000000-0000-4000-8000-000000000002"]',
    );
    expect(designer).not.toBeNull();
    expect(
      within(designer as HTMLElement).getByText(notOwned("Designer")),
    ).toBeVisible();
    expect(screen.queryByText(notOwned("Engineer"))).toBeNull();
    expect(
      container.querySelectorAll("[data-booking-link-mismatch]"),
    ).toHaveLength(0);
  });

  it.each(["disconnected", "revoked"] as const)(
    "says nothing about link ownership once the Calendly connection is %s",
    (status) => {
      const { container } = renderWithIntl(
        <CompanyBookingSyncCard
          view={{
            outcome: "loaded",
            companyId: id,
            hiringManagers: [
              manager({
                roles: [
                  {
                    roleId: id,
                    title: "Engineer",
                    linkTool: "calendly",
                    schedulingUrl: team,
                  },
                ],
                connection: {
                  ...connection,
                  provider: "calendly",
                  status,
                  schedulingUrl: own,
                },
              }),
            ],
          }}
        />,
      );
      expect(
        container.querySelectorAll("[data-booking-link-not-owned]"),
      ).toHaveLength(0);
    },
  );

  it("explains an empty Company", () => {
    renderWithIntl(
      <CompanyBookingSyncCard
        view={{ outcome: "loaded", companyId: id, hiringManagers: [] }}
      />,
    );
    expect(screen.getByText(card.empty)).toBeVisible();
  });

  it("flags a degraded connection as needing attention", () => {
    expect(
      bookingStatus(
        manager({
          connection: {
            ...connection,
            status: "degraded",
            lastErrorCode: "webhook_unhealthy",
          },
        }),
      ),
    ).toBe("attention");
  });

  it("lists bookings to resolve with a labelled candidate choice", () => {
    const { container } = renderWithIntl(
      <CompanyBookingSyncCard
        view={{ outcome: "loaded", companyId: id, hiringManagers: [] }}
        ambiguous={[
          {
            id,
            provider: "calcom",
            startAt: "2026-12-01T15:00:00.000Z",
            status: "accepted",
            attendeeEmail: "shared@example.test",
            options: [
              {
                candidacyId: id,
                candidateName: "Ada Lovelace",
                roleTitle: "Staff Engineer",
                pipelineState: "introduced",
              },
            ],
          },
          {
            id: "00000000-0000-4000-8000-000000000009",
            provider: "calcom",
            startAt: "2026-12-02T15:00:00.000Z",
            status: "cancelled",
            attendeeEmail: null,
            options: [],
          },
        ]}
      />,
    );
    expect(container.querySelector("#booking-sync")).not.toBeNull();
    expect(
      screen.getByRole("heading", { name: card.ambiguous.title }),
    ).toBeVisible();
    expect(screen.getByLabelText(card.ambiguous.candidate)).toHaveTextContent(
      "Ada Lovelace · Staff Engineer",
    );
    expect(
      screen.getAllByRole("button", {
        name: /^Link booking on Dec 1, 2026, .* from shared@example\.test$/u,
      }),
    ).toHaveLength(1);
    expect(
      screen.getAllByRole("button", { name: /^Dismiss booking on Dec \d/u }),
    ).toHaveLength(2);
    expect(
      screen.getByRole("button", {
        name: /^Dismiss booking on Dec 2, 2026, .* from Address removed$/u,
      }),
    ).toHaveTextContent(card.ambiguous.dismiss);
    expect(screen.getByText(/shared@example\.test/)).toBeVisible();
    expect(
      screen.getByText(new RegExp(card.ambiguous.emailRemoved)),
    ).toBeVisible();
  });

  it("shows no booking list when nothing needs resolving", () => {
    renderWithIntl(
      <CompanyBookingSyncCard
        view={{ outcome: "loaded", companyId: id, hiringManagers: [] }}
      />,
    );
    expect(
      screen.queryByRole("heading", { name: card.ambiguous.title }),
    ).toBeNull();
  });
});
