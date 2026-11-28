// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  outreachSequenceAwaitingSample,
  outreachSequenceSample,
} from "@/features/v2/sample-data/chat/outreach-sequence";

import { resolveV2ChatPart } from "../validate";
import { outreachSequenceSchema } from "./schema";

function status(data: unknown) {
  return resolveV2ChatPart({ kind: "outreach-sequence", data }).status;
}

const firstStep = outreachSequenceSample.steps[0];
const laterStep = { subject: "Follow up", body: "Hi", delayDays: 3 };

describe("outreachSequenceSchema", () => {
  it("accepts an approved and an awaiting sequence", () => {
    expect(
      outreachSequenceSchema.safeParse(outreachSequenceSample).success,
    ).toBe(true);
    expect(
      outreachSequenceSchema.safeParse(outreachSequenceAwaitingSample).success,
    ).toBe(true);
  });

  it.each([
    ["an empty step list", { ...outreachSequenceSample, steps: [] }],
    [
      "more than five steps",
      {
        ...outreachSequenceSample,
        steps: [firstStep, ...Array.from({ length: 5 }, () => laterStep)],
      },
    ],
    ["an unknown status", { ...outreachSequenceSample, status: "sent" }],
    [
      "an awaiting sequence without a proposal id",
      { ...outreachSequenceAwaitingSample, proposalId: undefined },
    ],
    [
      "a first step that waits",
      {
        ...outreachSequenceSample,
        steps: [{ ...firstStep, delayDays: 2 }, laterStep],
      },
    ],
    [
      "a later step with no wait",
      {
        ...outreachSequenceSample,
        steps: [firstStep, { ...laterStep, delayDays: 0 }],
      },
    ],
    [
      "a wait over 30 days",
      {
        ...outreachSequenceSample,
        steps: [firstStep, { ...laterStep, delayDays: 31 }],
      },
    ],
    ["a version of zero", { ...outreachSequenceSample, version: 0 }],
    ["an unknown role", { ...outreachSequenceSample, roleId: "ceo" }],
    [
      "a blank subject",
      {
        ...outreachSequenceSample,
        steps: [{ ...firstStep, subject: "  " }],
      },
    ],
  ])("renders %s as unsupported", (_name, data) => {
    expect(status(data)).toBe("unsupported");
  });

  it("renders a payload that is not an object as unsupported", () => {
    expect(status(null)).toBe("unsupported");
    expect(status("steps")).toBe("unsupported");
  });
});
