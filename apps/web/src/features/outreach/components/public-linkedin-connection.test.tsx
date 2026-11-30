import { describe, expect, it, vi } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { renderWithIntl } from "@/test/render-with-intl";
import englishMessages from "../../../../messages/en.json";
import { PublicLinkedInConnection } from "./public-linkedin-connection";
import type { PublicLinkedInData } from "../client-linkedin-view";
const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../public-linkedin-actions", () => ({
  requestPublicLinkedInAction: mocks.request,
}));
const copy = englishMessages.Product.Outreach.linkedinConnection;
const base = {
  outcome: "loaded" as const,
  companyName: "Example",
  roleTitle: "Engineer",
  expectedProfileUrl: "https://www.linkedin.com/in/synthetic-sender/",
  expiresAt: "2026-12-01T00:00:00Z",
  status: "pending" as const,
  attemptId: null,
  canConnect: true,
  canSubmitPin: false,
  canReconnect: false,
  lockVersion: 0,
};
describe("private LinkedIn connection page", () => {
  it("requires explicit credential submission and shows password-reset help immediately", () => {
    const data: PublicLinkedInData = { status: "ready", view: base };
    renderWithIntl(
      <PublicLinkedInConnection data={data} token={"a".repeat(43)} />,
    );
    expect(mocks.request).not.toHaveBeenCalled();
    expect(screen.getByLabelText(copy.username)).toBeInTheDocument();
    expect(screen.getByLabelText(copy.password)).toHaveAttribute(
      "type",
      "password",
    );
    expect(screen.getByText(copy.forgotPassword)).toBeInTheDocument();
    const help = screen.getByRole("link", { name: copy.openLinkedIn });
    expect(help).toHaveAttribute("target", "_blank");
    expect(help).toHaveAttribute("rel", "noopener noreferrer");
    expect(help).toHaveAttribute(
      "href",
      "https://www.linkedin.com/checkpoint/rp/request-password-reset",
    );
  });
  it("shows Provena branding and the profile to sign in as, without a pending status line", () => {
    renderWithIntl(
      <PublicLinkedInConnection
        data={{ status: "ready", view: base }}
        token={"a".repeat(43)}
      />,
    );
    expect(screen.getByText(copy.brand)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: copy.title }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("linkedin.com/in/synthetic-sender"),
    ).toBeInTheDocument();
    expect(screen.queryByText(copy.status.pending)).not.toBeInTheDocument();
    expect(screen.getByText(copy.footer)).toBeInTheDocument();
  });
  it("confirms a connected account without asking for credentials", () => {
    renderWithIntl(
      <PublicLinkedInConnection
        data={{
          status: "ready",
          view: { ...base, status: "connected", canConnect: false },
        }}
        token={"a".repeat(43)}
      />,
    );
    expect(screen.getByText(copy.status.connected)).toBeInTheDocument();
    expect(screen.getByText(copy.connectedHint)).toBeInTheDocument();
    expect(screen.queryByLabelText(copy.password)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: copy.refresh }),
    ).not.toBeInTheDocument();
  });
  it("reloads a definite rejection as an explicit same-capability credential retry", async () => {
    const rejected = {
      ...base,
      status: "rejected" as const,
      attemptId: "00000000-0000-4000-8000-000000000301",
      canConnect: true,
      lockVersion: 2,
    };
    mocks.request.mockResolvedValue({
      status: "pending",
      connectionStatus: "connecting",
      view: {
        ...rejected,
        status: "connecting",
        canConnect: false,
        lockVersion: 4,
      },
      notice: null,
    });
    const rendered = renderWithIntl(
      <PublicLinkedInConnection
        data={{ status: "ready", view: rejected }}
        token={"a".repeat(43)}
      />,
    );
    expect(mocks.request).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(copy.username), {
      target: { value: "synthetic@example.test" },
    });
    fireEvent.change(screen.getByLabelText(copy.password), {
      target: { value: "synthetic-password" },
    });
    const form = screen
      .getByRole("button", { name: copy.connect })
      .closest("form");
    if (!form) throw new Error("Expected credential form");
    fireEvent.submit(form);
    await waitFor(() => expect(mocks.request).toHaveBeenCalledOnce());
    const submitted = mocks.request.mock.calls[0]?.[1];
    expect(submitted).toBeInstanceOf(FormData);
    expect(submitted.get("operation")).toBe("connect");
    expect(submitted.get("attemptId")).toBe(rejected.attemptId);
    expect(submitted.get("lockVersion")).toBe("2");
    await waitFor(() =>
      expect(screen.queryByLabelText(copy.password)).not.toBeInTheDocument(),
    );
    rendered.unmount();
    renderWithIntl(
      <PublicLinkedInConnection
        data={{ status: "ready", view: rejected }}
        token={"a".repeat(43)}
      />,
    );
    expect(screen.getByLabelText(copy.password)).toHaveValue("");
    expect(mocks.request).toHaveBeenCalledOnce();
  });
  it.each(["pending", "rejected", "unknown", "expired", "revoked"] as const)(
    "never infers Connect permission from %s",
    (status) => {
      renderWithIntl(
        <PublicLinkedInConnection
          data={{
            status: "ready",
            view: {
              ...base,
              status,
              canConnect: false,
              attemptId: "known-opaque-attempt",
            },
          }}
          token={"a".repeat(43)}
        />,
      );
      expect(screen.queryByLabelText(copy.password)).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: copy.connect }),
      ).not.toBeInTheDocument();
      if (status === "rejected") {
        const form = screen
          .getByRole("button", { name: copy.refresh })
          .closest("form");
        expect(form?.querySelector('input[name="operation"]')).toHaveValue(
          "poll",
        );
      }
    },
  );
  it("offers optional PIN only for the trusted admitted account", () => {
    renderWithIntl(
      <PublicLinkedInConnection
        data={{
          status: "ready",
          view: {
            ...base,
            status: "unknown",
            attemptId: "synthetic-attempt",
            canConnect: false,
            canSubmitPin: true,
          },
        }}
        token={"a".repeat(43)}
      />,
    );
    expect(screen.getByText(copy.optionalPin)).toBeInTheDocument();
    expect(screen.getByLabelText(copy.pin)).toBeInTheDocument();
    expect(screen.getByText(copy.status.unknown)).toBeInTheDocument();
    expect(screen.queryByLabelText(copy.password)).not.toBeInTheDocument();
  });
  it("withholds private controls on an expired or unavailable link", () => {
    renderWithIntl(
      <PublicLinkedInConnection
        data={{ status: "unavailable" }}
        token={"a".repeat(43)}
      />,
    );
    expect(screen.getByText(copy.unavailableTitle)).toBeInTheDocument();
    expect(screen.getByText(copy.unavailable)).toBeInTheDocument();
    expect(screen.getByText(copy.brand)).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
});
