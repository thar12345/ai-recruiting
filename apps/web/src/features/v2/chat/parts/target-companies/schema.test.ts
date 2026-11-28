// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  targetCompaniesProductEngineerSample,
  targetCompaniesSample,
} from "@/features/v2/sample-data/chat/target-companies";

import { resolveV2ChatPart } from "../validate";
import { targetCompaniesSchema } from "./schema";

const ranked = (name: string, rank: number) => ({
  name,
  why: `${name} is hiring`,
  openness: 40,
  source: "market" as const,
  state: "ranked" as const,
  rank,
  status: "queued" as const,
});

const dropped = (name: string) => ({
  name,
  why: `${name} is too large`,
  openness: 10,
  source: "recommended" as const,
  state: "dropped" as const,
});

function parses(companies: readonly unknown[]): boolean {
  return targetCompaniesSchema.safeParse({ roleId: "fe", companies }).success;
}

describe("targetCompaniesSchema", () => {
  it("accepts both samples", () => {
    expect(targetCompaniesSchema.safeParse(targetCompaniesSample).success).toBe(
      true,
    );
    expect(
      targetCompaniesSchema.safeParse(targetCompaniesProductEngineerSample)
        .success,
    ).toBe(true);
  });

  it("accepts ranked rows followed by dropped rows", () => {
    expect(parses([ranked("A", 1), ranked("B", 2), dropped("C")])).toBe(true);
    expect(parses([ranked("A", 1)])).toBe(true);
  });

  it("rejects a gap or a repeat in the ranks", () => {
    expect(parses([ranked("A", 1), ranked("B", 3)])).toBe(false);
    expect(parses([ranked("A", 1), ranked("B", 1)])).toBe(false);
    expect(parses([ranked("A", 2)])).toBe(false);
  });

  it("rejects a dropped row before a ranked one", () => {
    expect(parses([dropped("C"), ranked("A", 1)])).toBe(false);
  });

  it("rejects an empty list", () => {
    expect(parses([])).toBe(false);
  });

  it("rejects an openness above 100 and an unknown status or source", () => {
    expect(parses([{ ...ranked("A", 1), openness: 101 }])).toBe(false);
    expect(parses([{ ...ranked("A", 1), status: "paused" }])).toBe(false);
    expect(parses([{ ...ranked("A", 1), source: "rumour" }])).toBe(false);
  });

  it("rejects a row with no state or an unknown one", () => {
    expect(parses([{ ...ranked("A", 1), state: undefined }])).toBe(false);
    expect(parses([{ ...dropped("A"), state: "unknown" }])).toBe(false);
  });

  it("gives an unsupported part for an invalid payload", () => {
    expect(
      resolveV2ChatPart({
        kind: "target-companies",
        data: { roleId: "fe", companies: [ranked("A", 2)] },
      }),
    ).toEqual({ status: "unsupported" });
  });
});
