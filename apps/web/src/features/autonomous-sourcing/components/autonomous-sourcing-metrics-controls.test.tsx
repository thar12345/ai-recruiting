import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingMetricsControls } from "./autonomous-sourcing-metrics-controls";

const copy = englishMessages.Product.AutonomousSourcing.metrics.controls;
const path = "/beta/autonomous-sourcing/metrics";

describe("AutonomousSourcingMetricsControls", () => {
  it("links each window and each split to the same page, keeping the other choice", () => {
    renderWithIntl(
      <AutonomousSourcingMetricsControls
        choice={{ split: "policy", window: 30 }}
        path={path}
      />,
    );

    expect(
      [
        copy.windows[30],
        copy.windows[90],
        copy.windows[365],
        copy.windows.all,
      ].map((name) => screen.getByRole("link", { name }).getAttribute("href")),
    ).toEqual([
      `${path}?split=policy&window=30`,
      `${path}?split=policy&window=90`,
      `${path}?split=policy&window=365`,
      `${path}?split=policy&window=all`,
    ]);
    expect(
      [copy.splits.none, copy.splits.judge_prompt, copy.splits.policy].map(
        (name) => screen.getByRole("link", { name }).getAttribute("href"),
      ),
    ).toEqual([
      `${path}?split=none&window=30`,
      `${path}?split=judge_prompt&window=30`,
      `${path}?split=policy&window=30`,
    ]);
  });

  it("marks the window and the split that are chosen, and no other", () => {
    renderWithIntl(
      <AutonomousSourcingMetricsControls
        choice={{ split: "judge_prompt", window: "all" }}
        path={path}
      />,
    );

    const current = screen
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "true")
      .map((link) => link.textContent);
    expect(current).toEqual([copy.windows.all, copy.splits.judge_prompt]);
    expect(screen.getAllByRole("link")).toHaveLength(7);
  });

  it("names each group of choices for assistive technology", () => {
    renderWithIntl(
      <AutonomousSourcingMetricsControls
        choice={{ split: "none", window: 90 }}
        path={path}
      />,
    );

    expect(
      screen.getByRole("group", { name: copy.windowLabel }),
    ).toContainElement(screen.getByRole("link", { name: copy.windows[90] }));
    expect(
      screen.getByRole("group", { name: copy.splitLabel }),
    ).toContainElement(screen.getByRole("link", { name: copy.splits.none }));
  });

  it("links a Role's own page when given its path", () => {
    renderWithIntl(
      <AutonomousSourcingMetricsControls
        choice={{ split: "none", window: 90 }}
        path="/beta/autonomous-sourcing/00000000-0000-4000-8000-000000000201/metrics"
      />,
    );

    expect(
      screen.getByRole("link", { name: copy.windows[365] }),
    ).toHaveAttribute(
      "href",
      "/beta/autonomous-sourcing/00000000-0000-4000-8000-000000000201/metrics?split=none&window=365",
    );
  });
});
