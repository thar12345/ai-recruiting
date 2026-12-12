import { describe, expect, it, vi } from "vitest";

import {
  checkAutonomousSourcingPersonaPrompt,
  loadAutonomousSourcingSearches,
  runAutonomousSourcingPersonaStep,
  type AutonomousSourcingPendingPersona,
  type AutonomousSourcingPersonaAgentOutcome,
  type AutonomousSourcingPersonaAgentPort,
  type AutonomousSourcingPersonaInput,
  type AutonomousSourcingPersonaStepDependencies,
  type BeginAutonomousSourcingPersonaPortResult,
  type ClaimAutonomousSourcingPersonaStagePortResult,
  type CompleteAutonomousSourcingPersonaCommand,
  type CompleteAutonomousSourcingPersonaPortResult,
} from "../src/index.ts";

type Doors = AutonomousSourcingPersonaStepDependencies["doors"];

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const cycleId = id(1);
const claimToken = id(2);

const validOutput = {
  education: null,
  employment: null,
  experienceYears: { max: 12, min: 5 },
  locations: ["London"],
  minTenureMonths: null,
  rationale: "Senior engineers who run payment systems at scale.",
  titles: ["Staff Engineer", "Engineering Manager"],
};

const usage = {
  cachedInputTokens: 0,
  inputTokens: 1_000,
  outputTokens: 500,
  reasoningTokens: 0,
  webSearchCalls: 0,
};

const succeeded = (output: unknown): AutonomousSourcingPersonaAgentOutcome => ({
  inputTokenCount: 1_000,
  outcome: "succeeded",
  output,
  outputTokenCount: 500,
  usage,
});

const failed = (
  errorCode: Extract<
    AutonomousSourcingPersonaAgentOutcome,
    { outcome: "failed" }
  >["errorCode"],
): AutonomousSourcingPersonaAgentOutcome => ({
  errorCode,
  outcome: "failed",
  retryable: false,
});

const brainInput: AutonomousSourcingPersonaInput = {
  feedback: { learnings: [], previousPersona: null, rejectClusters: [] },
  roleBrain: {
    locationRule: [{ itemId: id(41), text: "Based in London" }],
    mustHave: [
      { itemId: id(42), text: "Has run an on-call rota" },
      { itemId: id(43), text: "Looking for young graduates" },
    ],
    seniority: [{ itemId: id(44), text: "Senior individual contributor" }],
    targetBackground: [{ itemId: id(45), text: "Payments infrastructure" }],
  },
  roleTitle: "Staff Engineer",
  targetCompany: { domain: "stripe.com", name: "Stripe" },
};

const pending = (
  count: number,
  attemptCount = 0,
): readonly AutonomousSourcingPendingPersona[] =>
  Array.from({ length: count }, (_, index) => ({
    attemptCount,
    cyclePersonaId: id(100 + index),
    targetCompanyId: id(200 + index),
  }));

type Setup = Readonly<{
  agent?: readonly (AutonomousSourcingPersonaAgentOutcome | Error)[];
  begin?: (
    index: number,
  ) => BeginAutonomousSourcingPersonaPortResult | Error | undefined;
  claim?: ClaimAutonomousSourcingPersonaStagePortResult;
  complete?: (
    index: number,
    command: CompleteAutonomousSourcingPersonaCommand,
  ) => CompleteAutonomousSourcingPersonaPortResult | Error | undefined;
  release?: "released" | "stale" | "invalid_state";
  budgetMilliseconds?: number;
  clockStepMilliseconds?: number;
}>;

function admitted(
  index: number,
  attempt = 1,
): Extract<BeginAutonomousSourcingPersonaPortResult, { outcome: "admitted" }> {
  return {
    aiRunId: id(500 + index),
    attemptNumber: attempt,
    input: brainInput,
    jsonSchema: { type: "object" },
    model: "gpt-5.6-luna",
    outcome: "admitted",
    promptTemplate: "Write one persona.",
    promptVersionId: id(6),
    reasoningEffort: "low",
    seniorityBand: null,
    target: {
      providerCompanyId: `exa-${index}`,
      sourceGroup: "mentioned",
      targetCompanyId: id(200 + index),
    },
  };
}

/**
 * A fake that follows the doors' own state machine closely enough for the step:
 * a company is pending until it succeeds or has used both attempts.
 */
function setup(count: number, options: Setup = {}) {
  let agentCalls = 0;
  let beginCalls = 0;
  let completeCalls = 0;
  const attempts = new Map<string, number>();
  const runs = new Map<string, string>();
  let clock = Date.parse("2026-11-19T12:00:00.000Z");
  const agent = vi.fn<AutonomousSourcingPersonaAgentPort["draftPersona"]>(
    async () => {
      const scripted = options.agent?.[agentCalls];
      agentCalls += 1;
      if (scripted instanceof Error) throw scripted;
      return scripted ?? succeeded(validOutput);
    },
  );
  const doors = {
    beginAutonomousSourcingPersona: vi.fn<
      Doors["beginAutonomousSourcingPersona"]
    >(async (command) => {
      const scripted = options.begin?.(beginCalls);
      const index = pending(count).findIndex(
        (row) => row.cyclePersonaId === command.cyclePersonaId,
      );
      beginCalls += 1;
      if (scripted instanceof Error) throw scripted;
      if (scripted !== undefined) return scripted;
      const attempt = (attempts.get(command.cyclePersonaId) ?? 0) + 1;
      attempts.set(command.cyclePersonaId, attempt);
      const result = admitted(beginCalls, attempt);
      runs.set(result.aiRunId, command.cyclePersonaId);
      return {
        ...result,
        target: { ...result.target, targetCompanyId: id(200 + index) },
      };
    }),
    claimAutonomousSourcingPersonaStage: vi.fn<
      Doors["claimAutonomousSourcingPersonaStage"]
    >(
      async (): Promise<ClaimAutonomousSourcingPersonaStagePortResult> =>
        options.claim ?? {
          claimToken,
          cycleId,
          leaseExpiresAt: "2026-11-19T12:11:00.000Z",
          outcome: "claimed",
          pending: pending(count),
        },
    ),
    completeAutonomousSourcingPersona: vi.fn<
      Doors["completeAutonomousSourcingPersona"]
    >(async (command) => {
      const scripted = options.complete?.(completeCalls, command);
      completeCalls += 1;
      if (scripted instanceof Error) throw scripted;
      if (scripted !== undefined) return scripted;
      const row = runs.get(command.aiRunId) ?? "";
      const used = attempts.get(row) ?? 0;
      const rowStatus =
        command.outcome === "succeeded"
          ? ("ready" as const)
          : command.outcome === "agent_unavailable" || used < 2
            ? ("pending" as const)
            : ("skipped" as const);
      return {
        outcome: "recorded" as const,
        personaVersionId: command.outcome === "succeeded" ? id(900) : null,
        rowStatus,
        versionNumber: command.outcome === "succeeded" ? 1 : null,
      };
    }),
    releaseAutonomousSourcingCycle: vi.fn<
      Doors["releaseAutonomousSourcingCycle"]
    >(async () => ({ outcome: options.release ?? ("released" as const) })),
  } satisfies Doors;
  const dependencies: AutonomousSourcingPersonaStepDependencies = {
    agent: { draftPersona: agent },
    ...(options.budgetMilliseconds === undefined
      ? {}
      : { budgetMilliseconds: options.budgetMilliseconds }),
    clock: { now: () => new Date("2026-11-19T12:00:00.000Z") },
    doors,
    now: () => {
      const value = new Date(clock);
      clock += options.clockStepMilliseconds ?? 0;
      return value;
    },
  };
  return { agent, dependencies, doors };
}

const run = (dependencies: AutonomousSourcingPersonaStepDependencies) =>
  runAutonomousSourcingPersonaStep(dependencies, { cycleId });

describe("runAutonomousSourcingPersonaStep", () => {
  it("makes one agent call per pending company, completes each and releases the claim", async () => {
    const { agent, dependencies, doors } = setup(2);
    const result = await run(dependencies);

    expect(agent).toHaveBeenCalledTimes(2);
    expect(doors.beginAutonomousSourcingPersona).toHaveBeenCalledTimes(2);
    expect(doors.completeAutonomousSourcingPersona).toHaveBeenCalledTimes(2);
    expect(doors.releaseAutonomousSourcingCycle).toHaveBeenCalledWith({
      claimToken,
      cycleId,
    });
    expect(result).toMatchObject({
      attempts: 2,
      drafted: 2,
      outcome: "personas_done",
      pending: 0,
      skipped: 0,
      stopReason: null,
    });
  });

  it("makes no call when the claim lists no pending company", async () => {
    const { agent, dependencies, doors } = setup(0);
    const result = await run(dependencies);
    expect(agent).not.toHaveBeenCalled();
    expect(doors.beginAutonomousSourcingPersona).not.toHaveBeenCalled();
    expect(doors.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ drafted: 0, outcome: "personas_done" });
  });

  it("completes a valid persona with the defaults filled in and the company taken from the target", async () => {
    const { dependencies, doors } = setup(1);
    await run(dependencies);
    const command = doors.completeAutonomousSourcingPersona.mock.calls[0]![0];
    expect(command.outcome).toBe("succeeded");
    expect(command.persona).toEqual({
      company: {
        providerCompanyId: "exa-1",
        targetCompanyId: id(200),
      },
      education: null,
      employment: "current",
      experienceYears: { max: 12, min: 5 },
      locations: ["London"],
      minTenureMonths: 12,
      rationale: "Senior engineers who run payment systems at scale.",
      schemaVersion: 1,
      sourceGroup: "mentioned",
      titles: ["Staff Engineer", "Engineering Manager"],
    });
    expect(command.errorCode).toBeNull();
    expect(command.inputTokenCount).toBe(1_000);
    expect(command.outputTokenCount).toBe(500);
  });

  it("prices a reported usage and leaves an unreported one unknown", async () => {
    const priced = setup(1);
    await run(priced.dependencies);
    expect(
      priced.doors.completeAutonomousSourcingPersona.mock.calls[0]![0].cost,
    ).toEqual({ costMicroUsd: expect.any(Number), status: "calculated" });

    const unreported = setup(1, {
      agent: [
        {
          inputTokenCount: 0,
          outcome: "succeeded",
          output: validOutput,
          outputTokenCount: 0,
          usage: null,
        },
      ],
    });
    await run(unreported.dependencies);
    expect(
      unreported.doors.completeAutonomousSourcingPersona.mock.calls[0]![0].cost,
    ).toEqual({ status: "unknown" });
  });

  it("retries invalid output once and then saves the persona", async () => {
    const { agent, dependencies, doors } = setup(1, {
      agent: [
        succeeded({ ...validOutput, titles: [] }),
        succeeded(validOutput),
      ],
    });
    const result = await run(dependencies);
    expect(agent).toHaveBeenCalledTimes(2);
    const outcomes = doors.completeAutonomousSourcingPersona.mock.calls.map(
      ([command]) => command.outcome,
    );
    expect(outcomes).toEqual(["output_invalid", "succeeded"]);
    expect(result).toMatchObject({ attempts: 2, drafted: 1, skipped: 0 });
  });

  it("skips a company whose output is invalid twice, after exactly two attempts", async () => {
    const { agent, dependencies, doors } = setup(2, {
      agent: [
        succeeded({ ...validOutput, age: 30 }),
        succeeded({ ...validOutput, age: 30 }),
        succeeded(validOutput),
      ],
    });
    const result = await run(dependencies);
    expect(agent).toHaveBeenCalledTimes(3);
    expect(
      doors.completeAutonomousSourcingPersona.mock.calls.map(
        ([command]) => command.outcome,
      ),
    ).toEqual(["output_invalid", "output_invalid", "succeeded"]);
    expect(result).toMatchObject({
      attempts: 3,
      drafted: 1,
      outcome: "personas_done",
      skipped: 1,
    });
  });

  it("completes protected output as protected_attribute and never passes a persona to the door", async () => {
    const { dependencies, doors } = setup(1, {
      agent: [
        succeeded({ ...validOutput, rationale: "Young graduates only." }),
        succeeded({ ...validOutput, titles: ["Female Engineer"] }),
      ],
    });
    const result = await run(dependencies);
    const commands = doors.completeAutonomousSourcingPersona.mock.calls.map(
      ([command]) => command,
    );
    expect(commands.map((command) => command.outcome)).toEqual([
      "protected_attribute",
      "protected_attribute",
    ]);
    expect(commands.every((command) => command.persona === null)).toBe(true);
    expect(result).toMatchObject({ drafted: 0, skipped: 1 });
  });

  it("treats a refusal or a rate limit as a provider failure with its code, and retries once", async () => {
    const { agent, dependencies, doors } = setup(1, {
      agent: [failed("provider_rate_limited"), failed("provider_refused")],
    });
    const result = await run(dependencies);
    expect(agent).toHaveBeenCalledTimes(2);
    const commands = doors.completeAutonomousSourcingPersona.mock.calls.map(
      ([command]) => command,
    );
    expect(
      commands.map((command) => [command.outcome, command.errorCode]),
    ).toEqual([
      ["provider_failed", "provider_rate_limited"],
      ["provider_failed", "provider_refused"],
    ]);
    expect(commands[0]!.cost).toEqual({ status: "unknown" });
    expect(result).toMatchObject({ skipped: 1, stopReason: null });
  });

  it("treats unparseable output as invalid output with no provider code", async () => {
    const { dependencies, doors } = setup(1, {
      agent: [failed("persona_output_invalid"), succeeded(validOutput)],
    });
    await run(dependencies);
    const first = doors.completeAutonomousSourcingPersona.mock.calls[0]![0];
    expect(first.outcome).toBe("output_invalid");
    expect(first.errorCode).toBeNull();
  });

  it("turns an adapter throw into a provider failure rather than losing the attempt", async () => {
    const { dependencies, doors } = setup(1, {
      agent: [new Error("boom"), succeeded(validOutput)],
    });
    const result = await run(dependencies);
    const first = doors.completeAutonomousSourcingPersona.mock.calls[0]![0];
    expect(first.outcome).toBe("provider_failed");
    expect(first.errorCode).toBe("provider_unknown_failure");
    expect(result).toMatchObject({ attempts: 2, drafted: 1 });
  });

  it.each([
    "configuration_unavailable",
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_permission_denied",
  ] as const)(
    "stops after one call and leaves the rest waiting when the agent fails with %s",
    async (code) => {
      const { agent, dependencies, doors } = setup(3, {
        agent: [failed(code)],
      });
      const result = await run(dependencies);
      expect(agent).toHaveBeenCalledTimes(1);
      expect(
        doors.completeAutonomousSourcingPersona.mock.calls[0]![0],
      ).toMatchObject({ errorCode: code, outcome: "agent_unavailable" });
      expect(doors.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({
        attempts: 1,
        drafted: 0,
        outcome: "personas_done",
        pending: 3,
        stopReason: "persona_agent_unavailable",
      });
    },
  );

  it("never sends a Role Brain item that mentions age or gender", async () => {
    const { agent, dependencies } = setup(1);
    await run(dependencies);
    const sent = agent.mock.calls[0]![0].input;
    expect(sent.roleBrain.mustHave).toEqual([
      { itemId: id(42), text: "Has run an on-call rota" },
    ]);
    expect(JSON.stringify(sent)).not.toMatch(/young/iu);
    expect(sent.roleBrain.seniority).toHaveLength(1);
    expect(sent.roleTitle).toBe("Staff Engineer");
    expect(agent.mock.calls[0]![0]).toMatchObject({
      jsonSchema: { type: "object" },
      model: "gpt-5.6-luna",
      promptTemplate: "Write one persona.",
      reasoningEffort: "low",
    });
  });

  describe("seniority band", () => {
    const midToSenior = {
      levelMax: "senior",
      levelMin: "mid",
      yearsMax: 10,
      yearsMin: 3,
    } as const;
    const withBand = (
      band: Extract<
        BeginAutonomousSourcingPersonaPortResult,
        { outcome: "admitted" }
      >["seniorityBand"],
    ) => ({ begin: () => ({ ...admitted(0), seniorityBand: band }) });

    it("saves the persona clamped to the band of the pinned Role Brain version", async () => {
      const { dependencies, doors } = setup(1, {
        ...withBand(midToSenior),
        agent: [
          succeeded({
            ...validOutput,
            experienceYears: { max: 15, min: 1 },
            titles: [
              "Staff Engineer",
              "Member of Technical Staff",
              "Senior Engineer",
              "VP Engineering",
            ],
          }),
        ],
      });
      const result = await run(dependencies);
      const command = doors.completeAutonomousSourcingPersona.mock.calls[0]![0];
      expect(command.outcome).toBe("succeeded");
      expect(command.persona).toMatchObject({
        experienceYears: { max: 10, min: 3 },
        titles: ["Member of Technical Staff", "Senior Engineer"],
      });
      expect(result).toMatchObject({ attempts: 1, drafted: 1, skipped: 0 });
    });

    it("keeps the manager titles of individual-contributor families and drops Head of under a mid to senior band", async () => {
      const { dependencies, doors } = setup(1, {
        ...withBand(midToSenior),
        agent: [
          succeeded({
            ...validOutput,
            titles: [
              "Product Marketing Manager",
              "Senior Product Marketing Manager",
              "Partnerships Manager",
              "Head of Engineering",
              "Engineering Manager",
            ],
          }),
        ],
      });
      await run(dependencies);
      const command = doors.completeAutonomousSourcingPersona.mock.calls[0]![0];
      expect(command.outcome).toBe("succeeded");
      expect(command.persona).toMatchObject({
        titles: [
          "Product Marketing Manager",
          "Senior Product Marketing Manager",
          "Partnerships Manager",
        ],
      });
    });

    it("keeps Head of Engineering under an executive-only band", async () => {
      const { dependencies, doors } = setup(1, {
        ...withBand({
          levelMax: "executive",
          levelMin: "executive",
          yearsMax: 40,
          yearsMin: 15,
        }),
        agent: [
          succeeded({
            ...validOutput,
            experienceYears: { max: 30, min: 15 },
            titles: ["Head of Engineering", "Engineering Manager"],
          }),
        ],
      });
      await run(dependencies);
      expect(
        doors.completeAutonomousSourcingPersona.mock.calls[0]![0].persona,
      ).toMatchObject({ titles: ["Head of Engineering"] });
    });

    it("gives a draft that lies outside the years of the band the band's years", async () => {
      const { dependencies, doors } = setup(1, {
        ...withBand(midToSenior),
        agent: [
          succeeded({
            ...validOutput,
            experienceYears: { max: null, min: 15 },
            titles: ["Senior Engineer"],
          }),
        ],
      });
      await run(dependencies);
      expect(
        doors.completeAutonomousSourcingPersona.mock.calls[0]![0].persona,
      ).toMatchObject({ experienceYears: { max: 10, min: 3 } });
    });

    it("reports output_invalid when no title is left, keeps what the call cost and retries once", async () => {
      const { agent, dependencies, doors } = setup(1, {
        ...withBand(midToSenior),
        agent: [
          succeeded({
            ...validOutput,
            titles: ["Staff Engineer", "Principal Engineer"],
          }),
          succeeded({ ...validOutput, titles: ["Director of Engineering"] }),
        ],
      });
      const result = await run(dependencies);
      expect(agent).toHaveBeenCalledTimes(2);
      const commands = doors.completeAutonomousSourcingPersona.mock.calls.map(
        ([command]) => command,
      );
      expect(commands.map((command) => command.outcome)).toEqual([
        "output_invalid",
        "output_invalid",
      ]);
      for (const command of commands) {
        expect(command.persona).toBeNull();
        expect(command.errorCode).toBeNull();
        expect(command.inputTokenCount).toBe(1_000);
        expect(command.outputTokenCount).toBe(500);
        expect(command.cost).toEqual({
          costMicroUsd: expect.any(Number),
          status: "calculated",
        });
      }
      expect(result).toMatchObject({ attempts: 2, drafted: 0 });
    });

    it("saves the second answer when the first has no title inside the band", async () => {
      const { dependencies, doors } = setup(1, {
        ...withBand(midToSenior),
        agent: [
          succeeded({ ...validOutput, titles: ["Staff Engineer"] }),
          succeeded({ ...validOutput, titles: ["Senior Engineer"] }),
        ],
      });
      const result = await run(dependencies);
      expect(
        doors.completeAutonomousSourcingPersona.mock.calls.map(
          ([command]) => command.outcome,
        ),
      ).toEqual(["output_invalid", "succeeded"]);
      expect(result).toMatchObject({ attempts: 2, drafted: 1 });
    });

    it("leaves today's behaviour when the version has no band", async () => {
      const { dependencies, doors } = setup(1, withBand(null));
      await run(dependencies);
      expect(
        doors.completeAutonomousSourcingPersona.mock.calls[0]![0].persona,
      ).toMatchObject({
        experienceYears: { max: 12, min: 5 },
        titles: ["Staff Engineer", "Engineering Manager"],
      });
    });

    it("still refuses protected output before it clamps", async () => {
      const { dependencies, doors } = setup(1, {
        ...withBand(midToSenior),
        agent: [
          succeeded({
            ...validOutput,
            rationale: "Young graduates who want to run payment systems.",
            titles: ["Senior Engineer"],
          }),
        ],
      });
      await run(dependencies);
      expect(
        doors.completeAutonomousSourcingPersona.mock.calls[0]![0].outcome,
      ).toBe("protected_attribute");
    });

    it("never sends the band to the agent", async () => {
      const { agent, dependencies } = setup(1, withBand(midToSenior));
      await run(dependencies);
      expect(JSON.stringify(agent.mock.calls[0]![0])).not.toMatch(
        /levelMin|levelMax|yearsMin|yearsMax|seniorityBand/u,
      );
    });
  });

  describe("feedback", () => {
    const previousPersona = {
      education: null,
      employment: "current",
      experienceYears: { max: 12, min: 5 },
      locations: ["London"],
      minTenureMonths: 12,
      titles: ["Staff Engineer"],
    } as const;
    const withFeedback = (
      feedback: AutonomousSourcingPersonaInput["feedback"],
    ) => ({
      begin: () => ({ ...admitted(0), input: { ...brainInput, feedback } }),
    });

    it("sends the previous persona, each cluster with the persona fields it points at, and the learnings", async () => {
      const { agent, dependencies } = setup(
        1,
        withFeedback({
          learnings: ["Prefer people who ran an on-call rota."],
          previousPersona,
          rejectClusters: [
            { ofRejects: 4, rejects: 3, reason: "job_hopper" },
            { ofRejects: 4, rejects: 2, reason: "wrong_level" },
          ],
        }),
      );
      await run(dependencies);
      expect(agent.mock.calls[0]![0].input.feedback).toEqual({
        learnings: ["Prefer people who ran an on-call rota."],
        previousPersona,
        rejectClusters: [
          {
            direction: "higher",
            fields: ["minTenureMonths"],
            ofRejects: 4,
            reason: "job_hopper",
            rejects: 3,
          },
          {
            direction: null,
            fields: ["experienceYears", "titles"],
            ofRejects: 4,
            reason: "wrong_level",
            rejects: 2,
          },
        ],
      });
    });

    it("sends empty feedback when the door found none", async () => {
      const { agent, dependencies } = setup(1);
      await run(dependencies);
      expect(agent.mock.calls[0]![0].input.feedback).toEqual({
        learnings: [],
        previousPersona: null,
        rejectClusters: [],
      });
    });

    it("never sends a learnings line that names a protected category, and masks personal data in the rest", async () => {
      const { agent, dependencies } = setup(
        1,
        withFeedback({
          learnings: [
            "Prefer young graduates.",
            "Avoid candidates who are pregnant.",
            "Ask maria.silva@example.com for referrals.",
            "   ",
            "Prefer people who ran an on-call rota.",
          ],
          previousPersona: null,
          rejectClusters: [],
        }),
      );
      await run(dependencies);
      const sent = agent.mock.calls[0]![0].input.feedback.learnings;
      expect(sent).toHaveLength(2);
      expect(sent[1]).toBe("Prefer people who ran an on-call rota.");
      expect(sent[0]).not.toContain("maria.silva@example.com");
      expect(JSON.stringify(sent)).not.toMatch(/young|pregnant/iu);
    });

    it("sends no previous persona whose text mentions age or gender", async () => {
      const { agent, dependencies } = setup(
        1,
        withFeedback({
          learnings: [],
          previousPersona: { ...previousPersona, titles: ["Young Engineer"] },
          rejectClusters: [],
        }),
      );
      await run(dependencies);
      expect(agent.mock.calls[0]![0].input.feedback.previousPersona).toBeNull();
    });

    it("still refuses a persona that mentions age or gender while feedback is present", async () => {
      const { dependencies, doors } = setup(1, {
        ...withFeedback({
          learnings: ["Prefer people who ran an on-call rota."],
          previousPersona,
          rejectClusters: [{ ofRejects: 3, rejects: 3, reason: "location" }],
        }),
        agent: [
          succeeded({ ...validOutput, titles: ["Young Staff Engineer"] }),
          succeeded({ ...validOutput, titles: ["Young Staff Engineer"] }),
        ],
      });
      await run(dependencies);
      const completions =
        doors.completeAutonomousSourcingPersona.mock.calls.map(
          ([command]) => command,
        );
      expect(completions).toHaveLength(2);
      expect(completions.map((command) => command.outcome)).toEqual([
        "protected_attribute",
        "protected_attribute",
      ]);
      expect(completions.every((command) => command.persona === null)).toBe(
        true,
      );
    });
  });

  it.each([
    ["not_enabled", "not_enabled"],
    ["role_inactive", "role_inactive"],
    ["prompt_unavailable", "persona_prompt_unavailable"],
    ["cycle_cap_reached", "cycle_cap_reached"],
    ["monthly_cap_reached", "monthly_cap_reached"],
  ] as const)(
    "stops dispatching on %s without calling the agent",
    async (outcome, stopReason) => {
      const { agent, dependencies, doors } = setup(3, {
        begin: (index) => (index === 1 ? { outcome } : undefined),
      });
      const result = await run(dependencies);
      expect(agent).toHaveBeenCalledTimes(1);
      expect(doors.beginAutonomousSourcingPersona).toHaveBeenCalledTimes(2);
      expect(doors.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({
        attempts: 1,
        drafted: 1,
        outcome: "personas_done",
        pending: 2,
        stopReason,
      });
    },
  );

  it("moves on from a company the door says is already settled", async () => {
    const { agent, dependencies } = setup(2, {
      begin: (index) =>
        index === 0 ? { outcome: "already_settled" } : undefined,
    });
    const result = await run(dependencies);
    expect(agent).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ drafted: 1, pending: 0 });
  });

  it.each(["stale", "not_found", "invalid_request"] as const)(
    "ends the step as stale and releases nothing when begin says %s",
    async (outcome) => {
      const { agent, dependencies, doors } = setup(2, {
        begin: () => ({ outcome }),
      });
      const result = await run(dependencies);
      expect(result.outcome).toBe("stale");
      expect(agent).not.toHaveBeenCalled();
      expect(doors.releaseAutonomousSourcingCycle).not.toHaveBeenCalled();
    },
  );

  it("starts attempts from the attempts a company already made", async () => {
    const { agent, dependencies } = setup(1, {
      agent: [failed("provider_unavailable"), failed("provider_unavailable")],
      claim: {
        claimToken,
        cycleId,
        leaseExpiresAt: "2026-11-19T12:11:00.000Z",
        outcome: "claimed",
        pending: pending(1, 1),
      },
    });
    await run(dependencies);
    expect(agent).toHaveBeenCalledTimes(1);
  });

  it("yields before the budget runs out and releases the claim", async () => {
    const { agent, dependencies, doors } = setup(5, {
      budgetMilliseconds: 100_000,
      clockStepMilliseconds: 20_000,
    });
    const result = await run(dependencies);
    expect(agent.mock.calls.length).toBeGreaterThan(0);
    expect(agent.mock.calls.length).toBeLessThan(5);
    expect(doors.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(1);
    expect(result.outcome).toBe("personas_yielded");
    expect(result.pending).toBe(5 - result.drafted);
    expect(result.stopReason).toBeNull();
  });

  it("propagates a complete throw and a refused completion, leaving the attempt for the next claim", async () => {
    const thrown = setup(2, { complete: () => new Error("database down") });
    await expect(run(thrown.dependencies)).rejects.toThrow("database down");
    expect(thrown.doors.releaseAutonomousSourcingCycle).not.toHaveBeenCalled();
    expect(thrown.agent).toHaveBeenCalledTimes(1);

    for (const outcome of ["invalid_request", "not_found"] as const) {
      const refused = setup(2, { complete: () => ({ outcome }) });
      await expect(run(refused.dependencies)).rejects.toThrow(
        "autonomous_sourcing_persona_complete_refused",
      );
      expect(refused.agent).toHaveBeenCalledTimes(1);
    }
  });

  it("ends the step as stale when completion says the attempt was taken over", async () => {
    const { dependencies, doors } = setup(2, {
      complete: () => ({ outcome: "stale" }),
    });
    const result = await run(dependencies);
    expect(result.outcome).toBe("stale");
    expect(doors.releaseAutonomousSourcingCycle).not.toHaveBeenCalled();
  });

  it("reports a busy lease with its end, and a stale or missing cycle without calling anything", async () => {
    const busy = setup(1, {
      claim: { outcome: "busy", retryAt: "2026-11-19T12:11:00.000Z" },
    });
    expect(await run(busy.dependencies)).toMatchObject({
      outcome: "busy",
      retryAt: "2026-11-19T12:11:00.000Z",
    });
    for (const outcome of ["stale", "not_found"] as const) {
      const other = setup(1, { claim: { outcome } });
      expect(await run(other.dependencies)).toMatchObject({
        outcome,
        retryAt: null,
      });
      expect(other.agent).not.toHaveBeenCalled();
      expect(other.doors.releaseAutonomousSourcingCycle).not.toHaveBeenCalled();
    }
  });

  it("ends the step as stale when the claim cannot be released", async () => {
    const { dependencies } = setup(1, { release: "stale" });
    expect((await run(dependencies)).outcome).toBe("stale");
  });

  it("carries no persona text or token in what it returns", async () => {
    const { dependencies } = setup(2);
    const serialized = JSON.stringify(await run(dependencies));
    expect(serialized).not.toContain("Staff Engineer");
    expect(serialized).not.toContain(claimToken);
  });
});

describe("the gate and the web read", () => {
  it("returns the gate outcome and no prompt id", async () => {
    for (const outcome of ["unavailable", "stale", "not_found"] as const) {
      expect(
        await checkAutonomousSourcingPersonaPrompt(
          {
            checkAutonomousSourcingPersonaPrompt: vi.fn(async () => ({
              outcome,
            })),
          },
          { cycleId },
        ),
      ).toBe(outcome);
    }
    expect(
      await checkAutonomousSourcingPersonaPrompt(
        {
          checkAutonomousSourcingPersonaPrompt: vi.fn(async () => ({
            outcome: "available" as const,
            promptVersionId: id(6),
          })),
        },
        { cycleId },
      ),
    ).toBe("available");
  });

  it("passes the actor and the Role to the read", async () => {
    const read = vi.fn(async () => ({ outcome: "actor_forbidden" as const }));
    const actor = { actorAuthUserId: id(8), actorMemberId: id(7) };
    expect(
      await loadAutonomousSourcingSearches(
        { loadAutonomousSourcingSearches: read },
        actor,
        id(9),
      ),
    ).toEqual({ outcome: "actor_forbidden" });
    expect(read).toHaveBeenCalledWith(actor, id(9));
  });
});
