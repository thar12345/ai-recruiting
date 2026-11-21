import {
  buildAutonomousTargetCompanyRequest,
  resolveAutonomousTargetCompanyAnswer,
} from "@provena/application";
import { autonomousSourcingJudgeOutputSchema } from "@provena/contracts";
import { describe, expect, it } from "vitest";

import {
  FakeAutonomousSourcingProfileJudge,
  FakeAutonomousTargetCompanyAgent,
  type AutonomousSourcingProfileJudgeFakeScenario,
  type AutonomousTargetCompanyAgentFakeScenario,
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

const targetCompanyBuilt = buildAutonomousTargetCompanyRequest(
  {
    jsonSchema: {},
    model: "gpt-6-sol",
    promptTemplate: "template",
    reasoningEffort: "medium",
  },
  {
    client: { domain: null, name: "Acme Payments" },
    companyBrain: [],
    jobDescription: null,
    roleBrain: {
      antiPatterns: [{ stableKey: "key-hopper", text: "Hops jobs every year" }],
      locationRule: [],
      mustHaves: [],
      niceToHaves: [],
      seniority: [],
      targetBackgrounds: [],
      targetCompanies: [],
    },
    roleTitle: "Staff Engineer",
  },
);

async function resolved(scenario: AutonomousTargetCompanyAgentFakeScenario) {
  const outcome = await new FakeAutonomousTargetCompanyAgent(
    scenario,
  ).recommend(targetCompanyBuilt.request);
  if (outcome.outcome !== "succeeded") throw new Error(outcome.errorCode);
  return resolveAutonomousTargetCompanyAnswer(
    outcome.output,
    targetCompanyBuilt.mapping,
  );
}

describe("FakeAutonomousTargetCompanyAgent", () => {
  it("answers with companies that resolve, excluding only an anti-pattern it was sent", async () => {
    const result = await resolved("success");
    expect(result.outcome).toBe("resolved");
    if (result.outcome === "resolved") {
      expect(result.answer.recommended).toHaveLength(2);
      expect(result.answer.antiPatternExclusions).toEqual([
        {
          antiPatternStableKey: "key-hopper",
          domain: "jobhopper.test",
          name: "Jobhopper Staffing",
        },
      ]);
    }
    const bare = await new FakeAutonomousTargetCompanyAgent(
      "success",
    ).recommend({
      ...targetCompanyBuilt.request,
      input: {
        ...targetCompanyBuilt.request.input,
        roleBrain: {
          ...targetCompanyBuilt.request.input.roleBrain,
          antiPatterns: [],
        },
      },
    });
    expect(bare).toMatchObject({
      output: { antiPatternExclusions: [] },
      outcome: "succeeded",
    });
  });

  it("returns an invalid and a protected answer the resolver refuses, and an unknown anti-pattern it drops", async () => {
    expect(await resolved("invalid")).toMatchObject({
      outcome: "invalid",
      reason: "output_invalid",
    });
    expect(await resolved("protected")).toMatchObject({
      outcome: "invalid",
      reason: "protected_attribute",
    });
    expect(await resolved("unknown_anti_pattern")).toMatchObject({
      answer: {
        antiPatternExclusions: [],
        droppedAntiPatterns: [{ name: "Jobhopper Staffing" }],
      },
      outcome: "resolved",
    });
  });

  it("fails the way a refusal, a missing search, a missing key and a rate limit do", async () => {
    const outcome = (scenario: AutonomousTargetCompanyAgentFakeScenario) =>
      new FakeAutonomousTargetCompanyAgent(scenario).recommend(
        targetCompanyBuilt.request,
      );
    expect(await outcome("refused")).toMatchObject({
      errorCode: "provider_refused",
      usage: { webSearchCalls: 3 },
    });
    expect(await outcome("search_missing")).toMatchObject({
      errorCode: "target_company_search_missing",
    });
    expect(await outcome("unavailable")).toEqual({
      errorCode: "configuration_unavailable",
      outcome: "failed",
      retryable: false,
    });
    expect(await outcome("rate_limited")).toMatchObject({
      errorCode: "provider_rate_limited",
      retryable: true,
    });
    await expect(outcome("throws")).rejects.toThrow(
      "synthetic target company agent failure",
    );
  });

  it("records every request and can change scenario between calls", async () => {
    const agent = new FakeAutonomousTargetCompanyAgent("success");
    await agent.recommend(targetCompanyBuilt.request);
    agent.setScenario("unavailable");
    expect(await agent.recommend(targetCompanyBuilt.request)).toMatchObject({
      outcome: "failed",
    });
    expect(agent.requests).toHaveLength(2);
  });
});
