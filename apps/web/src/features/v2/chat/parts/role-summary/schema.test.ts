// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  roleSummaryOf,
  roleSummaryOfDraft,
  roleSummarySample,
} from "@/features/v2/sample-data/chat/role-summary";

import { roleSummarySchema } from "./schema";

const draft = roleSummaryOfDraft("draft-growth-marketer");

function accepts(value: unknown): boolean {
  return roleSummarySchema.safeParse(value).success;
}

describe("roleSummarySchema", () => {
  it("accepts every sample role and the draft", () => {
    for (const roleId of ["fe", "pe", "ae", "hod"] as const) {
      expect(accepts(roleSummaryOf(roleId)), roleId).toBe(true);
    }
    expect(accepts(roleSummarySample)).toBe(true);
    expect(accepts(draft)).toBe(true);
  });

  it("rejects a paused role whose sourcing is running", () => {
    expect(
      accepts({ ...roleSummaryOf("pe"), sourcing: { state: "running" } }),
    ).toBe(false);
  });

  it("rejects more replies than people contacted", () => {
    const live = roleSummaryOf("fe");

    expect(accepts({ ...live, counts: { ...live.counts, replied: 34 } })).toBe(
      false,
    );
    expect(
      accepts({
        ...roleSummaryOf("pe"),
        counts: { ...roleSummaryOf("pe").counts, replied: 13 },
      }),
    ).toBe(false);
  });

  it("rejects a negative count and a zero weekly target", () => {
    const live = roleSummaryOf("fe");

    expect(
      accepts({ ...live, counts: { ...live.counts, contacted: -1 } }),
    ).toBe(false);
    expect(accepts({ ...live, weeklyTarget: 0 })).toBe(false);
  });

  it("rejects an unknown status, pause reason and next step", () => {
    const live = roleSummaryOf("fe");

    expect(accepts({ ...live, status: "closed" })).toBe(false);
    expect(
      accepts({
        ...roleSummaryOf("pe"),
        sourcing: { state: "paused", pause: { reason: "bored" } },
      }),
    ).toBe(false);
    expect(accepts({ ...live, next: { kind: "wait" } })).toBe(false);
  });

  it("rejects a draft with nothing missing, and a draft with live fields only", () => {
    expect(accepts({ ...draft, missing: [] })).toBe(false);
    expect(accepts({ ...draft, setup: "ready" })).toBe(false);
    expect(accepts({ status: "draft", title: "Growth Marketer" })).toBe(false);
  });

  it("rejects an active role that has no cycle", () => {
    const withoutCycle: Record<string, unknown> = { ...roleSummaryOf("fe") };

    delete withoutCycle.cycle;

    expect(accepts(withoutCycle)).toBe(false);
  });

  it("rejects null, an empty object and an unrelated shape", () => {
    expect(accepts(null)).toBe(false);
    expect(accepts({})).toBe(false);
    expect(accepts({ roleId: "fe", status: "active" })).toBe(false);
  });
});
