import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CandidateReviewRunSummary } from "@provena/application";
import type { CandidateReviewRunsData } from "@/features/roles/candidate-review-runs-data";
import { renderWithIntl } from "@/test/render-with-intl";
import { UnfinishedReviewRuns } from "./unfinished-review-runs";

const roleId = "11111111-1111-4111-8111-111111111111";
const pendingRun: CandidateReviewRunSummary = {
  runId: "22222222-2222-4222-8222-222222222222",
  runNumber: 12,
  completedAt: new Date("2026-09-21T12:00:00Z"),
  storedCount: 60,
  pendingCount: 57,
  skippedCount: 3,
  approvedCount: 0,
  rejectedCount: 0,
  unavailableCount: 0,
  entryPass: "pending",
  entryResultId: "33333333-3333-4333-8333-333333333333",
  strategyId: "66666666-6666-4666-8666-666666666666",
  threadTitle: null,
  threadNumber: 1,
};
const skippedRun: CandidateReviewRunSummary = {
  ...pendingRun,
  runId: "44444444-4444-4444-8444-444444444444",
  runNumber: 3,
  storedCount: 8,
  pendingCount: 0,
  skippedCount: 2,
  approvedCount: 6,
  entryPass: "skipped",
  entryResultId: "55555555-5555-4555-8555-555555555555",
};

describe("unfinished candidate review runs", () => {
  it("counts pending and skipped rows as undecided and opens each run on Decision = Undecided", () => {
    renderWithIntl(
      <UnfinishedReviewRuns
        roleId={roleId}
        data={{
          status: "ready",
          result: {
            outcome: "loaded",
            runs: [pendingRun, skippedRun],
            hasMore: false,
          },
        }}
      />,
    );

    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText("60 undecided")).toBeVisible();
    expect(within(rows[1]!).getByText("2 undecided")).toBeVisible();
    expect(
      within(rows[0]!).getByRole("link", { name: "Review undecided · 60" }),
    ).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?thread=${pendingRun.strategyId}&run=${pendingRun.runId}&resultsReview=undecided`,
    );
    expect(
      within(rows[1]!).getByRole("link", { name: "Review undecided · 2" }),
    ).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?thread=${skippedRun.strategyId}&run=${skippedRun.runId}&resultsReview=undecided`,
    );
    expect(
      screen.queryByRole("link", { name: /Resume review|Review skipped/u }),
    ).toBeNull();
    for (const [index, run] of [pendingRun, skippedRun].entries()) {
      expect(
        within(rows[index]!).getByRole("link", { name: "View results" }),
      ).toHaveAttribute(
        "href",
        `/roles/${roleId}/sourcing?thread=${run.strategyId}&run=${run.runId}`,
      );
    }
    expect(screen.queryByRole("link", { name: "Show older runs" })).toBeNull();
  });

  it("pages from the last returned run number when older unfinished work exists", () => {
    renderWithIntl(
      <UnfinishedReviewRuns
        roleId={roleId}
        data={{
          status: "ready",
          result: {
            outcome: "loaded",
            runs: [pendingRun, skippedRun],
            hasMore: true,
          },
        }}
      />,
    );
    expect(
      screen.getByRole("link", { name: "Show older runs" }),
    ).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?step=review&reviewRunsBefore=3`,
    );
  });

  it("keeps the chat the page is showing when paging older runs", () => {
    const chatId = "77777777-7777-4777-8777-777777777777";
    renderWithIntl(
      <UnfinishedReviewRuns
        roleId={roleId}
        threadParam={chatId}
        data={{
          status: "ready",
          result: {
            outcome: "loaded",
            runs: [pendingRun, skippedRun],
            hasMore: true,
          },
        }}
      />,
    );
    expect(
      screen.getByRole("link", { name: "Show older runs" }),
    ).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?step=review&thread=${chatId}&reviewRunsBefore=3`,
    );
  });

  it("labels each run with the chat that ran it and opens its results in that chat", () => {
    const otherChat = "88888888-8888-4888-8888-888888888888";
    renderWithIntl(
      <UnfinishedReviewRuns
        roleId={roleId}
        data={{
          status: "ready",
          result: {
            outcome: "loaded",
            runs: [
              { ...pendingRun, threadTitle: "Fintech SDRs" },
              { ...skippedRun, strategyId: otherChat, threadTitle: null },
            ],
            hasMore: false,
          },
        }}
      />,
    );
    const rows = screen.getAllByRole("listitem");
    expect(within(rows[0]!).getByText("Chat: Fintech SDRs")).toBeVisible();
    expect(within(rows[1]!).getByText("Chat: New chat")).toBeVisible();
    expect(
      within(rows[1]!).getByRole("link", { name: "View results" }),
    ).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?thread=${otherChat}&run=${skippedRun.runId}`,
    );
  });

  it("reports a failed read without inventing an empty queue or resume destination", () => {
    renderWithIntl(
      <UnfinishedReviewRuns roleId={roleId} data={{ status: "unavailable" }} />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Saved review runs aren't available right now",
    );
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it.each<CandidateReviewRunsData>([
    {
      status: "ready",
      result: { outcome: "loaded", runs: [], hasMore: false },
    },
    { status: "ready", result: { outcome: "actor_forbidden" } },
  ])("shows no review destinations when no run was returned (%#)", (data) => {
    const { container } = renderWithIntl(
      <UnfinishedReviewRuns roleId={roleId} data={data} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
