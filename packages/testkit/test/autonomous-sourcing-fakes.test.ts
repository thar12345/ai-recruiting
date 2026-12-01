import {
  buildAutonomousSourcingLearningRequest,
  buildAutonomousSourcingPersonaLearningRequest,
  buildAutonomousTargetCompanyRequest,
  resolveAutonomousSourcingLearningAnswer,
  resolveAutonomousSourcingPersonaLearningAnswer,
  resolveAutonomousTargetCompanyAnswer,
  type AutonomousSourcingLearningContext,
  type AutonomousSourcingPersonaLearningContext,
} from "@provena/application";
import { autonomousSourcingJudgeOutputSchema } from "@provena/contracts";
import { describe, expect, it } from "vitest";

import {
  FakeAutonomousSourcingLearningAgent,
  FakeAutonomousSourcingProfileJudge,
  FakeAutonomousTargetCompanyAgent,
  FakeCompanyGrowth,
  type AutonomousSourcingLearningAgentFakeScenario,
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
    approvedCompanies: [],
    client: { domain: null, name: "Acme Payments" },
    companyBrain: [],
    jobDescription: null,
    learnings: [],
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

const learningContext: AutonomousSourcingLearningContext = {
  decisions: [
    { decision: "rejected", judgeVerdict: "no", kind: "reject" },
    { decision: "rejected", judgeVerdict: "no", kind: "reject" },
    { decision: "rejected", judgeVerdict: "no", kind: "reject" },
    { decision: "approved", judgeVerdict: "strong", kind: "approval" },
    { decision: "approved", judgeVerdict: "maybe", kind: "approval" },
    { decision: "approved", judgeVerdict: "strong", kind: "approval" },
    { decision: "approved", judgeVerdict: "no", kind: "overrule" },
  ].map((entry, index) => ({
    ...entry,
    note: null,
    number: index + 1,
    quickPicks: [],
    targetCompany: null,
  })) as AutonomousSourcingLearningContext["decisions"],
  dismissedLines: [],
  limits: { examples: 10, humanLines: 0, lines: 15 },
  lines: [],
  roleBrain: {
    antiPatterns: [],
    locationRule: [],
    mustHaves: [],
    niceToHaves: [],
    seniority: [],
    targetBackgrounds: [],
  },
};
const learningBuilt = buildAutonomousSourcingLearningRequest(
  {
    jsonSchema: {},
    model: "gpt-6-sol",
    promptTemplate: "template",
    reasoningEffort: "medium",
  },
  learningContext,
);

async function learningResolved(
  scenario: AutonomousSourcingLearningAgentFakeScenario,
) {
  const outcome = await new FakeAutonomousSourcingLearningAgent(
    scenario,
  ).draftLearnings(learningBuilt.request);
  if (outcome.outcome !== "succeeded") throw new Error(outcome.errorCode);
  return resolveAutonomousSourcingLearningAnswer(
    outcome.output,
    learningBuilt.mapping,
  );
}

describe("FakeAutonomousSourcingLearningAgent", () => {
  it("answers with a line for each outcome that has three decisions and an example of every kind", async () => {
    const result = await learningResolved("success");
    expect(result.outcome).toBe("resolved");
    if (result.outcome === "resolved") {
      expect(result.answer.lines).toHaveLength(2);
      expect(result.answer.lines.map((line) => line.decisions)).toEqual([
        [1, 2, 3],
        [4, 5, 6],
      ]);
      expect(result.answer.examples).toEqual([1, 4, 7]);
      expect(result.counts.examplesFilled).toBe(0);
    }
  });

  it("cites only the refs the request carried, and writes no line without three", async () => {
    const outcome = await new FakeAutonomousSourcingLearningAgent(
      "success",
    ).draftLearnings({
      ...learningBuilt.request,
      input: {
        ...learningBuilt.request.input,
        decisions: learningBuilt.request.input.decisions.slice(0, 2),
      },
    });
    expect(outcome).toMatchObject({
      output: { lines: [] },
      outcome: "succeeded",
    });
  });

  it("returns an invalid answer the resolver refuses, once or on every call", async () => {
    expect(await learningResolved("invalid")).toEqual({ outcome: "invalid" });
    const agent = new FakeAutonomousSourcingLearningAgent("invalid_once");
    const first = await agent.draftLearnings(learningBuilt.request);
    const second = await agent.draftLearnings(learningBuilt.request);
    expect(
      first.outcome === "succeeded" &&
        resolveAutonomousSourcingLearningAnswer(
          first.output,
          learningBuilt.mapping,
        ),
    ).toEqual({ outcome: "invalid" });
    expect(
      second.outcome === "succeeded" &&
        resolveAutonomousSourcingLearningAnswer(
          second.output,
          learningBuilt.mapping,
        ),
    ).toMatchObject({ outcome: "resolved" });
  });

  it("returns answers whose lines the resolver drops and counts", async () => {
    expect(await learningResolved("weak")).toMatchObject({
      answer: { lines: [] },
      counts: { droppedUncited: 2 },
    });
    expect(await learningResolved("mixed")).toMatchObject({
      answer: { lines: [] },
      counts: { droppedMixedOutcome: 1 },
    });
    expect(await learningResolved("protected")).toMatchObject({
      counts: { droppedProtected: 1 },
    });
  });

  it("fails the way a refusal, a missing key and a rate limit do", async () => {
    expect(
      await new FakeAutonomousSourcingLearningAgent("refused").draftLearnings(
        learningBuilt.request,
      ),
    ).toMatchObject({ errorCode: "provider_refused", retryable: false });
    expect(
      await new FakeAutonomousSourcingLearningAgent(
        "unavailable",
      ).draftLearnings(learningBuilt.request),
    ).toMatchObject({ errorCode: "configuration_unavailable" });
    expect(
      await new FakeAutonomousSourcingLearningAgent(
        "rate_limited",
      ).draftLearnings(learningBuilt.request),
    ).toMatchObject({ errorCode: "provider_rate_limited", retryable: true });
    await expect(
      new FakeAutonomousSourcingLearningAgent("throws").draftLearnings(
        learningBuilt.request,
      ),
    ).rejects.toThrow("synthetic learning agent failure");
  });

  it("records every request and can change scenario between calls", async () => {
    const agent = new FakeAutonomousSourcingLearningAgent("success");
    await agent.draftLearnings(learningBuilt.request);
    agent.setScenario("unavailable");
    expect(await agent.draftLearnings(learningBuilt.request)).toMatchObject({
      outcome: "failed",
    });
    expect(agent.requests).toHaveLength(2);
  });
});

// Decisions d1 to d3 are rejections and d4 to d6 approvals, all found by persona 1; d7 is an
// approval of persona 2 and d8 a rejection no persona found.
const personaLearningContext: AutonomousSourcingPersonaLearningContext = {
  ...learningContext,
  decisions: [
    ...learningContext.decisions,
    {
      ...learningContext.decisions[0]!,
      number: 8,
    },
  ].map((entry, index) => ({
    ...entry,
    inferredMustHaves: index === 7 ? null : 1,
    persona: index === 7 ? null : index === 6 ? 2 : 1,
    personaLabel:
      index === 7 ? null : index === 6 ? "Staff engineers" : "Payments leads",
    source: index === 7 ? null : ("company" as const),
  })),
  personas: [
    { active: true, label: "Payments leads", number: 1 },
    { active: true, label: "Staff engineers", number: 2 },
  ],
};
const personaBuilt = buildAutonomousSourcingPersonaLearningRequest(
  {
    jsonSchema: {},
    model: "gpt-6-sol",
    promptTemplate: "template",
    reasoningEffort: "medium",
  },
  personaLearningContext,
);

async function personaResolved(
  scenario: AutonomousSourcingLearningAgentFakeScenario,
) {
  const outcome = await new FakeAutonomousSourcingLearningAgent(
    scenario,
  ).draftLearnings(personaBuilt.request);
  if (outcome.outcome !== "succeeded") throw new Error(outcome.errorCode);
  return resolveAutonomousSourcingPersonaLearningAnswer(
    outcome.output,
    personaBuilt.mapping,
  );
}

describe("FakeAutonomousSourcingLearningAgent, persona-aware input", () => {
  it("answers a persona-aware request with lines only, and no examples key", async () => {
    const outcome = await new FakeAutonomousSourcingLearningAgent(
      "success",
    ).draftLearnings(personaBuilt.request);
    expect(outcome).toMatchObject({ outcome: "succeeded" });
    if (outcome.outcome === "succeeded") {
      expect(Object.keys(outcome.output as object)).toEqual(["lines"]);
    }
    const result = await personaResolved("success");
    expect(result.outcome).toBe("resolved");
    if (result.outcome === "resolved") {
      expect(result.answer.lines.map((line) => line.persona)).toEqual([
        null,
        null,
      ]);
    }
  });

  it("answers persona_success with a line about each persona that found three decisions of one outcome", async () => {
    const result = await personaResolved("persona_success");
    expect(result.outcome).toBe("resolved");
    if (result.outcome === "resolved") {
      expect(
        result.answer.lines.map((line) => [line.persona, line.decisions]),
      ).toEqual([
        [1, [1, 2, 3]],
        [1, [4, 5, 6]],
        [null, [1, 2, 3]],
        [null, [4, 5, 6]],
      ]);
      expect(Object.values(result.counts).every((count) => count === 0)).toBe(
        true,
      );
    }
  });

  it("answers persona_success to the first request version as it answers success", async () => {
    const first = await new FakeAutonomousSourcingLearningAgent(
      "persona_success",
    ).draftLearnings(learningBuilt.request);
    const plain = await new FakeAutonomousSourcingLearningAgent(
      "success",
    ).draftLearnings(learningBuilt.request);
    expect(first).toEqual(plain);
  });

  it("keeps the weak, mixed and protected answers in the persona-aware shape for the resolver to drop", async () => {
    expect(await personaResolved("weak")).toMatchObject({
      answer: { lines: [] },
      counts: { droppedUncited: 2 },
    });
    expect(await personaResolved("mixed")).toMatchObject({
      answer: { lines: [] },
      counts: { droppedMixedOutcome: 1 },
    });
    expect(await personaResolved("protected")).toMatchObject({
      counts: { droppedProtected: 1 },
    });
  });
});

describe("FakeCompanyGrowth", () => {
  const context = {
    correlationId: "growth-fake",
    deadline: new Date("2026-11-26T12:00:00Z"),
  };

  it("names one company and reads a clean growth by default, and records every call", async () => {
    const growth = new FakeCompanyGrowth();
    expect(
      await growth.identify({ domain: "cursor.com", name: "Cursor" }, context),
    ).toEqual({ crustCompanyId: 1001, outcome: "matched" });
    expect(await growth.read(1001, context)).toEqual({
      creditsUsedMilli: 50,
      growthBasisPoints: 4_000,
      outcome: "found",
    });
    expect(growth.identifications).toEqual([
      { context, request: { domain: "cursor.com", name: "Cursor" } },
    ]);
    expect(growth.reads).toEqual([{ context, crustCompanyId: 1001 }]);
  });

  it("changes either answer between calls and keeps the other", async () => {
    const growth = new FakeCompanyGrowth();
    growth.setScenario({ identify: { outcome: "no_match" } });
    expect(
      await growth.identify({ domain: null, name: "Nobody" }, context),
    ).toEqual({ outcome: "no_match" });
    expect(await growth.read(1, context)).toMatchObject({ outcome: "found" });
    growth.setScenario({
      read: { creditsUsedMilli: null, outcome: "not_returned" },
    });
    expect(await growth.read(1, context)).toEqual({
      creditsUsedMilli: null,
      outcome: "not_returned",
    });
  });
});
