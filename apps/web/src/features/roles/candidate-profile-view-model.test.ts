import { describe, expect, it } from "vitest";
import type { CandidateReviewPosition } from "@provena/application";
import {
  formatCandidateReviewDate,
  orderCandidateReviewHistory,
} from "./candidate-profile-view-model";

describe("saved candidate chronology", () => {
  it("sorts calendar months chronologically and preserves tied promotions and undated jobs", () => {
    const jobs: CandidateReviewPosition[] = [
      {
        title: "October",
        employerDomain: null,
        employerName: "A",
        startDate: null,
        endDate: { precision: "month", value: "2023-10" },
      },
      {
        title: "January",
        employerDomain: null,
        employerName: "A",
        startDate: null,
        endDate: { precision: "month", value: "2023-01" },
      },
      {
        title: "Year only",
        employerDomain: null,
        employerName: "A",
        startDate: null,
        endDate: { precision: "year", value: "2024" },
      },
      {
        title: "Promotion",
        employerDomain: null,
        employerName: "A",
        startDate: null,
        endDate: { precision: "month", value: "2023-10" },
      },
      {
        title: "Undated",
        employerDomain: null,
        employerName: "A",
        startDate: null,
        endDate: null,
      },
    ];
    expect(orderCandidateReviewHistory(jobs).map((job) => job.title)).toEqual([
      "Year only",
      "October",
      "Promotion",
      "January",
      "Undated",
    ]);
    expect(jobs[0]?.title).toBe("October");
  });

  it("retains date precision without a browser timezone shifting the month", () => {
    expect(
      formatCandidateReviewDate({ precision: "year", value: "2023" }, "en"),
    ).toBe("2023");
    expect(
      formatCandidateReviewDate({ precision: "month", value: "2023-01" }, "en"),
    ).toBe("Jan 2023");
    expect(formatCandidateReviewDate(null, "en")).toBeNull();
  });
});
