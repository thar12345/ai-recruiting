import { screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import {
  SourcingRunHistoryPanel,
  SourcingRunHistorySkeleton,
} from "./sourcing-run-history-panel";

const id = (suffix: string) =>
  `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;

afterEach(() => vi.restoreAllMocks());

describe("SourcingRunHistoryPanel", () => {
  it("exposes the history heading and a navigation link without button-semantics errors", () => {
    const consoleError = vi.spyOn(console, "error");
    renderWithIntl(
      <SourcingRunHistoryPanel
        history={{
          companyId: id("1"),
          latestRunId: id("3"),
          roleId: id("2"),
          runs: [
            {
              completedAt: "2026-09-09T13:05:00.000Z",
              completionRevision: 1,
              createdAt: "2026-09-09T13:00:00.000Z",
              id: id("3"),
              qualifiedCount: 2,
              requestedBatchSize: 100,
              returnedCount: 3,
              runNumber: 1,
              source: "crust_search",
              status: "completed",
              tierCounts: { tier1: 1, tier2: 1, tier3: 0 },
            },
          ],
          schemaVersion: 1,
          truncated: false,
        }}
        selectedRunId={null}
      />,
    );

    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "Sourcing run history",
      }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Viewing" })).toHaveAttribute(
      "href",
      `/roles/${id("2")}/sourcing?runId=${id("3")}`,
    );
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("keeps the loading title in the heading hierarchy", () => {
    renderWithIntl(<SourcingRunHistorySkeleton />);

    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "Sourcing run history",
      }),
    ).toBeVisible();
  });
});
