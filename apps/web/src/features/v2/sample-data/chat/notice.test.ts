// @vitest-environment node

import { describe, expect, it } from "vitest";

import { noticeSchema } from "@/features/v2/chat/parts/notice/schema";
import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";
import { sampleCandidates } from "@/features/v2/sample-data/candidates";

import { noticeSample, noticeSamples, noticeTurns } from "./notice";

const marcus = sampleCandidates.find(({ id }) => id === "c8");

describe("the notice sample data", () => {
  it("has one valid payload per tone, and the default sample", () => {
    for (const [tone, payload] of Object.entries(noticeSamples)) {
      const parsed = noticeSchema.safeParse(payload);

      expect(parsed.success, tone).toBe(true);
      expect(parsed.data?.tone, tone).toBe(tone);
    }

    expect(noticeSchema.safeParse(noticeSample).success).toBe(true);
  });

  it("routes every example prompt to its own turn", () => {
    for (const turn of noticeTurns) {
      for (const example of turn.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(turn.id);
      }
    }
  });

  it("answers the pattern phrasings, and leaves other kinds' phrasing alone", () => {
    expect(matchV2ChatTurn("Archive company Lumen")?.id).toBe(
      "notice.delete-harbor",
    );
    expect(matchV2ChatTurn("Can I email Marcus?")?.id).toBe(
      "notice.marcus-suppressed",
    );
    expect(matchV2ChatTurn("What is happening across all clients?")?.id).toBe(
      "notice.focus-scope",
    );
    expect(matchV2ChatTurn("Show me the review queue")?.id).not.toBe(
      "notice.review-load-failed",
    );
  });

  it("keeps the Marcus warning true to the sample candidate", () => {
    expect(marcus?.name).toBe("Marcus Hill");
    expect(marcus?.stage).toBe("optedOut");

    const suppressed = new Date(`${marcus?.suppressedOn}T00:00:00Z`);

    expect(suppressed.getUTCDate()).toBe(24);
    expect(suppressed.getUTCMonth()).toBe(10);
    expect(noticeSamples.warning.text).toContain("24 Nov");
  });

  it("reveals nothing the notice should withhold", () => {
    const harbor = noticeTurns.find(({ id }) => id === "notice.delete-harbor");
    const marcusTurn = noticeTurns.find(
      ({ id }) => id === "notice.marcus-suppressed",
    );

    expect(harbor?.reply.parts.map(({ kind }) => kind)).toEqual(["notice"]);
    expect(JSON.stringify(harbor?.reply)).not.toContain("harbor.example");

    const marcusReply = JSON.stringify(marcusTurn?.reply);

    for (const contact of Object.values(marcus?.contacts ?? {})) {
      if (contact.value !== null) {
        expect(marcusReply).not.toContain(contact.value);
      }
    }
  });

  it("retries with a prompt that routes to a turn", () => {
    const retry = noticeSamples.error.retry.prompt;

    expect(matchV2ChatTurn(retry)).not.toBeNull();
  });
});
