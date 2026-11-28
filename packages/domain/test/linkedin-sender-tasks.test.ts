import { describe, expect, it } from "vitest";

import {
  isLinkedInSenderTaskKind,
  isSlackTaskKind,
  linkedInSenderTaskKinds,
  slackTaskKinds,
} from "../src/index.js";

describe("LinkedIn sender task kinds", () => {
  it("pins the one kind, frozen", () => {
    expect(linkedInSenderTaskKinds).toStrictEqual([
      "linkedin_sender_disconnected",
    ]);
    expect(Object.isFrozen(linkedInSenderTaskKinds)).toBe(true);
    expect(isLinkedInSenderTaskKind("linkedin_sender_disconnected")).toBe(true);
    expect(isLinkedInSenderTaskKind("linkedin_sender_restricted")).toBe(false);
    expect(isLinkedInSenderTaskKind("")).toBe(false);
  });

  it("keeps the LinkedIn and Slack task families disjoint", () => {
    for (const kind of linkedInSenderTaskKinds) {
      expect(isSlackTaskKind(kind)).toBe(false);
      expect(slackTaskKinds).not.toContain(kind);
    }
    for (const kind of slackTaskKinds)
      expect(isLinkedInSenderTaskKind(kind)).toBe(false);
  });
});
