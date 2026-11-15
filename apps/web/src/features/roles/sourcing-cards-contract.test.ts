// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  loaded,
  reviewRow,
  reviewRun,
  row,
  run,
} from "@/features/roles/components/candidate-review/results-test-fixtures";

import {
  sourcingCardProfilePath,
  sourcingCardsPageResponseSchema,
  sourcingCardsPageSize,
} from "./sourcing-cards-contract";

const page = {
  band: "match",
  pagination: {
    hasNext: false,
    hasPrevious: false,
    page: 1,
    pageSize: sourcingCardsPageSize,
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
      location: "Lisbon, Portugal",
      photoUrl: "https://images.example.test/face.jpg",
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

  it("pages by twenty-five, and still accepts the other sizes the results door serves", () => {
    expect(sourcingCardsPageSize).toBe(25);
    for (const pageSize of [25, 50, 100]) {
      expect(
        sourcingCardsPageResponseSchema.safeParse(
          wire({ ...page, pagination: { ...page.pagination, pageSize } }),
        ).success,
      ).toBe(true);
    }
  });

  it("accepts a row whose face is unknown", () => {
    expect(
      sourcingCardsPageResponseSchema.safeParse(
        wire({
          ...page,
          rows: [{ ...page.rows[0], location: null, photoUrl: null }],
        }),
      ).success,
    ).toBe(true);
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
      "a page of a size the results door does not serve",
      { pagination: { ...page.pagination, pageSize: 30 } },
    ],
    [
      "a photo that is not https",
      {
        rows: [
          { ...page.rows[0], photoUrl: "http://images.example.test/face.jpg" },
        ],
      },
    ],
    [
      "a photo that is not a URL",
      { rows: [{ ...page.rows[0], photoUrl: "face.jpg" }] },
    ],
    [
      "a location past its bound",
      { rows: [{ ...page.rows[0], location: "x".repeat(301) }] },
    ],
    [
      "a row with no photo key",
      { rows: [{ ...page.rows[0], photoUrl: undefined }] },
    ],
    [
      "a row with no location key",
      { rows: [{ ...page.rows[0], location: undefined }] },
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

describe("sourcingCardProfilePath", () => {
  it("names the Role in the path and the run and result in the query", () => {
    expect(
      sourcingCardProfilePath(
        "11111111-1111-4111-8111-111111111111",
        "33333333-3333-4333-8333-333333333333",
        "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      ),
    ).toBe(
      "/api/roles/11111111-1111-4111-8111-111111111111/sourcing/profile?result=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa&run=33333333-3333-4333-8333-333333333333",
    );
  });
});
