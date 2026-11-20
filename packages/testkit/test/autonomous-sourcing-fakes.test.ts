import { autonomousSourcingJudgeOutputSchema } from "@provena/contracts";
import { describe, expect, it } from "vitest";

import {
  FakeAutonomousSourcingProfileJudge,
  type AutonomousSourcingProfileJudgeFakeScenario,
} from "../src/index.ts";

const request = {
  input: {
    examples: [],
    learnings: [],
    profiles: [
      {
        profile: {
          currentTitle: "Staff Engineer",
          profileText: "Led payments.",
        },
        ref: "p1",
      },
      { profile: { currentTitle: "Engineering Manager" }, ref: "p2" },
    ],
    roleBrain: {
      antiPatterns: [],
      locationRule: [],
      mustHaves: [
        { id: "m1", text: "Payments" },
        { id: "m2", text: "Leadership" },
      ],
      niceToHaves: [],
      seniority: [],
      targetBackgrounds: [],
    },
  },
  jsonSchema: {},
  model: "gpt-6-sol",
  promptTemplate: "template",
  reasoningEffort: "medium",
} as const;

async function output(scenario: AutonomousSourcingProfileJudgeFakeScenario) {
  const outcome = await new FakeAutonomousSourcingProfileJudge(scenario).judge(
    request,
  );
  if (outcome.outcome !== "succeeded") throw new Error(outcome.errorCode);
  return outcome.output;
}

describe("FakeAutonomousSourcingProfileJudge", () => {
  it("answers every profile and must-have it was sent with an excerpt of the profile", async () => {
    const answer = autonomousSourcingJudgeOutputSchema.parse(
      await output("success"),
    );
    expect(answer.profiles.map((profile) => profile.ref)).toEqual(["p1", "p2"]);
    expect(answer.profiles[0]!.mustHaves.map((entry) => entry.id)).toEqual([
      "m1",
      "m2",
    ]);
    expect(answer.profiles[0]!.mustHaves[0]!.evidence).toBe("Staff Engineer");
    expect(answer.profiles[1]!.mustHaves[0]!.evidence).toBe(
      "Engineering Manager",
    );
  });

  it("returns an answer the schema rejects, a partial one and an unevidenced one", async () => {
    expect(
      autonomousSourcingJudgeOutputSchema.safeParse(await output("invalid"))
        .success,
    ).toBe(false);
    expect(
      autonomousSourcingJudgeOutputSchema.parse(await output("partial"))
        .profiles,
    ).toHaveLength(1);
    const unevidenced = autonomousSourcingJudgeOutputSchema.parse(
      await output("unevidenced"),
    );
    expect(unevidenced.profiles[0]!.mustHaves[0]!.evidence).toBe(
      "An excerpt that is not in the profile at all",
    );
  });

  it("is invalid once and then valid, and records every request", async () => {
    const judge = new FakeAutonomousSourcingProfileJudge(
      "invalid_then_success",
    );
    const first = await judge.judge(request);
    const second = await judge.judge(request);
    expect(first).toMatchObject({ output: { profiles: [] } });
    expect(
      autonomousSourcingJudgeOutputSchema.safeParse(
        second.outcome === "succeeded" ? second.output : null,
      ).success,
    ).toBe(true);
    expect(judge.requests).toHaveLength(2);
  });

  it("fails the way a missing key, a rate limit and a thrown error do", async () => {
    expect(
      await new FakeAutonomousSourcingProfileJudge("unavailable").judge(
        request,
      ),
    ).toMatchObject({ errorCode: "configuration_unavailable" });
    expect(
      await new FakeAutonomousSourcingProfileJudge("rate_limited").judge(
        request,
      ),
    ).toMatchObject({ errorCode: "provider_rate_limited", retryable: true });
    await expect(
      new FakeAutonomousSourcingProfileJudge("throws").judge(request),
    ).rejects.toThrow("synthetic judge failure");
  });

  it("can change scenario between calls", async () => {
    const judge = new FakeAutonomousSourcingProfileJudge("success");
    judge.setScenario("unavailable");
    expect(await judge.judge(request)).toMatchObject({ outcome: "failed" });
  });
});
