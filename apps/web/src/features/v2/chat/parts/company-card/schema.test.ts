// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  companyCardSample,
  companyCardSettingUpSample,
} from "@/features/v2/sample-data/chat/company-card";

import { companyCardSchema } from "./schema";

const ready = companyCardSample;
const item = {
  topic: "culture",
  text: "Small team, weekly demos",
  source: "Client deck",
  addedAt: null,
} as const;
const unsourced = { topic: item.topic, text: item.text, addedAt: null };

function accepts(data: unknown): boolean {
  return companyCardSchema.safeParse(data).success;
}

describe("companyCardSchema", () => {
  it("accepts both samples", () => {
    expect(accepts(ready)).toBe(true);
    expect(accepts(companyCardSettingUpSample)).toBe(true);
  });

  it("accepts a ready card with no facts and no domain", () => {
    expect(accepts({ ...ready, facts: [], domain: null })).toBe(true);
  });

  it("rejects a ready card with no items, or with four", () => {
    expect(accepts({ ...ready, brainItems: [] })).toBe(false);
    expect(
      accepts({
        ...ready,
        brainItems: [...ready.brainItems, item],
      }),
    ).toBe(false);
  });

  it("rejects an item without a source, with an empty one, or with an unknown topic", () => {
    expect(accepts({ ...ready, brainItems: [unsourced] })).toBe(false);
    expect(accepts({ ...ready, brainItems: [{ ...item, source: " " }] })).toBe(
      false,
    );
    expect(
      accepts({ ...ready, brainItems: [{ ...item, topic: "perks" }] }),
    ).toBe(false);
  });

  it("rejects a negative role count and a repeated fact field", () => {
    expect(accepts({ ...ready, roleCount: -1 })).toBe(false);
    expect(
      accepts({
        ...ready,
        facts: [
          { field: "stage", value: "Seed" },
          { field: "stage", value: "Series A" },
        ],
      }),
    ).toBe(false);
  });

  it("rejects an unknown state and a missing state", () => {
    expect(accepts({ ...ready, state: "archived" })).toBe(false);
    expect(accepts({ ...ready, state: undefined })).toBe(false);
  });
});
