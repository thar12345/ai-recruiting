import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { CalcomHiringManager } from "@provena/application";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("../public-calcom-actions", () => ({
  submitCalcomApiKeyAction: vi.fn(),
  startCalcomOAuthAction: vi.fn(),
  disconnectCalcomPublicAction: vi.fn(),
}));
vi.mock("../calcom-actions", () => ({
  inviteCalcomAction: vi.fn(),
  disconnectCalcomAction: vi.fn(),
}));

import { calcomStatus, CompanyCalcomCard } from "./company-calcom-card";
import { PublicCalcomConnection } from "./public-calcom-connection";

const copy = englishMessages.Product.CalcomConnection;
const card = englishMessages.Product.Company.calcom;
const id = "00000000-0000-4000-8000-000000000001";
const token = "x".repeat(43);

function view(
  status: "pending" | "connecting" | "connected" | "failed" | "disconnected",
) {
  return {
    status: "ready" as const,
    oauthAvailable: false,
    view: {
      outcome: "loaded" as const,
      invitationId: id,
      companyName: "Synthetic Co",
      email: "manager@example.test",
      expiresAt: "2026-12-02T00:00:00Z",
      status,
      errorCode: null,
    },
  };
}

describe("public cal.com connection page", () => {
  it("offers the API key form with a labelled password field", () => {
    renderWithIntl(
      <PublicCalcomConnection data={view("pending")} token={token} />,
    );
    const field = screen.getByLabelText(copy.apiKeyLabel);
    expect(field).toHaveAttribute("type", "password");
    expect(
      screen.getByRole("button", { name: copy.submitApiKey }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: copy.connectOAuth }),
    ).toBeNull();
    expect(screen.getByText(copy.privacyKeep)).toBeVisible();
  });

  it("offers OAuth first when it is configured", () => {
    renderWithIntl(
      <PublicCalcomConnection
        data={{ ...view("pending"), oauthAvailable: true }}
        token={token}
      />,
    );
    expect(
      screen.getByRole("button", { name: copy.connectOAuth }),
    ).toBeVisible();
    expect(screen.getByText(copy.orApiKey)).toBeVisible();
  });

  it("shows progress, success with disconnect, failure, and an unusable link", () => {
    const { unmount } = renderWithIntl(
      <PublicCalcomConnection data={view("connecting")} token={token} />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(copy.pendingTitle);
    unmount();
    const connected = renderWithIntl(
      <PublicCalcomConnection data={view("connected")} token={token} />,
    );
    expect(screen.getByText(copy.completeTitle)).toBeVisible();
    expect(screen.getByRole("button", { name: copy.disconnect })).toBeVisible();
    expect(screen.getByText(copy.revokeHelp)).toBeVisible();
    connected.unmount();
    const failed = renderWithIntl(
      <PublicCalcomConnection data={view("failed")} token={token} />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(copy.failedTitle);
    failed.unmount();
    renderWithIntl(
      <PublicCalcomConnection data={{ status: "unavailable" }} token={token} />,
    );
    expect(screen.getByText(copy.unavailableTitle)).toBeVisible();
    expect(screen.queryByLabelText(copy.apiKeyLabel)).toBeNull();
  });
});

function manager(
  overrides: Partial<CalcomHiringManager> = {},
): CalcomHiringManager {
  return {
    email: "manager@example.test",
    roleTitles: ["Engineer"],
    connection: null,
    invitation: null,
    ...overrides,
  };
}

describe("Company booking sync card", () => {
  it("derives one status per hiring manager", () => {
    expect(calcomStatus(manager())).toBe("none");
    expect(
      calcomStatus(
        manager({
          invitation: {
            id,
            status: "pending",
            expiresAt: "2026-12-02T00:00:00Z",
          },
        }),
      ),
    ).toBe("invited");
    const connection = {
      id,
      status: "connected" as const,
      workOperation: null,
      lastErrorCode: null,
      connectedAt: null,
      emailMismatch: false,
    };
    expect(calcomStatus(manager({ connection }))).toBe("connected");
    expect(
      calcomStatus(
        manager({ connection: { ...connection, status: "revoked" } }),
      ),
    ).toBe("revoked");
    expect(
      calcomStatus(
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

  it("lists hiring managers with their action and warns on an email mismatch", () => {
    renderWithIntl(
      <CompanyCalcomCard
        view={{
          outcome: "loaded",
          companyId: id,
          hiringManagers: [
            manager(),
            manager({
              email: "other@example.test",
              connection: {
                id,
                status: "connected",
                workOperation: null,
                lastErrorCode: null,
                connectedAt: null,
                emailMismatch: true,
              },
            }),
          ],
        }}
      />,
    );
    expect(screen.getByRole("button", { name: card.createLink })).toBeVisible();
    expect(screen.getByRole("button", { name: card.disconnect })).toBeVisible();
    expect(screen.getByText(card.emailMismatch)).toBeVisible();
  });

  it("explains an empty Company", () => {
    renderWithIntl(
      <CompanyCalcomCard
        view={{ outcome: "loaded", companyId: id, hiringManagers: [] }}
      />,
    );
    expect(screen.getByText(card.empty)).toBeVisible();
  });
});
