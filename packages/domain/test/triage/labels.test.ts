import { describe, expect, it } from "vitest";

import {
  isReplyClassificationState,
  isReplyLabel,
  normalizeReplyClassificationRationale,
  replyClassificationRationaleMaxLength,
  replyClassificationStates,
  replyClassificationTriggerKinds,
  replyLabelSources,
  replyLabels,
  replyMessageDirections,
  replyMessageSenderKinds,
} from "../../src/index.js";

describe("triage labels", () => {
  it("pins the closed sets and freezes them", () => {
    expect(replyLabels).toStrictEqual([
      "interested",
      "not_interested",
      "other",
    ]);
    expect(replyLabelSources).toStrictEqual(["ai", "member"]);
    expect(replyClassificationStates).toStrictEqual([
      "not_requested",
      "requested",
      "labelled",
      "failed",
      "not_enabled",
      "awaiting_content",
    ]);
    expect(replyClassificationTriggerKinds).toStrictEqual([
      "intake",
      "content_arrived",
      "retry",
    ]);
    expect(replyMessageDirections).toStrictEqual(["inbound", "outbound"]);
    expect(replyMessageSenderKinds).toStrictEqual([
      "candidate",
      "mailbox",
      "member",
    ]);
    for (const set of [
      replyLabels,
      replyLabelSources,
      replyClassificationStates,
      replyClassificationTriggerKinds,
      replyMessageDirections,
      replyMessageSenderKinds,
    ]) {
      expect(Object.isFrozen(set)).toBe(true);
    }
  });

  it.each([
    ["interested", true],
    ["other", true],
    ["unmatched", false],
    ["Interested", false],
    [null, false],
    [1, false],
  ])("recognises %j as a label: %s", (value, expected) => {
    expect(isReplyLabel(value)).toBe(expected);
  });

  it("recognises classification states and nothing else", () => {
    for (const state of replyClassificationStates) {
      expect(isReplyClassificationState(state)).toBe(true);
    }
    expect(isReplyClassificationState("labeled")).toBe(false);
    expect(isReplyClassificationState(undefined)).toBe(false);
  });

  it("collapses a rationale to one line without truncating it", () => {
    expect(
      normalizeReplyClassificationRationale(
        "  Asks for a call\n\tnext  week. ",
      ),
    ).toBe("Asks for a call next week.");

    const long = "word ".repeat(100);
    expect(normalizeReplyClassificationRationale(long).length).toBeGreaterThan(
      replyClassificationRationaleMaxLength,
    );
  });
});
