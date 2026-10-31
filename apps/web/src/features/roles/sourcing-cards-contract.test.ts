// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  loaded,
  reviewRow,
  reviewRun,
  row,
  run,
} from "@/features/roles/components/sourcing/results-test-fixtures";

import { sourcingCardsPageResponseSchema } from "./sourcing-cards-contract";

const page = {
  band: "match",
  pagination: {
    hasNext: false,
    hasPrevious: false,
    page: 1,
    pageSize: 100,
    rangeEnd: 1,
    rangeStart: 1,
    totalCount: 1,
    totalPages: 1,
  },
  requirementLabels: { "req-1": "SDR title" },
  review: reviewRun,
  rows: [
    {
      ...row,
      band: "match",
      review: reviewRow(row.resultId, { profile: loaded() }),
    },
  ],
  run: { ...run, kind: "checklist" },
};
const wire = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

describe("sourcingCardsPageResponseSchema", () => {
  it("accepts a page with its run and the labels of the run's version", () => {
    expect(sourcingCardsPageResponseSchema.safeParse(wire(page)).success).toBe(
      true,
    );
  });

  it("accepts labels that could not be read as null, which the browser reads as unavailable", () => {
    expect(
      sourcingCardsPageResponseSchema.safeParse(
        wire({ ...page, requirementLabels: null }),
      ).success,
    ).toBe(true);
  });

  it.each([
    ["no labels field", { requirementLabels: undefined }],
    ["no run", { run: undefined }],
    ["an unknown field", { extra: true }],
    ["an unknown run field", { run: { ...page.run, secret: "x" } }],
    ["a run of an unknown kind", { run: { ...page.run, kind: "other" } }],
    [
      "a page of another size",
      { pagination: { ...page.pagination, pageSize: 25 } },
    ],
    [
      "more rows than a page",
      { rows: Array.from({ length: 101 }, () => page.rows[0]) },
    ],
  ])("refuses %s", (_name, override) => {
    expect(
      sourcingCardsPageResponseSchema.safeParse(wire({ ...page, ...override }))
        .success,
    ).toBe(false);
  });
});
