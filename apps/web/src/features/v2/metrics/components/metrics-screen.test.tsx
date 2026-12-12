import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import englishMessages from "../../../../../messages/en.json";
import type { MetricsState } from "../metrics-figures";
import { MetricsScreen } from "./metrics-screen";

const metrics = englishMessages.V2.Metrics;

function renderScreen(
  initialFocus: {
    companyId: "string" | "harbor" | null;
    roleId: "pe" | null;
  } = {
    companyId: null,
    roleId: null,
  },
  state: MetricsState = "default",
) {
  return renderWithIntl(
    <MetricsScreen initialFocus={initialFocus} state={state} />,
  );
}

function card(label: string): HTMLElement {
  const keyRates = screen.getByRole("region", { name: metrics.keyRates.label });
  const element = within(keyRates).getByText(label).parentElement;
  if (element === null) throw new Error(`No card for ${label}`);

  return element;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("MetricsScreen", () => {
  it("opens on 90 days with the seven key rates and the sections", () => {
    renderScreen();

    expect(
      screen.getByRole("heading", { level: 1, name: metrics.title }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: metrics.window.d90 }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(
        screen.getByRole("region", { name: metrics.keyRates.label }),
      ).getAllByText(/./u, { selector: "span.font-medium" }),
    ).toHaveLength(7);
    for (const name of [
      metrics.pipeline.title,
      metrics.trend.title,
      metrics.byRole.title,
    ]) {
      expect(screen.getByRole("heading", { level: 2, name })).toBeVisible();
    }
    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "Approval rate by judge verdict",
      }),
    ).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: metrics.breakdowns.cycle.title }),
    ).not.toBeInTheDocument();
  });

  it("shows the counts, never a percentage, for a rate under its minimum", () => {
    renderScreen();

    const client = card(metrics.keyRates.clientApproval.label);
    expect(within(client).getByText("6 of 9")).toBeVisible();
    expect(
      within(client).getByText("Rate shows from 10 sent to the client"),
    ).toBeVisible();
    expect(client).not.toHaveTextContent("%");
    expect(card(metrics.keyRates.approval.label)).toHaveTextContent("%");
  });

  it("shows the monthly table headings for 1 year", () => {
    renderScreen();

    fireEvent.click(screen.getByRole("button", { name: metrics.window.d365 }));

    expect(
      screen.getAllByRole("columnheader", {
        name: metrics.trend.month,
        hidden: true,
      }),
    ).toHaveLength(3);
    expect(screen.getByText(metrics.trend.monthly)).toBeVisible();
  });

  it("shows the empty state for Harbor, which has no roles", () => {
    renderScreen({ companyId: "harbor", roleId: null });

    expect(screen.getByText(metrics.empty)).toBeVisible();
    expect(
      screen.queryByRole("region", { name: metrics.keyRates.label }),
    ).not.toBeInTheDocument();
  });

  it("adds the cycle breakdown and drops By role for a single role", () => {
    renderScreen({ companyId: "string", roleId: "pe" });

    expect(
      screen.getByRole("heading", {
        level: 2,
        name: metrics.breakdowns.cycle.title,
      }),
    ).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: metrics.byRole.title }),
    ).not.toBeInTheDocument();
  });

  it("keeps the focus in the address as the chips change", () => {
    const replaceState = vi.spyOn(history, "replaceState");
    renderScreen();

    fireEvent.click(screen.getByRole("button", { name: "Product Engineer" }));
    fireEvent.click(screen.getByRole("button", { name: "String" }));

    expect(replaceState).toHaveBeenLastCalledWith(
      null,
      "",
      "/v2/metrics?company=string",
    );
  });

  it("shows no percentage in a card under the minimum, for a single role over 30 days", () => {
    renderScreen({ companyId: "string", roleId: "pe" });
    fireEvent.click(screen.getByRole("button", { name: metrics.window.d30 }));

    const approval = card(metrics.keyRates.approval.label);
    expect(approval).not.toHaveTextContent("%");
    expect(approval).toHaveTextContent("Rate shows from 10 decided");
    expect(card(metrics.keyRates.timeToDecide.label)).toHaveTextContent(
      "Too few decision times",
    );
  });

  it("reads the outcome figures as Unavailable and keeps the review ones", () => {
    renderScreen({ companyId: null, roleId: null }, "outcome-unavailable");

    for (const label of [
      metrics.keyRates.reply.label,
      metrics.keyRates.interested.label,
      metrics.keyRates.clientApproval.label,
      metrics.keyRates.cost.label,
      metrics.keyRates.aiAnswered.label,
    ]) {
      expect(card(label)).toHaveTextContent(metrics.unavailable.value);
    }
    expect(card(metrics.keyRates.cost.label)).not.toHaveTextContent("$");
    expect(card(metrics.keyRates.approval.label)).toHaveTextContent("%");
    expect(card(metrics.keyRates.timeToDecide.label)).not.toHaveTextContent(
      metrics.unavailable.value,
    );
    expect(
      screen
        .getByRole("heading", { level: 3, name: metrics.charts.cost.title })
        .closest("figure"),
    ).toHaveTextContent(metrics.unavailable.value);
  });

  it("reads the review figures as Unavailable and keeps the outcome ones", () => {
    renderScreen({ companyId: null, roleId: null }, "review-unavailable");

    expect(card(metrics.keyRates.approval.label)).toHaveTextContent(
      metrics.unavailable.value,
    );
    expect(card(metrics.keyRates.timeToDecide.label)).toHaveTextContent(
      metrics.unavailable.value,
    );
    expect(card(metrics.keyRates.cost.label)).toHaveTextContent("$");
    expect(
      screen
        .getByRole("heading", { level: 3, name: metrics.charts.approved.title })
        .closest("figure"),
    ).toHaveTextContent(metrics.unavailable.value);
  });
});
