// @vitest-environment node

import { describe, expect, it } from "vitest";

import { followUpSuggestionsSample } from "@/features/v2/sample-data/chat/follow-up-suggestions";

import { resolveV2ChatPart } from "../validate";
import { followUpSuggestionsSchema } from "./schema";

const [first = "", second = "", third = ""] = followUpSuggestionsSample.prompts;

describe("followUpSuggestionsSchema", () => {
  it.each([[[first]], [[first, second]], [[first, second, third]]])(
    "accepts one to three prompts",
    (prompts) => {
      expect(followUpSuggestionsSchema.safeParse({ prompts }).success).toBe(
        true,
      );
    },
  );

  it.each([
    ["no prompts", []],
    ["four prompts", [first, second, third, "Show the funnel"]],
    ["a blank prompt", [first, "   "]],
    ["prompts that differ only by case", [first, first.toUpperCase()]],
    ["prompts that differ only by closing punctuation", [first, `${first}?`]],
  ])("rejects %s", (_name, prompts) => {
    expect(followUpSuggestionsSchema.safeParse({ prompts }).success).toBe(
      false,
    );
  });

  it.each([
    [[]],
    [[first, second, third, "Show the funnel"]],
    [[first, first]],
  ])(
    "has the contract show the unsupported card without echoing the prompts",
    (prompts) => {
      const resolved = resolveV2ChatPart({
        kind: "follow-up-suggestions",
        data: { prompts },
      });

      expect(resolved.status).toBe("unsupported");
      expect(JSON.stringify(resolved)).not.toContain(first);
    },
  );
});
