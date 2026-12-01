import { describe, expect, it } from "vitest";

import { sampleHeldReplies } from "@/features/v2/sample-data/triage";

import { sampleHeldReplyCountPlaceholder } from "./held-reply-count-placeholder";

describe("the shell's held-reply count placeholder", () => {
  it("matches the sample held replies the Triage preview shows", () => {
    expect(sampleHeldReplyCountPlaceholder).toBe(sampleHeldReplies.length);
  });
});
