import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CandidateCompensation } from "@provena/contracts";

import { renderWithIntl } from "@/test/render-with-intl";
import { RefreshableCandidateCompensation } from "./refreshable-candidate-compensation";

const component = {
  status: "estimated",
  confidence: 4,
  confidenceReason: "role_and_market_clear",
  range: { min: 300_000, max: 350_000 },
} as const;
const estimate: CandidateCompensation = {
  schemaVersion: 1,
  currency: "CAD",
  currentRole: { employer: "Example Software", title: "Engineer" },
  base: component,
  bonus: { ...component, range: { min: 0, max: 0 } },
  equity: { ...component, range: { min: 0, max: 0 } },
  total: component,
};
const props = {
  resultId: "00000000-0000-4000-8000-000000000001",
  roleId: "00000000-0000-4000-8000-000000000002",
  source: "regular" as const,
  value: { status: "pending" as const, estimate: null, estimatedAt: null },
  budget: {
    source: "role_brain" as const,
    budgets: [
      {
        basis: "total" as const,
        currency: "CAD",
        period: "annual" as const,
        min: 200_000,
        max: 250_000,
      },
    ],
  },
};

describe("RefreshableCandidateCompensation", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("updates a pending estimate above budget without navigating or resetting sibling input", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        Response.json({ status: "estimated", estimate, estimatedAt: null }),
      );
    vi.stubGlobal("fetch", fetch);
    renderWithIntl(
      <>
        <input aria-label="Decision note" defaultValue="Keep this note" />
        <RefreshableCandidateCompensation {...props} />
      </>,
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(
      screen.getByText("Compensation estimate is being prepared."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh estimate" }));
    expect(
      await screen.findByText(
        "Total compensation: above this search’s budget.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Decision note" })).toHaveValue(
      "Keep this note",
    );
    expect(fetch).toHaveBeenCalledWith(
      `/api/roles/${props.roleId}/compensation?result=${props.resultId}&source=regular`,
      expect.objectContaining({
        credentials: "same-origin",
        cache: "no-store",
      }),
    );
    expect(
      screen.getByRole("button", { name: "Refresh estimate" }),
    ).toBeInTheDocument();
  });

  it("keeps its previous estimate and offers retry when the read fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 503 })),
    );
    renderWithIntl(
      <RefreshableCandidateCompensation
        {...props}
        value={{ status: "estimated", estimate, estimatedAt: null }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh estimate" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The estimate could not be refreshed. Try again.",
    );
    expect(
      screen.getByText("Engineer at Example Software"),
    ).toBeInTheDocument();
  });

  it("does not offer refresh during a decision save", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    renderWithIntl(<RefreshableCandidateCompensation {...props} disabled />);
    const button = screen.getByRole("button", { name: "Refresh estimate" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("lets a newer authoritative value replace the same candidate's local answer", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ status: "estimated", estimate, estimatedAt: null }),
        ),
    );
    const { rerender } = renderWithIntl(
      <RefreshableCandidateCompensation {...props} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh estimate" }));
    await screen.findByText("Engineer at Example Software");
    rerender(
      <RefreshableCandidateCompensation
        {...props}
        value={{ status: "unavailable", estimate: null, estimatedAt: null }}
      />,
    );
    expect(
      screen.queryByText("Engineer at Example Software"),
    ).not.toBeInTheDocument();
  });

  it("withdraws a cached estimate when access is refused after suppression or redaction", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 404 })),
    );
    renderWithIntl(
      <RefreshableCandidateCompensation
        {...props}
        value={{ status: "estimated", estimate, estimatedAt: null }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh estimate" }));
    await screen.findByRole("alert");
    expect(
      screen.queryByText("Engineer at Example Software"),
    ).not.toBeInTheDocument();
  });

  it("does not carry a refreshed estimate onto another candidate", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ status: "estimated", estimate, estimatedAt: null }),
        ),
    );
    const { rerender } = renderWithIntl(
      <RefreshableCandidateCompensation {...props} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh estimate" }));
    await screen.findByText("Engineer at Example Software");
    rerender(
      <RefreshableCandidateCompensation
        {...props}
        resultId="00000000-0000-4000-8000-000000000003"
      />,
    );
    await waitFor(() =>
      expect(
        screen.queryByText("Engineer at Example Software"),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.getByText("Compensation estimate is being prepared."),
    ).toBeInTheDocument();
  });
});
