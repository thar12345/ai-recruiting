// @vitest-environment node

import { describe, expect, it } from "vitest";

import { followUpSuggestionsSchema } from "@/features/v2/chat/parts/follow-up-suggestions/schema";
import { v2ChatAssistantMessageSchema } from "@/features/v2/chat/parts/message";
import { normaliseV2ChatPrompt } from "@/features/v2/chat/parts/script";
import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";

import {
  followUpSuggestionsProposals,
  followUpSuggestionsSample,
  followUpSuggestionsTurns,
} from "./follow-up-suggestions";
import { v2ChatScriptedTurns } from "./index";

const whatNext = followUpSuggestionsTurns.find(
  ({ id }) => id === "follow-up-suggestions.what-next",
);

describe("the follow-up suggestions sample data", () => {
  it("parses the sample and every reply", () => {
    expect(
      followUpSuggestionsSchema.safeParse(followUpSuggestionsSample).success,
    ).toBe(true);
    for (const { reply } of followUpSuggestionsTurns) {
      expect(v2ChatAssistantMessageSchema.safeParse(reply).success).toBe(true);
    }
  });

  it("keeps the turn the foundation shipped and adds the what-next turn", () => {
    expect(followUpSuggestionsTurns.map(({ id }) => id)).toEqual([
      "follow-up-suggestions.more",
      "follow-up-suggestions.what-next",
    ]);
    expect(followUpSuggestionsTurns[0]?.examples).toContain(
      "What else can I ask?",
    );
  });

  it("offers the sample prompts as the what-next follow-ups", () => {
    expect(whatNext?.reply.followUps).toEqual(
      followUpSuggestionsSample.prompts,
    );
    expect(whatNext?.focus).toEqual({ company: "string", role: "fe" });
  });

  it("routes every example to its own turn through the real matcher", () => {
    for (const { id, examples } of followUpSuggestionsTurns) {
      for (const example of examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(id);
      }
    }
    expect(matchV2ChatTurn("What should I look at next")?.id).toBe(
      "follow-up-suggestions.what-next",
    );
  });

  it("does not claim a prompt another kind owns", () => {
    for (const prompt of [
      "What can I ask?",
      "What can you do?",
      "How is this role doing?",
      "Who's waiting for review?",
    ]) {
      expect(matchV2ChatTurn(prompt)?.id ?? "", prompt).not.toMatch(
        /^follow-up-suggestions\./u,
      );
    }
  });

  it("makes every follow-up a read prompt, never a write", () => {
    const writes = /\b(approve|reject|pause|resume|create|send|delete|set)\b/iu;

    for (const prompt of followUpSuggestionsSample.prompts) {
      expect(prompt, prompt).not.toMatch(writes);
    }
  });

  it("routes the review-batch follow-up here and names the other two as cross-kind", () => {
    const [approvals, pipeline, review] = followUpSuggestionsSample.prompts;
    const owner = v2ChatScriptedTurns.find(({ examples }) =>
      examples.some(
        (example) =>
          normaliseV2ChatPrompt(example) ===
          normaliseV2ChatPrompt(review ?? ""),
      ),
    );

    expect(owner?.id).toBe("review-batch.waiting");
    expect(approvals).toBe("Show approval and reply rate by week");
    expect(pipeline).toBe("Show the pipeline");
  });

  it("opens no proposal", () => {
    expect(followUpSuggestionsProposals).toEqual([]);
  });
});
