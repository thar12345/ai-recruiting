import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type {
  CandidateReviewDetail,
  CandidateReviewQueue,
} from "@provena/application";
import { renderWithIntl } from "@/test/render-with-intl";
import { ReviewScreen } from "./review-screen";

const queue: CandidateReviewQueue = {
  runId: "11111111-1111-4111-8111-111111111111",
  runNumber: 2,
  runStatus: "completed",
  strategyVersionId: "22222222-2222-4222-8222-222222222222",
  storedCount: 60,
  pendingCount: 55,
  approvedCount: 2,
  rejectedCount: 1,
  skippedCount: 1,
  unavailableCount: 1,
  selectedResultId: "33333333-3333-4333-8333-333333333333",
  selectedReviewable: true,
  selectedPosition: 1,
  previousResultId: null,
  nextResultId: "44444444-4444-4444-8444-444444444444",
};
const detail: CandidateReviewDetail = {
  resultId: queue.selectedResultId!,
  runId: queue.runId,
  runNumber: 2,
  strategyVersionId: queue.strategyVersionId,
  strategyVersionNumber: 3,
  profileSnapshotId: "55555555-5555-4555-8555-555555555555",
  profileSchemaVersion: 2,
  observedAt: new Date("2026-09-21T00:00:00Z"),
  matchScore: 70,
  profile: {
    fullName: "Synthetic Candidate",
    headline: "Stored headline",
    location: null,
    currentTitle: "Engineer",
    currentCompanyName: "Synthetic Company",
    photoUrl: null,
    linkedinUrl: "https://www.linkedin.com/in/synthetic-candidate",
    currentEmployment: [],
    pastEmployment: [],
    schools: [],
  },
  signalScores: {
    schemaVersion: 1,
    judgementPending: 1,
    criteria: [
      {
        key: "opaque-criterion-key",
        signal: "title_match",
        status: "scored",
        fulfilment: 0.5,
        weight: "high",
      },
    ],
    facts: {
      tenure: { averageMonths: 24, currentMonths: null, employers: 2 },
      trajectory: { label: "unknown", promotions: 0, spanMonths: null },
    },
  },
  evaluation: null,
};

describe("saved candidate profile review", () => {
  it("renders score evidence without a fabricated tier and keeps run-pinned navigation accessible", () => {
    renderWithIntl(
      <ReviewScreen
        roleId="role"
        companyName="Company"
        roleTitle="Role"
        data={{
          queue: { outcome: "loaded", queue },
          detail: { outcome: "loaded", detail },
        }}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Synthetic Candidate" }),
    ).toHaveFocus();
    expect(screen.getByRole("button", { name: /^Previous$/u })).toBeDisabled();
    expect(screen.getByRole("link", { name: /^Next$/u })).toHaveAttribute(
      "href",
      `/roles/role/review?run=${queue.runId}&candidate=${queue.nextResultId}`,
    );
    expect(screen.getByRole("link", { name: "Exit Run 2" })).toHaveAttribute(
      "href",
      `/roles/role/sourcing?run=${queue.runId}`,
    );
    expect(screen.queryByText(/Tier/u)).not.toBeInTheDocument();
    expect(screen.getByText("Title matches")).toBeVisible();
    expect(screen.getByText("50% fulfilment · High weight")).toBeVisible();
    expect(screen.queryByText("opaque-criterion-key")).not.toBeInTheDocument();
    expect(screen.getByText("Engineer")).toBeVisible();
    expect(screen.getByText("Synthetic Company")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Approve|Reject|Skip/u }),
    ).not.toBeInTheDocument();
  });

  it("retains whole-run counts and navigation after a detail failure", () => {
    renderWithIntl(
      <ReviewScreen
        roleId="role"
        companyName="Company"
        roleTitle="Role"
        data={{
          queue: { outcome: "loaded", queue },
          detail: { outcome: "unavailable" },
        }}
      />,
    );
    const counts = screen.getByLabelText("Whole-run review counts");
    expect(within(counts).getByText("60")).toBeVisible();
    expect(within(counts).getByText("55")).toBeVisible();
    expect(screen.getByText("Profile detail is unavailable")).toBeVisible();
    expect(screen.getByRole("link", { name: /^Next$/u })).toBeVisible();
    expect(screen.getByRole("link", { name: "Exit Run 2" })).toBeVisible();
  });

  it("does not offer a next URL after the final candidate", () => {
    renderWithIntl(
      <ReviewScreen
        roleId="role"
        companyName="Company"
        roleTitle="Role"
        data={{
          queue: {
            outcome: "loaded",
            queue: { ...queue, selectedPosition: 55, nextResultId: null },
          },
          detail: { outcome: "loaded", detail },
        }}
      />,
    );
    expect(screen.getByRole("button", { name: /^Next$/u })).toBeDisabled();
    expect(
      screen.queryByRole("link", { name: /^Next$/u }),
    ).not.toBeInTheDocument();
  });
});
