import { describe, expect, it } from "vitest";

import { clarifyingQuestionSample } from "@/features/v2/sample-data/chat/clarifying-question";

import { clarifyingQuestionSchema } from "./schema";

const first = { label: "First", prompt: "Pick the first" };
const second = { label: "Second", prompt: "Pick the second" };

function parse(options: readonly object[]) {
  return clarifyingQuestionSchema.safeParse({ question: "Which?", options });
}

describe("clarifyingQuestionSchema", () => {
  it("accepts the sample", () => {
    expect(
      clarifyingQuestionSchema.safeParse(clarifyingQuestionSample).success,
    ).toBe(true);
  });

  it("parses a payload with only the foundation's fields", () => {
    const foundationShaped = {
      question: "Which numbers would you like to see?",
      options: [
        {
          label: "Pipeline",
          sub: "How many people are at each stage",
          prompt: "Show the pipeline for this role",
        },
        {
          label: "Approval rate trend",
          prompt: "Show the approval rate trend",
        },
      ],
    };

    expect(clarifyingQuestionSchema.safeParse(foundationShaped).success).toBe(
      true,
    );
  });

  it("needs between two and eight options", () => {
    expect(parse([first]).success).toBe(false);
    expect(
      parse(
        Array.from({ length: 9 }, (_, index) => ({
          label: `Option ${index}`,
          prompt: `Prompt ${index}`,
        })),
      ).success,
    ).toBe(false);
  });

  it("rejects duplicate labels and duplicate prompts", () => {
    expect(parse([first, { ...second, label: "first" }]).success).toBe(false);
    expect(
      parse([first, { ...second, prompt: "PICK THE FIRST" }]).success,
    ).toBe(false);
  });

  it("rejects an empty prompt, label or question", () => {
    expect(parse([first, { ...second, prompt: "  " }]).success).toBe(false);
    expect(parse([first, { ...second, label: "" }]).success).toBe(false);
    expect(
      clarifyingQuestionSchema.safeParse({
        question: " ",
        options: [first, second],
      }).success,
    ).toBe(false);
  });
});
