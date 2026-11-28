// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  needsYouDigestAccountExecutiveSample,
  needsYouDigestClearRunningSample,
  needsYouDigestClearSample,
  needsYouDigestSample,
} from "@/features/v2/sample-data/chat/needs-you-digest";

import {
  isNeedsYouDigestUrgentKind,
  needsYouDigestItemKinds,
  needsYouDigestSchema,
} from "./schema";

const reviewItem = {
  kind: "review",
  title: "4 candidates to review",
  reason: "2 strong",
  urgent: false,
  target: { screen: "sourcing", company: "string", role: "fe", view: "queue" },
} as const;

function digest(item: Record<string, unknown>, roleId = "fe") {
  return { state: "items", roleId, items: [{ ...reviewItem, ...item }] };
}

describe("needsYouDigestSchema", () => {
  it("accepts every sample", () => {
    for (const sample of [
      needsYouDigestSample,
      needsYouDigestClearSample,
      needsYouDigestClearRunningSample,
      needsYouDigestAccountExecutiveSample,
    ]) {
      expect(needsYouDigestSchema.safeParse(sample).success).toBe(true);
    }
  });

  it("accepts every item kind with the urgency its kind fixes", () => {
    for (const kind of needsYouDigestItemKinds) {
      const urgent = isNeedsYouDigestUrgentKind(kind);

      expect(
        needsYouDigestSchema.safeParse(digest({ kind, urgent })).success,
        kind,
      ).toBe(true);
    }
    expect(needsYouDigestItemKinds.filter(isNeedsYouDigestUrgentKind)).toEqual([
      "reply",
      "paused",
      "client",
    ]);
  });

  it.each([
    ["no items", { state: "items", roleId: "fe", items: [] }],
    ["an unknown state", { state: "waiting", roleId: "fe" }],
    ["no state", { roleId: "fe", items: [reviewItem] }],
    ["an unknown kind", digest({ kind: "invoice" })],
    ["a missing reason", digest({ reason: undefined })],
    ["a blank title", digest({ title: "  " })],
    ["an urgent review", digest({ urgent: true })],
    ["a calm held reply", digest({ kind: "reply", urgent: false })],
    ["an unknown role", digest({}, "cto")],
    [
      "a target in another role",
      digest({ target: { screen: "triage", role: "ae" } }),
    ],
    [
      "a target in another company",
      digest({
        target: { screen: "triage", company: "northwind", role: "fe" },
      }),
    ],
    [
      "a company that does not own the role",
      digest({ target: { screen: "triage", company: "northwind" } }),
    ],
    [
      "a clear state with an unknown sourcing",
      { state: "clear", roleId: "pe", sourcing: "stopped" },
    ],
  ])("rejects %s", (_name, payload) => {
    expect(needsYouDigestSchema.safeParse(payload).success).toBe(false);
  });

  it("allows a target with no company or role, such as a screen link", () => {
    expect(
      needsYouDigestSchema.safeParse(digest({ target: { screen: "home" } }))
        .success,
    ).toBe(true);
  });
});
