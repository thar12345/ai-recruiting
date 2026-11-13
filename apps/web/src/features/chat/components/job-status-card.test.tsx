import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

const mocks = vi.hoisted(() => ({ useJobWatch: vi.fn() }));
vi.mock("@/features/chat/runtime/job-watch-poller", () => ({
  useJobWatch: mocks.useJobWatch,
}));

import type { ChatJobWatch } from "@/features/chat/job-watch-contract";
import { renderWithIntl } from "@/test/render-with-intl";

import { JobStatusCard } from "./job-status-card";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const runId = id(9);
const watch: ChatJobWatch = {
  costCapMicroUsd: null,
  costMicroUsd: 0,
  failureCode: null,
  matchCount: null,
  nearMissCount: null,
  roleId: id(8),
  runId,
  runNumber: 2,
  scannedCount: null,
  settledAt: null,
  state: "searching",
  toolCallId: id(5),
  watchId: id(4),
};

describe("JobStatusCard", () => {
  beforeEach(() => {
    mocks.useJobWatch.mockReset();
  });

  it("asks the poller about its own run and draws what it read", () => {
    mocks.useJobWatch.mockReturnValue({
      halted: false,
      pending: false,
      watch,
    });
    renderWithIntl(<JobStatusCard runId={runId} />);
    expect(mocks.useJobWatch).toHaveBeenCalledWith(runId);
    const card = screen.getByRole("group", { name: "Search 2 status" });
    expect(
      within(within(card).getByRole("list")).getByText("Searching"),
    ).toBeVisible();
  });

  it("draws a search just confirmed at its first step while its watch is read", () => {
    mocks.useJobWatch.mockReturnValue({
      halted: false,
      pending: true,
      watch: null,
    });
    renderWithIntl(<JobStatusCard runId={runId} />);
    const card = screen.getByRole("group", { name: "Search status" });
    expect(
      within(within(card).getByRole("list")).getByText("Starting"),
    ).toBeVisible();
  });

  it("draws nothing for a search that has no watch", () => {
    mocks.useJobWatch.mockReturnValue({
      halted: false,
      pending: false,
      watch: null,
    });
    const { container } = renderWithIntl(<JobStatusCard runId={runId} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("passes the poller's give-up on to the card", () => {
    mocks.useJobWatch.mockReturnValue({ halted: true, pending: false, watch });
    renderWithIntl(<JobStatusCard runId={runId} />);
    expect(screen.getByRole("status")).toHaveTextContent(/Reload the page/u);
  });

  it("draws a settled search as how it ended", () => {
    mocks.useJobWatch.mockReturnValue({
      halted: false,
      pending: false,
      watch: {
        ...watch,
        matchCount: 7,
        settledAt: "2026-11-13T10:05:00.000Z",
        state: "done",
      },
    });
    renderWithIntl(<JobStatusCard runId={runId} />);
    expect(screen.getByRole("status")).toHaveTextContent("Done: 7 matches");
  });
});
