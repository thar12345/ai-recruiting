import {
  autonomousSourcingLearningAgentJsonSchema,
  autonomousSourcingPersonaLearningAgentJsonSchema,
} from "@provena/contracts";
import { describe, expect, it, vi } from "vitest";

import {
  buildAutonomousSourcingLearningRequest,
  deadLetterAutonomousSourcingLearningRun,
  enqueueDueAutonomousSourcingLearningRuns,
  resolveAutonomousSourcingLearningAnswer,
  runAutonomousSourcingLearningAttemptStep,
  type AutonomousSourcingLearningAgentOutcome,
  type AutonomousSourcingLearningAgentPort,
  type AutonomousSourcingLearningContext,
  type AutonomousSourcingLearningAgentRequest,
  type AutonomousSourcingLearningMapping,
  type AutonomousSourcingLearningPrompt,
  type AutonomousSourcingPersonaLearningContext,
  type AutonomousSourcingLearningRunWorkerPort,
  type BeginAutonomousSourcingLearningAttemptPortResult,
  type ClaimAutonomousSourcingLearningRunPortResult,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const runId = id(1);
const claimToken = id(2);
const aiRunId = id(3);
const correlationId = id(4);

// Text that must never reach a step result, a log or an event.
const canaryLine = "Canary line about founders who left a scale-up early.";
const canaryNote = "Canary note about the wrong stage.";

const prompt: AutonomousSourcingLearningPrompt = Object.freeze({
  jsonSchema: autonomousSourcingLearningAgentJsonSchema,
  model: "gpt-6-sol",
  promptTemplate: "Stored template.",
  reasoningEffort: "medium",
});

type ContextDecision = AutonomousSourcingLearningContext["decisions"][number];

function decision(
  number: number,
  overrides: Partial<ContextDecision> = {},
): ContextDecision {
  return {
    decision: "rejected",
    judgeVerdict: "no",
    kind: "reject",
    note: null,
    number,
    quickPicks: ["wrong_level"],
    targetCompany: { group: "mentioned", name: "Quartz Payments" },
    ...overrides,
  };
}

function context(
  overrides: Partial<AutonomousSourcingLearningContext> = {},
): AutonomousSourcingLearningContext {
  return {
    decisions: [
      decision(1),
      decision(2),
      decision(3),
      decision(4, {
        decision: "approved",
        judgeVerdict: "strong",
        kind: "approval",
      }),
      decision(5, {
        decision: "approved",
        judgeVerdict: "maybe",
        kind: "approval",
      }),
      decision(6, {
        decision: "approved",
        judgeVerdict: "no",
        kind: "overrule",
      }),
      decision(7, {
        decision: "approved",
        judgeVerdict: "no",
        kind: "overrule",
      }),
    ],
    dismissedLines: ["Avoid anyone who has worked in finance."],
    limits: { examples: 10, humanLines: 1, lines: 15 },
    lines: [
      { number: 1, origin: "human", text: "Prefer people who ran a team." },
      { number: 2, origin: "agent", text: "Agency backgrounds are rejected." },
      { number: 3, origin: "agent", text: "Early founders are approved." },
    ],
    roleBrain: {
      antiPatterns: ["Agency-only experience"],
      locationRule: [],
      mustHaves: ["Payments experience"],
      niceToHaves: [],
      seniority: ["Staff level"],
      targetBackgrounds: [],
    },
    ...overrides,
  };
}

function mappingOf(
  overrides: Partial<AutonomousSourcingLearningContext> = {},
): AutonomousSourcingLearningMapping {
  return buildAutonomousSourcingLearningRequest(prompt, context(overrides))
    .mapping;
}

describe("buildAutonomousSourcingLearningRequest", () => {
  it("gives the agent refs, outcomes and picks, and nothing that names a person", () => {
    const { request } = buildAutonomousSourcingLearningRequest(
      prompt,
      context(),
    );
    expect(request.model).toBe("gpt-6-sol");
    expect(request.promptTemplate).toBe("Stored template.");
    expect(request.jsonSchema).toBe(autonomousSourcingLearningAgentJsonSchema);
    expect(request.reasoningEffort).toBe("medium");
    expect(request.inputVersion).toBe(1);
    expect(Object.keys(request.input).sort()).toEqual([
      "currentLines",
      "decisions",
      "dismissedLines",
      "limits",
      "roleBrain",
    ]);
    expect(request.input.decisions[0]).toEqual({
      judgeVerdict: "no",
      kind: "reject",
      note: null,
      outcome: "rejected",
      quickPicks: ["wrong_level"],
      ref: "d1",
      targetCompany: { group: "mentioned", name: "Quartz Payments" },
    });
    expect(request.input.currentLines.map((line) => line.ref)).toEqual([
      "l1",
      "l2",
      "l3",
    ]);
    for (const row of request.input.decisions) {
      expect(Object.keys(row).sort()).toEqual([
        "judgeVerdict",
        "kind",
        "note",
        "outcome",
        "quickPicks",
        "ref",
        "targetCompany",
      ]);
    }
  });

  it("tells the agent how many lines it may write: the limit less the Member's lines", () => {
    expect(
      buildAutonomousSourcingLearningRequest(prompt, context()).request.input
        .limits,
    ).toEqual({ maxExamples: 10, maxLines: 14 });
    expect(
      buildAutonomousSourcingLearningRequest(
        prompt,
        context({ limits: { examples: 4, humanLines: 15, lines: 15 } }),
      ).request.input.limits,
    ).toEqual({ maxExamples: 4, maxLines: 0 });
    expect(
      buildAutonomousSourcingLearningRequest(
        prompt,
        context({ limits: { examples: 50, humanLines: 0, lines: 50 } }),
      ).request.input.limits,
    ).toEqual({ maxExamples: 10, maxLines: 15 });
  });

  it("masks a note over its whole text, and only then cuts it to 500 characters on a word", () => {
    const lead = "word ".repeat(95);
    const note = `${lead}write to jane.doe@example.test now and more words after ${"x".repeat(80)}`;
    const { request } = buildAutonomousSourcingLearningRequest(
      prompt,
      context({ decisions: [decision(1, { note })] }),
    );
    const sent = request.input.decisions[0]!.note!;
    expect(sent).not.toContain("jane.doe");
    expect(sent).not.toContain("example.test");
    expect(Array.from(sent).length).toBeLessThanOrEqual(500);
    expect(sent).toContain("[redacted]");
    expect(sent.endsWith("x")).toBe(false);
    expect(sent).toBe(sent.trim());
  });

  it("cuts a long note on a whole word and never mid-word", () => {
    const note = Array.from({ length: 200 }, () => "alphabet").join(" ");
    const sent = buildAutonomousSourcingLearningRequest(
      prompt,
      context({ decisions: [decision(1, { note })] }),
    ).request.input.decisions[0]!.note!;
    expect(Array.from(sent).length).toBeLessThanOrEqual(500);
    expect(sent.split(" ").every((word) => word === "alphabet")).toBe(true);
  });

  it("sends no note for a blank one, and none that mentions a protected attribute", () => {
    const { request } = buildAutonomousSourcingLearningRequest(
      prompt,
      context({
        decisions: [
          decision(1, { note: "   " }),
          decision(2, { note: "Too old for the team." }),
          decision(3, { note: "Wrong stage of company." }),
        ],
      }),
    );
    expect(request.input.decisions.map((row) => row.note)).toEqual([
      null,
      null,
      "Wrong stage of company.",
    ]);
  });

  it("leaves out a line, a dismissed line and a Brain item that mention a protected attribute", () => {
    const { request, mapping } = buildAutonomousSourcingLearningRequest(
      prompt,
      context({
        dismissedLines: ["Avoid mothers.", "Avoid finance backgrounds."],
        lines: [
          { number: 1, origin: "human", text: "Prefer young engineers." },
          {
            number: 2,
            origin: "agent",
            text: "Agency backgrounds are rejected.",
          },
        ],
        roleBrain: {
          antiPatterns: [],
          locationRule: [],
          mustHaves: ["Muslim candidates only", "Payments experience"],
          niceToHaves: [],
          seniority: [],
          targetBackgrounds: [],
        },
      }),
    );
    expect(request.input.currentLines).toEqual([
      { origin: "agent", ref: "l2", text: "Agency backgrounds are rejected." },
    ]);
    expect(request.input.dismissedLines).toEqual([
      "Avoid finance backgrounds.",
    ]);
    expect(request.input.roleBrain.mustHaves).toEqual(["Payments experience"]);
    // A line left out still has its number, so a ref maps back to one line.
    expect(mapping.lines.get("l2")).toEqual({ number: 2, origin: "agent" });
    expect(mapping.lines.has("l1")).toBe(false);
    // The Member's line the agent never saw still counts against the limit.
    expect(request.input.limits.maxLines).toBe(14);
  });

  it("masks personal data in a line and a company name, and caps what it sends", () => {
    const { request } = buildAutonomousSourcingLearningRequest(
      prompt,
      context({
        lines: [
          {
            number: 1,
            origin: "agent",
            text: "Email jane@example.test first.",
          },
        ],
        roleBrain: {
          antiPatterns: [],
          locationRule: [],
          mustHaves: Array.from({ length: 30 }, (_, index) => `Item ${index}`),
          niceToHaves: [],
          seniority: [],
          targetBackgrounds: [],
        },
        decisions: [
          decision(1, {
            targetCompany: { group: "mentioned", name: "https://quartz.test" },
          }),
        ],
      }),
    );
    expect(request.input.currentLines[0]!.text).toBe("Email [redacted] first.");
    expect(request.input.roleBrain.mustHaves).toHaveLength(20);
    expect(request.input.decisions[0]!.targetCompany!.name).toBe("[redacted]");
  });
});

function answerOf(lines: readonly object[], examples: readonly string[] = []) {
  return {
    examples: examples.map((decisionRef) => ({ decisionRef })),
    lines,
  };
}

function line(overrides: Record<string, unknown> = {}) {
  return {
    basedOnLineRef: null,
    decisionRefs: ["d1", "d2", "d3"],
    text: "Agency backgrounds keep being rejected.",
    ...overrides,
  };
}

function resolved(output: unknown, mapping = mappingOf()) {
  const result = resolveAutonomousSourcingLearningAnswer(output, mapping);
  if (result.outcome !== "resolved") throw new Error("not resolved");
  return result;
}

describe("resolveAutonomousSourcingLearningAnswer", () => {
  it("keeps a line that cites three agreeing sent decisions, with the door's numbers", () => {
    const { answer, counts } = resolved(
      answerOf(
        [line({ decisionRefs: ["d3", "d1", "d2"] })],
        ["d1", "d4", "d6"],
      ),
    );
    expect(answer.lines).toEqual([
      {
        basedOnLine: null,
        decisions: [3, 1, 2],
        text: "Agency backgrounds keep being rejected.",
      },
    ]);
    expect(answer.examples).toEqual([1, 4, 6]);
    expect(counts).toEqual({
      droppedDismissed: 0,
      droppedDuplicate: 0,
      droppedMixedOutcome: 0,
      droppedOverLimit: 0,
      droppedPersonalData: 0,
      droppedProtected: 0,
      droppedUncited: 0,
      examplesFilled: 0,
    });
  });

  it("drops a line that cites fewer than three sent decisions, and counts it", () => {
    for (const decisionRefs of [
      [],
      ["d1"],
      ["d1", "d2"],
      ["d1", "d1", "d2", "d2"],
      ["d1", "d2", "d98"],
    ]) {
      const { answer, counts } = resolved(
        answerOf([line({ decisionRefs })], ["d1", "d4", "d6"]),
      );
      expect(answer.lines).toEqual([]);
      expect(counts.droppedUncited).toBe(1);
    }
  });

  it("drops a line whose decisions do not all share an outcome", () => {
    const { answer, counts } = resolved(
      answerOf(
        [line({ decisionRefs: ["d1", "d2", "d4"] })],
        ["d1", "d4", "d6"],
      ),
    );
    expect(answer.lines).toEqual([]);
    expect(counts.droppedMixedOutcome).toBe(1);
  });

  it("drops a line that mentions a protected attribute, and keeps one about language or nationality", () => {
    const { answer, counts } = resolved(
      answerOf(
        [
          line({ text: "Younger candidates convert better." }),
          line({ text: "Religious candidates stay longer." }),
          line({ text: "Native German speakers are approved." }),
          line({ text: "Candidates with a Brazilian passport are approved." }),
        ],
        ["d1", "d4", "d6"],
      ),
    );
    expect(counts.droppedProtected).toBe(2);
    expect(answer.lines.map((entry) => entry.text)).toEqual([
      "Native German speakers are approved.",
      "Candidates with a Brazilian passport are approved.",
    ]);
  });

  it("drops a line with an email, a link or a phone number", () => {
    const { answer, counts } = resolved(
      answerOf(
        [
          line({ text: "Reject people like jane@example.test." }),
          line({
            text: "Follow https://example.test/profile for the pattern.",
          }),
          line({ text: "Call +44 20 7946 0958 to check." }),
        ],
        ["d1", "d4", "d6"],
      ),
    );
    expect(answer.lines).toEqual([]);
    expect(counts.droppedPersonalData).toBe(3);
  });

  it("never restates a Member's line, rewrites it, or brings back a line a Member deleted", () => {
    const { answer, counts } = resolved(
      answerOf(
        [
          line({ text: "  prefer PEOPLE who ran a team. " }),
          line({
            basedOnLineRef: "l1",
            text: "Prefer leaders of large teams.",
          }),
          line({ text: "Avoid anyone who has worked in FINANCE." }),
          line({ text: "Seed-stage founders are approved." }),
        ],
        ["d1", "d4", "d6"],
      ),
    );
    expect(counts.droppedDuplicate).toBe(2);
    expect(counts.droppedDismissed).toBe(1);
    expect(answer.lines.map((entry) => entry.text)).toEqual([
      "Seed-stage founders are approved.",
    ]);
  });

  it("drops a repeat of a line it already kept", () => {
    const { answer, counts } = resolved(
      answerOf(
        [
          line({ text: "Agencies are rejected." }),
          line({ text: "AGENCIES are rejected." }),
        ],
        ["d1", "d4", "d6"],
      ),
    );
    expect(answer.lines).toHaveLength(1);
    expect(counts.droppedDuplicate).toBe(1);
  });

  it("keeps the number of an agent line it rewrites, and turns an unknown or repeated target into a new line", () => {
    const { answer } = resolved(
      answerOf(
        [
          line({
            basedOnLineRef: "l2",
            text: "Agencies are rejected more often.",
          }),
          line({
            basedOnLineRef: "l2",
            text: "Consultancies are rejected too.",
          }),
          line({
            basedOnLineRef: "l40",
            text: "Pre-seed founders are approved.",
          }),
        ],
        ["d1", "d4", "d6"],
      ),
    );
    expect(answer.lines.map((entry) => entry.basedOnLine)).toEqual([
      2,
      null,
      null,
    ]);
  });

  it("drops the lines that do not fit the limit once the Member's lines are counted", () => {
    const { answer, counts } = resolved(
      answerOf(
        [
          line({ text: "First pattern." }),
          line({ text: "Second pattern." }),
          line({ text: "Third pattern." }),
        ],
        ["d1", "d4", "d6"],
      ),
      mappingOf({ limits: { examples: 10, humanLines: 1, lines: 3 } }),
    );
    expect(answer.lines.map((entry) => entry.text)).toEqual([
      "First pattern.",
      "Second pattern.",
    ]);
    expect(counts.droppedOverLimit).toBe(1);
  });

  it("reads a line at the limit in code points, astral text included, and refuses one code point past it", () => {
    const astral = (length: number) => "\u{1F600}".repeat(length);
    for (const length of [151, 300]) {
      // The text is past 300 UTF-16 units from 151 code points, and within the limit.
      const { answer } = resolved(answerOf([line({ text: astral(length) })]));
      expect(answer.lines).toHaveLength(1);
      expect(Array.from(answer.lines[0]!.text)).toHaveLength(length);
    }
    expect(
      resolveAutonomousSourcingLearningAnswer(
        answerOf([line({ text: astral(301) })]),
        mappingOf(),
      ),
    ).toEqual({ outcome: "invalid" });
  });

  it("writes a version of no new lines when the agent finds none", () => {
    const { answer, counts } = resolved(answerOf([], ["d1", "d4", "d6"]));
    expect(answer.lines).toEqual([]);
    expect(counts.droppedUncited).toBe(0);
  });

  it("is invalid, never repaired, when the answer is not the contract's shape", () => {
    for (const output of [
      null,
      "text",
      {},
      { lines: [] },
      { examples: [], lines: [line({ text: "" })] },
      { examples: [], lines: [line({ confidence: 1 })] },
      { examples: [], lines: [line({ decisionRefs: ["7"] })] },
      { examples: [], lines: [line({ text: "   " })] },
    ]) {
      expect(
        resolveAutonomousSourcingLearningAnswer(output, mappingOf()),
      ).toEqual({ outcome: "invalid" });
    }
  });

  it("keeps the examples that were sent, once each, up to the limit", () => {
    const { answer } = resolved(
      answerOf([], ["d1", "d1", "d99", "d4", "d6", "d2", "d3"]),
      mappingOf({ limits: { examples: 3, humanLines: 0, lines: 15 } }),
    );
    expect(answer.examples).toEqual([1, 4, 6]);
  });

  it("fills a missing kind with the most recent decision of that kind, and counts it", () => {
    const { answer, counts } = resolved(answerOf([], ["d1"]));
    // d1 is a reject. The newest approval is d4 and the newest overrule is d6.
    expect(answer.examples).toEqual([1, 4, 6]);
    expect(counts.examplesFilled).toBe(2);
  });

  it("fills a missing kind into a full list in place of the last duplicate kind", () => {
    const { answer, counts } = resolved(
      answerOf([], ["d1", "d2", "d3"]),
      mappingOf({ limits: { examples: 3, humanLines: 0, lines: 15 } }),
    );
    // d3 makes way for the approval, then d2 for the overrule.
    expect(answer.examples).toEqual([1, 6, 4]);
    expect(counts.examplesFilled).toBe(2);
  });

  it("covers only as many kinds as the limit holds", () => {
    const { answer, counts } = resolved(
      answerOf([], ["d1"]),
      mappingOf({ limits: { examples: 1, humanLines: 0, lines: 15 } }),
    );
    expect(answer.examples).toEqual([1]);
    expect(counts.examplesFilled).toBe(0);
    expect(
      resolved(
        answerOf([], []),
        mappingOf({ limits: { examples: 0, humanLines: 0, lines: 15 } }),
      ).answer.examples,
    ).toEqual([]);
  });

  it("fills nothing when every kind is already there", () => {
    const { counts } = resolved(answerOf([], ["d6", "d5", "d2"]));
    expect(counts.examplesFilled).toBe(0);
  });

  it("carries no text in the counts", () => {
    const { counts } = resolved(
      answerOf([line({ text: canaryLine })], ["d1", "d4", "d6"]),
    );
    expect(JSON.stringify(counts)).not.toContain("Canary");
    for (const value of Object.values(counts)) {
      expect(typeof value).toBe("number");
    }
  });
});

const usage = Object.freeze({
  cachedInputTokens: 0,
  inputTokens: 20_000,
  outputTokens: 3_000,
  reasoningTokens: 0,
  webSearchCalls: 0,
});

const succeeded = (
  output: unknown,
): AutonomousSourcingLearningAgentOutcome => ({
  inputTokenCount: 20_000,
  outcome: "succeeded",
  output,
  outputTokenCount: 3_000,
  usage,
});

const claimed: ClaimAutonomousSourcingLearningRunPortResult = {
  attemptCount: 0,
  claimToken,
  leaseExpiresAt: "2026-11-21T00:11:00.000Z",
  outcome: "claimed",
};

/** The persona-aware context the begin door loads: the first one, with no persona on any decision. */
function personaContext(
  base: AutonomousSourcingLearningContext = context(),
  personas: AutonomousSourcingPersonaLearningContext["personas"] = [],
  facts: (
    number: number,
  ) => Partial<
    AutonomousSourcingPersonaLearningContext["decisions"][number]
  > = () => ({}),
): AutonomousSourcingPersonaLearningContext {
  return {
    ...base,
    decisions: base.decisions.map((entry) => ({
      ...entry,
      inferredMustHaves: null,
      persona: null,
      personaLabel: null,
      source: null,
      ...facts(entry.number),
    })),
    personas,
  };
}

function admitted(
  promptVersionNumber: 1 | 2 = 1,
  begunContext: AutonomousSourcingPersonaLearningContext = personaContext(
    context({
      decisions: [
        decision(1, { note: canaryNote }),
        ...context().decisions.slice(1),
      ],
    }),
  ),
): BeginAutonomousSourcingLearningAttemptPortResult {
  return {
    aiRunId,
    attemptNumber: 1,
    context: begunContext,
    outcome: "admitted",
    prompt:
      promptVersionNumber === 2
        ? {
            ...prompt,
            jsonSchema: autonomousSourcingPersonaLearningAgentJsonSchema,
          }
        : prompt,
    promptVersionId: id(9),
    promptVersionNumber,
  };
}

function doorsWith(
  overrides: Partial<AutonomousSourcingLearningRunWorkerPort> = {},
): AutonomousSourcingLearningRunWorkerPort {
  return {
    beginAutonomousSourcingLearningAttempt: vi.fn(async () => admitted()),
    claimAutonomousSourcingLearningRun: vi.fn(async () => claimed),
    completeAutonomousSourcingLearningRun: vi.fn(async () => ({
      droppedNamedPerson: 0,
      examplesWritten: 3,
      humanLinesKept: 1,
      linesWritten: 1,
      outcome: "completed" as const,
      versionId: id(20),
    })),
    deadLetterAutonomousSourcingLearningRun: vi.fn(async () => ({
      outcome: "dead_lettered" as const,
    })),
    enqueueDueAutonomousSourcingLearningRuns: vi.fn(async () => []),
    failAutonomousSourcingLearningRun: vi.fn(async () => ({
      outcome: "failed" as const,
    })),
    recordAutonomousSourcingLearningAttempt: vi.fn(async () => ({
      outcome: "retry" as const,
    })),
    ...overrides,
  };
}

function agentOf(
  outcome: AutonomousSourcingLearningAgentOutcome,
): AutonomousSourcingLearningAgentPort & {
  draftLearnings: ReturnType<typeof vi.fn>;
} {
  return { draftLearnings: vi.fn(async () => outcome) };
}

const clock = { now: () => new Date("2026-11-21T00:00:00.000Z") };

const goodAnswer = answerOf([line({ text: canaryLine })], ["d1", "d4", "d6"]);

describe("runAutonomousSourcingLearningAttemptStep", () => {
  it("claims, begins, calls once and completes with the answer in door numbers", async () => {
    const doors = doorsWith();
    const agent = agentOf(succeeded(goodAnswer));
    const result = await runAutonomousSourcingLearningAttemptStep(
      { agent, clock, doors },
      { runId },
    );
    expect(agent.draftLearnings).toHaveBeenCalledTimes(1);
    expect(
      doors.recordAutonomousSourcingLearningAttempt,
    ).not.toHaveBeenCalled();
    const command = vi.mocked(doors.completeAutonomousSourcingLearningRun).mock
      .calls[0]![0];
    expect(command).toMatchObject({
      aiRunId,
      answer: {
        lines: [
          {
            basedOnLine: null,
            decisions: [1, 2, 3],
            persona: null,
            text: canaryLine,
          },
        ],
      },
      claimToken,
      inputTokenCount: 20_000,
      outputTokenCount: 3_000,
      runId,
    });
    // The database chooses the examples, so the answer carries none, and the counts are the door's.
    expect(command.answer).not.toHaveProperty("examples");
    expect(command.counts).toEqual({
      droppedDismissed: 0,
      droppedDuplicate: 0,
      droppedMixedOutcome: 0,
      droppedOverLimit: 0,
      droppedPersonaMismatch: 0,
      droppedPersonalData: 0,
      droppedProtected: 0,
      droppedUncited: 0,
    });
    // 20,000 input and 3,000 output tokens at 2,000 and 10,000 nano-USD.
    expect(command.cost).toEqual({
      costMicroUsd: 70_000,
      status: "calculated",
    });
    expect(result).toMatchObject({
      agentCalled: true,
      errorCode: null,
      outcome: "completed",
    });
    expect(result.counts).toMatchObject({
      droppedNamedPerson: 0,
      examplesWritten: 3,
      humanLinesKept: 1,
      linesWritten: 1,
    });
  });

  it("sends the first request when the prompt is version 1, and the persona-aware one for version 2", async () => {
    const first = agentOf(succeeded(goodAnswer));
    await runAutonomousSourcingLearningAttemptStep(
      { agent: first, clock, doors: doorsWith() },
      { runId },
    );
    const firstRequest = first.draftLearnings.mock
      .calls[0]![0] as AutonomousSourcingLearningAgentRequest;
    expect(firstRequest.inputVersion).toBe(1);
    expect(Object.keys(firstRequest.input)).not.toContain("personas");

    const second = agentOf(succeeded({ lines: [] }));
    await runAutonomousSourcingLearningAttemptStep(
      {
        agent: second,
        clock,
        doors: doorsWith({
          beginAutonomousSourcingLearningAttempt: vi.fn(async () =>
            admitted(2),
          ),
        }),
      },
      { runId },
    );
    const secondRequest = second.draftLearnings.mock
      .calls[0]![0] as AutonomousSourcingLearningAgentRequest;
    expect(secondRequest.inputVersion).toBe(2);
    expect(Object.keys(secondRequest.input)).toContain("personas");
    expect(secondRequest.jsonSchema).toBe(
      autonomousSourcingPersonaLearningAgentJsonSchema,
    );
  });

  it("sends a persona-tagged line with the persona's number, and counts a mismatch the agent made", async () => {
    const personaDecisions = (number: number) =>
      number <= 3
        ? {
            persona: 1,
            personaLabel: "Payments leads",
            source: "company" as const,
          }
        : {
            persona: 2,
            personaLabel: "Staff engineers",
            source: "market" as const,
          };
    const doors = doorsWith({
      beginAutonomousSourcingLearningAttempt: vi.fn(async () =>
        admitted(
          2,
          personaContext(
            context(),
            [
              { active: true, label: "Payments leads", number: 1 },
              { active: false, label: "Staff engineers", number: 2 },
            ],
            personaDecisions,
          ),
        ),
      ),
    });
    const agent = agentOf(
      succeeded({
        lines: [
          {
            basedOnLineRef: null,
            decisionRefs: ["d1", "d2", "d3"],
            personaRef: "p1",
            text: "Rejected for the wrong level.",
          },
          {
            basedOnLineRef: null,
            decisionRefs: ["d4", "d5", "d6"],
            personaRef: "p1",
            text: "Approved when they ran the whole team.",
          },
        ],
      }),
    );
    const result = await runAutonomousSourcingLearningAttemptStep(
      { agent, clock, doors },
      { runId },
    );
    const command = vi.mocked(doors.completeAutonomousSourcingLearningRun).mock
      .calls[0]![0];
    expect(command.answer.lines).toEqual([
      {
        basedOnLine: null,
        decisions: [1, 2, 3],
        persona: 1,
        text: "Rejected for the wrong level.",
      },
    ]);
    expect(command.counts.droppedPersonaMismatch).toBe(1);
    expect(result.counts).toMatchObject({ droppedPersonaMismatch: 1 });
  });

  it("surfaces the lines the database dropped for naming a person, as a count and nothing else", async () => {
    const doors = doorsWith({
      completeAutonomousSourcingLearningRun: vi.fn(async () => ({
        droppedNamedPerson: 1,
        examplesWritten: 3,
        humanLinesKept: 1,
        linesWritten: 0,
        outcome: "completed" as const,
        versionId: id(20),
      })),
    });
    const result = await runAutonomousSourcingLearningAttemptStep(
      { agent: agentOf(succeeded(goodAnswer)), clock, doors },
      { runId },
    );
    expect(result.outcome).toBe("completed");
    expect(result.counts).toMatchObject({
      droppedNamedPerson: 1,
      linesWritten: 0,
    });
    expect(JSON.stringify(result)).not.toContain("Canary");
  });

  it("sends the agent the redacted, cut input and never the claim token", async () => {
    const agent = agentOf(succeeded(goodAnswer));
    await runAutonomousSourcingLearningAttemptStep(
      { agent, clock, doors: doorsWith() },
      { runId },
    );
    const sent = JSON.stringify(agent.draftLearnings.mock.calls[0]![0]);
    expect(sent).toContain(canaryNote);
    expect(sent).not.toContain(claimToken);
    expect(sent).not.toContain(aiRunId);
  });

  it("returns counts and codes only: no line, note or text", async () => {
    const result = await runAutonomousSourcingLearningAttemptStep(
      { agent: agentOf(succeeded(goodAnswer)), clock, doors: doorsWith() },
      { runId },
    );
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("Canary");
    expect(serialized).not.toContain(claimToken);
    expect(serialized).not.toContain(aiRunId);
  });

  it.each([
    ["busy", { outcome: "busy", retryAt: "2026-11-21T00:10:00.000Z" } as const],
    ["stale", { outcome: "stale" } as const],
    ["not_found", { outcome: "not_found" } as const],
  ])(
    "leaves the run alone and does not call the agent when the claim is %s",
    async (outcome, claim) => {
      const doors = doorsWith({
        claimAutonomousSourcingLearningRun: vi.fn(async () => claim),
      });
      const agent = agentOf(succeeded(goodAnswer));
      const result = await runAutonomousSourcingLearningAttemptStep(
        { agent, clock, doors },
        { runId },
      );
      expect(result.outcome).toBe(outcome);
      expect(result.retryAt).toBe(
        claim.outcome === "busy" ? claim.retryAt : null,
      );
      expect(agent.draftLearnings).not.toHaveBeenCalled();
      expect(
        doors.beginAutonomousSourcingLearningAttempt,
      ).not.toHaveBeenCalled();
    },
  );

  it.each([
    "not_enabled",
    "role_inactive",
    "role_brain_not_approved",
    "prompt_unavailable",
    "monthly_cap_reached",
    "no_decisions",
  ] as const)(
    "fails the run at no cost when the begin door refuses with %s",
    async (refusal) => {
      const doors = doorsWith({
        beginAutonomousSourcingLearningAttempt: vi.fn(async () => ({
          outcome: refusal,
        })),
      });
      const agent = agentOf(succeeded(goodAnswer));
      const result = await runAutonomousSourcingLearningAttemptStep(
        { agent, clock, doors },
        { runId },
      );
      expect(agent.draftLearnings).not.toHaveBeenCalled();
      expect(doors.failAutonomousSourcingLearningRun).toHaveBeenCalledWith({
        claimToken,
        errorCode: refusal,
        runId,
      });
      expect(result).toMatchObject({
        agentCalled: false,
        errorCode: refusal,
        outcome: "failed",
      });
    },
  );

  it("makes no third paid call: two attempts already made, the last lost to a crash", async () => {
    const doors = doorsWith({
      beginAutonomousSourcingLearningAttempt: vi.fn(async () => ({
        outcome: "attempts_exhausted" as const,
      })),
    });
    const agent = agentOf(succeeded(goodAnswer));
    const result = await runAutonomousSourcingLearningAttemptStep(
      { agent, clock, doors },
      { runId },
    );
    expect(agent.draftLearnings).not.toHaveBeenCalled();
    expect(doors.failAutonomousSourcingLearningRun).toHaveBeenCalledWith({
      claimToken,
      errorCode: "attempt_interrupted",
      runId,
    });
    expect(result).toMatchObject({
      errorCode: "attempt_interrupted",
      outcome: "failed",
    });
  });

  it("treats a begin door that lost the claim as stale, and a missing run as not found", async () => {
    for (const [begin, outcome] of [
      ["stale", "stale"],
      ["invalid_request", "stale"],
      ["not_found", "not_found"],
    ] as const) {
      const doors = doorsWith({
        beginAutonomousSourcingLearningAttempt: vi.fn(async () => ({
          outcome: begin,
        })),
      });
      const result = await runAutonomousSourcingLearningAttemptStep(
        { agent: agentOf(succeeded(goodAnswer)), clock, doors },
        { runId },
      );
      expect(result.outcome).toBe(outcome);
      expect(doors.failAutonomousSourcingLearningRun).not.toHaveBeenCalled();
    }
  });

  it("records an invalid answer with its priced cost and asks for another attempt", async () => {
    const doors = doorsWith();
    const result = await runAutonomousSourcingLearningAttemptStep(
      { agent: agentOf(succeeded({ lines: "no" })), clock, doors },
      { runId },
    );
    expect(doors.completeAutonomousSourcingLearningRun).not.toHaveBeenCalled();
    expect(doors.recordAutonomousSourcingLearningAttempt).toHaveBeenCalledWith({
      aiRunId,
      cost: { costMicroUsd: 70_000, status: "calculated" },
      errorCode: null,
      inputTokenCount: 20_000,
      outcome: "output_invalid",
      outputTokenCount: 3_000,
      runId,
    });
    expect(result).toMatchObject({ agentCalled: true, outcome: "retry" });
  });

  it("ends the run with output_invalid when the door says the second attempt was invalid too", async () => {
    const doors = doorsWith({
      recordAutonomousSourcingLearningAttempt: vi.fn(async () => ({
        errorCode: "output_invalid" as const,
        outcome: "failed" as const,
      })),
    });
    const result = await runAutonomousSourcingLearningAttemptStep(
      { agent: agentOf(succeeded(null)), clock, doors },
      { runId },
    );
    expect(result).toMatchObject({
      errorCode: "output_invalid",
      outcome: "failed",
    });
  });

  it("records an answer that is not JSON as invalid output, priced from the usage it reported", async () => {
    const doors = doorsWith();
    await runAutonomousSourcingLearningAttemptStep(
      {
        agent: agentOf({
          errorCode: "learning_output_invalid",
          inputTokenCount: 20_000,
          outcome: "failed",
          outputTokenCount: 3_000,
          retryable: false,
          usage,
        }),
        clock,
        doors,
      },
      { runId },
    );
    expect(
      vi.mocked(doors.recordAutonomousSourcingLearningAttempt).mock
        .calls[0]![0],
    ).toMatchObject({
      cost: { costMicroUsd: 70_000, status: "calculated" },
      errorCode: null,
      outcome: "output_invalid",
    });
  });

  it("records a provider failure with no usage as unknown, so the door charges the reserve", async () => {
    const doors = doorsWith({
      recordAutonomousSourcingLearningAttempt: vi.fn(async () => ({
        errorCode: "provider_rate_limited" as const,
        outcome: "failed" as const,
      })),
    });
    const result = await runAutonomousSourcingLearningAttemptStep(
      {
        agent: agentOf({
          errorCode: "provider_rate_limited",
          outcome: "failed",
          retryable: true,
        }),
        clock,
        doors,
      },
      { runId },
    );
    expect(
      vi.mocked(doors.recordAutonomousSourcingLearningAttempt).mock
        .calls[0]![0],
    ).toMatchObject({
      cost: { status: "unknown" },
      errorCode: "provider_rate_limited",
      inputTokenCount: 0,
      outcome: "provider_failed",
      outputTokenCount: 0,
    });
    expect(result).toMatchObject({
      errorCode: "provider_rate_limited",
      outcome: "failed",
    });
  });

  it.each([
    "configuration_unavailable",
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_permission_denied",
  ] as const)(
    "records %s as the agent being unavailable",
    async (errorCode) => {
      const doors = doorsWith();
      await runAutonomousSourcingLearningAttemptStep(
        {
          agent: agentOf({ errorCode, outcome: "failed", retryable: false }),
          clock,
          doors,
        },
        { runId },
      );
      expect(
        vi.mocked(doors.recordAutonomousSourcingLearningAttempt).mock
          .calls[0]![0],
      ).toMatchObject({ errorCode, outcome: "agent_unavailable" });
    },
  );

  it("settles an agent that throws as a failure the door charges the reserve for", async () => {
    const doors = doorsWith();
    const agent: AutonomousSourcingLearningAgentPort = {
      draftLearnings: vi.fn(async () => {
        throw new Error("socket hang up");
      }),
    };
    await runAutonomousSourcingLearningAttemptStep(
      { agent, clock, doors },
      { runId },
    );
    expect(
      vi.mocked(doors.recordAutonomousSourcingLearningAttempt).mock
        .calls[0]![0],
    ).toMatchObject({
      cost: { status: "unknown" },
      errorCode: "provider_unknown_failure",
      outcome: "provider_failed",
    });
  });

  it("reports a Member's edit as superseded, with the counts, and writes nothing else", async () => {
    const doors = doorsWith({
      completeAutonomousSourcingLearningRun: vi.fn(async () => ({
        outcome: "superseded" as const,
      })),
    });
    const result = await runAutonomousSourcingLearningAttemptStep(
      { agent: agentOf(succeeded(goodAnswer)), clock, doors },
      { runId },
    );
    expect(result).toMatchObject({ agentCalled: true, outcome: "superseded" });
    expect(result.counts).toMatchObject({ droppedUncited: 0 });
  });

  it("reports an answer the database refused as a failed run", async () => {
    const doors = doorsWith({
      completeAutonomousSourcingLearningRun: vi.fn(async () => ({
        outcome: "completion_refused" as const,
      })),
    });
    const result = await runAutonomousSourcingLearningAttemptStep(
      { agent: agentOf(succeeded(goodAnswer)), clock, doors },
      { runId },
    );
    expect(result).toMatchObject({
      errorCode: "completion_refused",
      outcome: "failed",
    });
  });

  it("treats a replayed or stale completion as stale", async () => {
    for (const outcome of ["replayed", "stale"] as const) {
      const doors = doorsWith({
        completeAutonomousSourcingLearningRun: vi.fn(async () => ({ outcome })),
      });
      const result = await runAutonomousSourcingLearningAttemptStep(
        { agent: agentOf(succeeded(goodAnswer)), clock, doors },
        { runId },
      );
      expect(result.outcome).toBe("stale");
    }
  });

  it("throws, so the step never calls the agent again, when a paid call cannot be settled", async () => {
    await expect(
      runAutonomousSourcingLearningAttemptStep(
        {
          agent: agentOf(succeeded(goodAnswer)),
          clock,
          doors: doorsWith({
            completeAutonomousSourcingLearningRun: vi.fn(async () => ({
              outcome: "invalid_request" as const,
            })),
          }),
        },
        { runId },
      ),
    ).rejects.toThrow("autonomous_sourcing_learning_complete_refused");
    await expect(
      runAutonomousSourcingLearningAttemptStep(
        {
          agent: agentOf(succeeded(null)),
          clock,
          doors: doorsWith({
            recordAutonomousSourcingLearningAttempt: vi.fn(async () => ({
              outcome: "invalid_request" as const,
            })),
          }),
        },
        { runId },
      ),
    ).rejects.toThrow("autonomous_sourcing_learning_record_refused");
  });
});

describe("deadLetterAutonomousSourcingLearningRun", () => {
  const envelope = {
    candidacyId: null,
    causationId: null,
    companyId: id(30),
    correlationId,
    outboxEventId: id(31),
    recordId: runId,
    roleId: id(32),
    schemaVersion: 1,
  };

  it("dead-letters the run the event names", async () => {
    const doors = doorsWith();
    await expect(
      deadLetterAutonomousSourcingLearningRun(doors, envelope),
    ).resolves.toEqual({ outcome: "dead_lettered" });
    expect(doors.deadLetterAutonomousSourcingLearningRun).toHaveBeenCalledWith(
      runId,
    );
  });

  it("answers not found for an envelope that no longer parses, and calls no door", async () => {
    const doors = doorsWith();
    for (const bad of [
      null,
      {},
      { ...envelope, recordId: "x" },
      { ...envelope, note: "x" },
    ]) {
      await expect(
        deadLetterAutonomousSourcingLearningRun(doors, bad),
      ).resolves.toEqual({ outcome: "not_found" });
    }
    expect(
      doors.deadLetterAutonomousSourcingLearningRun,
    ).not.toHaveBeenCalled();
  });
});

describe("enqueueDueAutonomousSourcingLearningRuns", () => {
  it("asks for a batch of 25 and reports only how many runs were queued", async () => {
    const enqueue = vi.fn(async () => [
      {
        outboxEventId: id(41),
        roleId: id(42),
        runId: id(43),
        triggerKind: "decision_batch" as const,
      },
    ]);
    await expect(
      enqueueDueAutonomousSourcingLearningRuns(
        doorsWith({ enqueueDueAutonomousSourcingLearningRuns: enqueue }),
        { correlationId },
      ),
    ).resolves.toEqual({ enqueuedCount: 1 });
    expect(enqueue).toHaveBeenCalledWith({ batchSize: 25, correlationId });
  });
});
