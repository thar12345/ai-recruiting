// @vitest-environment node

import { describe, expect, it } from "vitest";

import { noticeSamples } from "@/features/v2/sample-data/chat/notice";

import { noticeSchema } from "./schema";

describe("noticeSchema", () => {
  it("accepts each tone's payload", () => {
    for (const payload of Object.values(noticeSamples)) {
      expect(noticeSchema.safeParse(payload).success).toBe(true);
    }
  });

  it("needs an action for the unavailable tone", () => {
    const { title, text } = noticeSamples.unavailable;

    expect(
      noticeSchema.safeParse({ tone: "unavailable", title, text }).success,
    ).toBe(false);
  });

  it("keeps the action off an error and the retry off every other tone", () => {
    expect(
      noticeSchema.safeParse({
        ...noticeSamples.error,
        action: { target: { screen: "settings" } },
      }).success,
    ).toBe(false);
    expect(
      noticeSchema.safeParse({
        ...noticeSamples.warning,
        retry: { prompt: "Try that again" },
      }).success,
    ).toBe(false);
  });

  it("allows an error without a retry, and a warning or info without an action", () => {
    expect(
      noticeSchema.safeParse({ tone: "error", title: "Failed", text: "Nope." })
        .success,
    ).toBe(true);
    expect(noticeSchema.safeParse(noticeSamples.warning).success).toBe(true);
    expect(noticeSchema.safeParse(noticeSamples.info).success).toBe(true);
  });

  it("rejects an unknown tone, an empty title and an empty retry prompt", () => {
    expect(
      noticeSchema.safeParse({ ...noticeSamples.info, tone: "success" })
        .success,
    ).toBe(false);
    expect(
      noticeSchema.safeParse({ ...noticeSamples.info, title: "  " }).success,
    ).toBe(false);
    expect(
      noticeSchema.safeParse({
        ...noticeSamples.error,
        retry: { prompt: "" },
      }).success,
    ).toBe(false);
  });
});
