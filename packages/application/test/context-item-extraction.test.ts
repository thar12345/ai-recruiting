import { describe, expect, it, vi } from "vitest";

import {
  completeContextItemExtraction,
  deadLetterContextItemExtraction,
  requeueContextItemExtractions,
  retryContextItemExtractionForMember,
  runContextExtractionWindow,
  startContextItemExtraction,
  type BeginContextExtractionWindowPortResult,
  type ContextItemExtractionPort,
  type ContextItemExtractorOutcome,
  type ContextItemExtractorPort,
  type RecordContextExtractionWindowCommand,
} from "../src/context-item-extraction.ts";

const extractionId = "11111111-1111-4111-8111-111111111111";
const itemId = "22222222-2222-4222-8222-222222222222";
const aiRunId = "33333333-3333-4333-8333-333333333333";
const roleOne = "44444444-4444-4444-8444-444444444444";
const roleTwo = "55555555-5555-4555-8555-555555555555";
const correlationId = "66666666-6666-4666-8666-666666666666";
const eventId = "77777777-7777-4777-8777-777777777777";
const actor = {
  actorMemberId: "88888888-8888-4888-8888-888888888888",
  actorAuthUserId: "99999999-9999-4999-8999-999999999999",
};
const runId = "run-1";
const clock = { now: () => new Date("2026-11-29T12:00:00.000Z") };

const segmentOne = "We sell freight software to mid-size logistics firms.";
const segmentTwo =
  "The CTO said: “we don’t ship on Fridays”. Hiring plan: two backend engineers by March.";
const segmentThree = "Reach the team at hello@example.test for details.";
const titleText = "Quarterly planning notes";
const roleTitle = "Senior Platform Engineer";

function begun(
  overrides: Partial<
    Extract<BeginContextExtractionWindowPortResult, { outcome: "begun" }>
  > = {},
): BeginContextExtractionWindowPortResult {
  return {
    outcome: "begun",
    aiRunId,
    model: "gpt-5.6-luna",
    reasoningEffort: "low",
    promptTemplate: "Reviewed template text.",
    outputSchema: { type: "object" },
    item: { kind: "note", title: titleText, scope: "company" },
    roles: [
      { id: roleOne, title: roleTitle },
      { id: roleTwo, title: "Staff Designer" },
    ],
    segments: [
      { position: 1, text: segmentOne },
      { position: 2, text: segmentTwo },
      { position: 3, text: segmentThree },
    ],
    ...overrides,
  };
}

function fact(overrides: Record<string, unknown> = {}) {
  return {
    scope: "company",
    roleRef: null,
    section: "what_they_do",
    subject: "organisation",
    statement: "They sell freight software to mid-size logistics firms.",
    quotes: [
      { segment: 1, text: "freight software to mid-size logistics firms" },
    ],
    ...overrides,
  };
}

const usage = {
  inputTokens: 10_000,
  cachedInputTokens: 0,
  outputTokens: 1_000,
  reasoningTokens: 200,
  webSearchCalls: 0,
};

function succeeded(
  facts: readonly unknown[],
  overrides: Partial<
    Extract<ContextItemExtractorOutcome, { outcome: "succeeded" }>
  > = {},
): ContextItemExtractorOutcome {
  return {
    outcome: "succeeded",
    output: { facts },
    inputTokenCount: 10_000,
    outputTokenCount: 1_000,
    usage,
    providerResponseId: "resp_synthetic_1",
    ...overrides,
  };
}

function setup(
  begin: BeginContextExtractionWindowPortResult,
  extracted: ContextItemExtractorOutcome | Error,
  record: Awaited<
    ReturnType<ContextItemExtractionPort["recordContextExtractionWindow"]>
  > = {
    outcome: "recorded",
    factsReturned: 0,
    factsKept: 0,
  },
) {
  const port = {
    beginContextExtractionWindow:
      vi.fn<ContextItemExtractionPort["beginContextExtractionWindow"]>(),
    recordContextExtractionWindow:
      vi.fn<ContextItemExtractionPort["recordContextExtractionWindow"]>(),
  };
  port.beginContextExtractionWindow.mockResolvedValue(begin);
  port.recordContextExtractionWindow.mockResolvedValue(record);
  const extract = vi.fn<ContextItemExtractorPort["extract"]>();
  if (extracted instanceof Error) extract.mockRejectedValue(extracted);
  else extract.mockResolvedValue(extracted);
  return {
    port,
    extract,
    extractor: { extract } satisfies ContextItemExtractorPort,
  };
}

function run(fixture: ReturnType<typeof setup>, windowNumber: unknown = 1) {
  return runContextExtractionWindow(
    fixture.port,
    fixture.extractor,
    { extractionId, workflowRunId: runId, windowNumber },
    clock,
  );
}

function recorded(
  fixture: ReturnType<typeof setup>,
): RecordContextExtractionWindowCommand {
  expect(fixture.port.recordContextExtractionWindow).toHaveBeenCalledTimes(1);
  return fixture.port.recordContextExtractionWindow.mock.calls[0]![0];
}

describe("runContextExtractionWindow", () => {
  it("records the facts that held up with the Role ids, the counts and the priced call", async () => {
    const fixture = setup(
      begun(),
      succeeded([
        fact(),
        fact({
          scope: "role",
          roleRef: "role_1",
          section: "must_have",
          statement: "Two backend engineers by March.",
          quotes: [{ segment: 2, text: "two backend engineers by March." }],
        }),
      ]),
      { outcome: "recorded", factsReturned: 2, factsKept: 2 },
    );
    const result = await run(fixture);
    expect(result).toEqual({
      outcome: "recorded",
      factsReturned: 2,
      factsKept: 2,
    });
    const command = recorded(fixture);
    expect(command).toMatchObject({
      extractionId,
      workflowRunId: runId,
      windowNumber: 1,
      aiRunId,
      inputTokenCount: 10_000,
      outputTokenCount: 1_000,
      usageMeasurementStatus: "reported",
      providerResponseId: "resp_synthetic_1",
    });
    expect(command.cost.status).toBe("calculated");
    if (command.result.outcome !== "succeeded")
      throw new Error("expected success");
    expect(command.result.counts).toEqual({
      returned: 2,
      unquoted: 0,
      scope: 0,
      refused: 0,
      privateIndividual: 0,
      duplicate: 0,
    });
    expect(command.result.facts.map((kept) => kept.roleId)).toEqual([
      null,
      roleOne,
    ]);
    expect(JSON.stringify(command.result.facts)).not.toContain("role_1");
  });

  it("drops a fabricated quote and counts it", async () => {
    const fixture = setup(
      begun(),
      succeeded([
        fact({
          quotes: [{ segment: 1, text: "banking software for large banks" }],
        }),
      ]),
    );
    await run(fixture);
    const command = recorded(fixture);
    if (command.result.outcome !== "succeeded")
      throw new Error("expected success");
    expect(command.result.facts).toEqual([]);
    expect(command.result.counts).toMatchObject({ returned: 1, unquoted: 1 });
  });

  it("rejects a Role reference the model was not given", async () => {
    const fixture = setup(
      begun(),
      succeeded([
        fact({
          scope: "role",
          roleRef: "role_9",
          section: "must_have",
          quotes: [{ segment: 2, text: "two backend engineers by March." }],
        }),
        fact({
          scope: "role",
          roleRef: roleOne,
          section: "must_have",
          quotes: [{ segment: 2, text: "two backend engineers by March." }],
        }),
      ]),
    );
    await run(fixture);
    const command = recorded(fixture);
    if (command.result.outcome !== "succeeded")
      throw new Error("expected success");
    expect(command.result.facts).toEqual([]);
    expect(command.result.counts).toMatchObject({ returned: 2, scope: 2 });
  });

  it("holds a Role item to its own Role", async () => {
    const fixture = setup(
      begun({
        item: { kind: "job_description", title: titleText, scope: "role" },
        roles: [{ id: roleOne, title: roleTitle }],
      }),
      succeeded([
        fact({
          scope: "role",
          roleRef: "role_1",
          section: "must_have",
          statement: "Two backend engineers by March.",
          quotes: [{ segment: 2, text: "two backend engineers by March." }],
        }),
        fact({ scope: "role", roleRef: "role_2", section: "must_have" }),
      ]),
    );
    await run(fixture);
    const command = recorded(fixture);
    if (command.result.outcome !== "succeeded")
      throw new Error("expected success");
    expect(command.result.facts.map((kept) => kept.roleId)).toEqual([roleOne]);
    expect(command.result.counts.scope).toBe(1);
  });

  it("drops a fact about a private individual", async () => {
    const fixture = setup(
      begun(),
      succeeded([fact({ subject: "private_individual" })]),
    );
    await run(fixture);
    const command = recorded(fixture);
    if (command.result.outcome !== "succeeded")
      throw new Error("expected success");
    expect(command.result.facts).toEqual([]);
    expect(command.result.counts).toMatchObject({
      returned: 1,
      privateIndividual: 1,
    });
  });

  it("drops a fact that states an age or a gender", async () => {
    const fixture = setup(
      begun(),
      succeeded([fact({ statement: "The founder is a 42 year old woman." })]),
    );
    await run(fixture);
    const command = recorded(fixture);
    if (command.result.outcome !== "succeeded")
      throw new Error("expected success");
    expect(command.result.facts).toEqual([]);
    expect(command.result.counts).toMatchObject({ returned: 1, refused: 1 });
  });

  it("drops a fact whose statement holds an email address or a phone number", async () => {
    const fixture = setup(
      begun(),
      succeeded([
        fact({ statement: "Write to hello@example.test about freight." }),
        fact({ statement: "Call +1 (415) 555-0139 about freight." }),
      ]),
    );
    await run(fixture);
    const command = recorded(fixture);
    if (command.result.outcome !== "succeeded")
      throw new Error("expected success");
    expect(command.result.counts).toMatchObject({ returned: 2, refused: 2 });
  });

  it.each([
    ["a non-breaking space", "\u00a0"],
    ["a tab", "\t"],
    ["a line break", "\n"],
  ])(
    "refuses a statement whose phone number is split by %s and keeps the attempt",
    async (_name, separator) => {
      const fixture = setup(
        begun(),
        succeeded([
          fact({
            statement: `Call 415${separator}555${separator}0139 about freight.`,
          }),
          fact(),
        ]),
      );
      await run(fixture);
      const command = recorded(fixture);
      if (command.result.outcome !== "succeeded")
        throw new Error("expected success");
      expect(command.result.facts).toHaveLength(1);
      expect(command.result.counts).toMatchObject({ returned: 2, refused: 1 });
    },
  );

  it.each([
    ["a non-breaking space", "\u00a0"],
    ["a tab", "\t"],
    ["a line break", "\n"],
  ])(
    "refuses a quote whose phone number is split by %s and keeps the fact on its other quote",
    async (_name, separator) => {
      const fixture = setup(
        begun(),
        succeeded([
          fact({
            quotes: [
              {
                segment: 3,
                text: `Call 415${separator}555${separator}0139 now`,
              },
              {
                segment: 1,
                text: "freight software to mid-size logistics firms",
              },
            ],
          }),
          fact({
            quotes: [
              {
                segment: 3,
                text: `Call 415${separator}555${separator}0139 now`,
              },
            ],
          }),
        ]),
      );
      await run(fixture);
      const command = recorded(fixture);
      if (command.result.outcome !== "succeeded")
        throw new Error("expected success");
      expect(command.result.facts).toHaveLength(1);
      expect(command.result.facts[0]?.quotes).toHaveLength(1);
      expect(command.result.counts).toMatchObject({
        returned: 2,
        refused: 1,
        unquoted: 0,
      });
    },
  );

  it("drops the quote that holds an email address and keeps the fact on its other quote", async () => {
    const fixture = setup(
      begun(),
      succeeded([
        fact({
          quotes: [
            {
              segment: 3,
              text: "Reach the team at hello@example.test for details.",
            },
            {
              segment: 1,
              text: "freight software to mid-size logistics firms",
            },
          ],
        }),
      ]),
    );
    await run(fixture);
    const command = recorded(fixture);
    if (command.result.outcome !== "succeeded")
      throw new Error("expected success");
    expect(command.result.facts).toHaveLength(1);
    expect(command.result.facts[0]?.quotes).toEqual([
      {
        segmentPosition: 1,
        quote: "freight software to mid-size logistics firms",
      },
    ]);
    expect(command.result.counts.refused).toBe(0);
  });

  it("counts a fact whose only quote holds an email address as refused, not unquoted", async () => {
    const fixture = setup(
      begun(),
      succeeded([
        fact({
          quotes: [
            {
              segment: 3,
              text: "Reach the team at hello@example.test for details.",
            },
          ],
        }),
      ]),
    );
    await run(fixture);
    const command = recorded(fixture);
    if (command.result.outcome !== "succeeded")
      throw new Error("expected success");
    expect(command.result.counts).toMatchObject({
      returned: 1,
      refused: 1,
      unquoted: 0,
    });
  });

  it("keeps the counts adding up to the facts returned", async () => {
    const fixture = setup(
      begun(),
      succeeded([
        fact(),
        fact(),
        fact({ subject: "private_individual" }),
        fact({ statement: "The founder is a 42 year old woman." }),
        fact({
          quotes: [{ segment: 1, text: "banking software for large banks" }],
        }),
        fact({ scope: "role", roleRef: "role_9", section: "must_have" }),
      ]),
    );
    await run(fixture);
    const command = recorded(fixture);
    if (command.result.outcome !== "succeeded")
      throw new Error("expected success");
    const { returned, ...drops } = command.result.counts;
    expect(returned).toBe(6);
    expect(
      command.result.facts.length +
        Object.values(drops).reduce((a, b) => a + b, 0),
    ).toBe(returned);
  });

  it("records an answer that is not the contract as a failed call that is not retried, at its cost", async () => {
    const fixture = setup(begun(), succeeded([fact({ confidence: 0.9 })]), {
      outcome: "failed",
    });
    const result = await run(fixture);
    expect(result.outcome).toBe("failed");
    const command = recorded(fixture);
    expect(command.result).toEqual({
      outcome: "failed",
      errorCode: "context_extraction_output_invalid",
      retryable: false,
    });
    expect(command.cost.status).toBe("calculated");
    expect(command.inputTokenCount).toBe(10_000);
  });

  it("records a retryable provider failure and asks for another call", async () => {
    const fixture = setup(
      begun(),
      { outcome: "failed", errorCode: "provider_unavailable", retryable: true },
      { outcome: "retry" },
    );
    const result = await run(fixture);
    expect(result).toEqual({
      outcome: "retryable_failure",
      factsReturned: 0,
      factsKept: 0,
    });
    const command = recorded(fixture);
    expect(command.result).toEqual({
      outcome: "failed",
      errorCode: "provider_unavailable",
      retryable: true,
    });
    expect(command.cost).toEqual({ status: "unknown" });
    expect(command.usageMeasurementStatus).toBe("unknown");
    expect(command.inputTokenCount + command.outputTokenCount).toBe(0);
  });

  it("records a failure that cannot be retried as a failed window", async () => {
    const fixture = setup(
      begun(),
      { outcome: "failed", errorCode: "provider_refused", retryable: false },
      { outcome: "failed" },
    );
    expect((await run(fixture)).outcome).toBe("failed");
  });

  it("treats a thrown error as a retryable unknown failure", async () => {
    const fixture = setup(
      begun(),
      new Error("socket closed with a synthetic body"),
      {
        outcome: "retry",
      },
    );
    const result = await run(fixture);
    expect(result.outcome).toBe("retryable_failure");
    expect(recorded(fixture).result).toEqual({
      outcome: "failed",
      errorCode: "provider_unknown_failure",
      retryable: true,
    });
    expect(JSON.stringify(result)).not.toContain("socket");
  });

  it("records an unknown usage with no tokens and no price", async () => {
    const fixture = setup(
      begun(),
      succeeded([], { usage: null, providerResponseId: null }),
    );
    await run(fixture);
    const command = recorded(fixture);
    expect(command.usageMeasurementStatus).toBe("unknown");
    expect(command.inputTokenCount + command.outputTokenCount).toBe(0);
    expect(command.cost).toEqual({ status: "unknown" });
    expect(command.providerResponseId).toBeNull();
  });

  it("drops a provider response id the door would refuse", async () => {
    const fixture = setup(
      begun(),
      succeeded([], { providerResponseId: " padded " }),
    );
    await run(fixture);
    expect(recorded(fixture).providerResponseId).toBeNull();
  });

  it("passes the item text only under keys that say it is untrusted", async () => {
    const fixture = setup(begun(), succeeded([]));
    await run(fixture);
    expect(fixture.extract).toHaveBeenCalledTimes(1);
    const request = fixture.extract.mock.calls[0]![0];
    expect(request).toMatchObject({
      model: "gpt-5.6-luna",
      reasoningEffort: "low",
      promptTemplate: "Reviewed template text.",
      schemaVersion: 1,
    });
    expect(Object.keys(request.input).sort()).toEqual([
      "itemScope",
      "roles",
      "sections",
      "untrustedItem",
    ]);
    expect(Object.keys(request.input.untrustedItem).sort()).toEqual([
      "kind",
      "segments",
      "title",
    ]);
    expect(request.input.roles).toEqual([
      { ref: "role_1", untrustedTitle: roleTitle },
      { ref: "role_2", untrustedTitle: "Staff Designer" },
    ]);
    const outside = JSON.stringify({
      ...request.input,
      untrustedItem: null,
      roles: null,
    });
    for (const text of [
      segmentOne,
      segmentTwo,
      segmentThree,
      titleText,
      roleTitle,
    ])
      expect(outside).not.toContain(text);
    expect(JSON.stringify(request.promptTemplate)).not.toContain(segmentOne);
    expect(request.input.sections.company).toContain("what_they_do");
    expect(request.input.sections.role).toContain("must_have");
  });

  it("returns no text, whatever the window held", async () => {
    const fixture = setup(
      begun(),
      succeeded([
        fact({
          statement: "They sell freight software to mid-size logistics firms.",
        }),
      ]),
      { outcome: "recorded", factsReturned: 1, factsKept: 1 },
    );
    const result = await run(fixture);
    const serialized = JSON.stringify(result);
    for (const text of [
      segmentOne,
      segmentTwo,
      titleText,
      roleTitle,
      "freight",
    ])
      expect(serialized).not.toContain(text);
    expect(Object.keys(result).sort()).toEqual([
      "factsKept",
      "factsReturned",
      "outcome",
    ]);
  });

  it.each([
    [{ outcome: "stale" }, "stale"],
    [{ outcome: "item_unavailable" }, "item_unavailable"],
    [{ outcome: "failed" }, "failed"],
    [{ outcome: "spend_ceiling_reached" }, "spend_ceiling_reached"],
    [{ outcome: "not_found" }, "not_found"],
    [{ outcome: "invalid_request" }, "stale"],
  ] as const)(
    "does not call the model when the window answers %j",
    async (answer, outcome) => {
      const fixture = setup(answer, succeeded([]));
      const result = await run(fixture);
      expect(result.outcome).toBe(outcome);
      expect(fixture.extract).not.toHaveBeenCalled();
      expect(fixture.port.recordContextExtractionWindow).not.toHaveBeenCalled();
    },
  );

  it("answers an already recorded window with its counts and no call", async () => {
    const fixture = setup(
      { outcome: "already_recorded", factsReturned: 4, factsKept: 3 },
      succeeded([]),
    );
    expect(await run(fixture)).toEqual({
      outcome: "already_recorded",
      factsReturned: 4,
      factsKept: 3,
    });
    expect(fixture.extract).not.toHaveBeenCalled();
  });

  it.each([
    [{ outcome: "stale" }, "stale"],
    [{ outcome: "item_unavailable" }, "item_unavailable"],
    [{ outcome: "failed" }, "failed"],
    [{ outcome: "not_found" }, "not_found"],
    [{ outcome: "invalid_request" }, "stale"],
    [
      { outcome: "already_recorded", factsReturned: 2, factsKept: 1 },
      "already_recorded",
    ],
  ] as const)("maps the record answer %j", async (answer, outcome) => {
    const fixture = setup(begun(), succeeded([]), answer);
    expect((await run(fixture)).outcome).toBe(outcome);
  });

  it("refuses a malformed window command before any door", async () => {
    const fixture = setup(begun(), succeeded([]));
    for (const windowNumber of [0, 31, 1.5, "1", null])
      expect((await run(fixture, windowNumber)).outcome).toBe("not_found");
    expect(
      (
        await runContextExtractionWindow(fixture.port, fixture.extractor, {
          extractionId: "not-a-uuid",
          workflowRunId: runId,
          windowNumber: 1,
        })
      ).outcome,
    ).toBe("not_found");
    expect(fixture.port.beginContextExtractionWindow).not.toHaveBeenCalled();
  });
});

describe("the other commands", () => {
  it("start refuses a malformed command and otherwise passes the ids through", async () => {
    const start =
      vi.fn<ContextItemExtractionPort["startContextItemExtraction"]>();
    start.mockResolvedValue({
      outcome: "claimed",
      extractionId,
      attemptNumber: 1,
      windowCount: 2,
    });
    const valid = {
      itemId,
      outboxEventId: eventId,
      workflowRunId: runId,
      correlationId,
    };
    for (const bad of [
      { ...valid, itemId: "x" },
      { ...valid, outboxEventId: null },
      { ...valid, workflowRunId: " run" },
      { ...valid, workflowRunId: "" },
      { ...valid, workflowRunId: "r".repeat(256) },
      { ...valid, correlationId: 1 },
    ])
      expect(
        await startContextItemExtraction(
          { startContextItemExtraction: start },
          bad,
        ),
      ).toEqual({ outcome: "invalid_request" });
    expect(start).not.toHaveBeenCalled();
    expect(
      await startContextItemExtraction(
        { startContextItemExtraction: start },
        valid,
      ),
    ).toEqual({
      outcome: "claimed",
      extractionId,
      attemptNumber: 1,
      windowCount: 2,
    });
    expect(start).toHaveBeenCalledWith(valid);
  });

  it("complete refuses a malformed command and otherwise passes the ids through", async () => {
    const complete =
      vi.fn<ContextItemExtractionPort["completeContextItemExtraction"]>();
    complete.mockResolvedValue({
      outcome: "extracted",
      factsReturned: 4,
      factsKept: 3,
      buildRequestCount: 2,
    });
    const port = { completeContextItemExtraction: complete };
    expect(
      await completeContextItemExtraction(port, {
        extractionId: "x",
        workflowRunId: runId,
        correlationId,
      }),
    ).toEqual({ outcome: "invalid_request" });
    expect(
      await completeContextItemExtraction(port, {
        extractionId,
        workflowRunId: runId,
        correlationId,
      }),
    ).toMatchObject({ outcome: "extracted", buildRequestCount: 2 });
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("dead-letter refuses a malformed command and otherwise passes the ids through", async () => {
    const dead =
      vi.fn<ContextItemExtractionPort["deadLetterContextItemExtraction"]>();
    dead.mockResolvedValue({ outcome: "dead_lettered", extractionId });
    const port = { deadLetterContextItemExtraction: dead };
    expect(
      await deadLetterContextItemExtraction(port, {
        itemId: "x",
        workflowRunId: runId,
      }),
    ).toEqual({ outcome: "invalid_request" });
    expect(
      await deadLetterContextItemExtraction(port, {
        itemId,
        workflowRunId: "",
      }),
    ).toEqual({ outcome: "invalid_request" });
    expect(
      await deadLetterContextItemExtraction(port, {
        itemId,
        workflowRunId: runId,
      }),
    ).toEqual({ outcome: "dead_lettered", extractionId });
    expect(dead).toHaveBeenCalledWith({ itemId, workflowRunId: runId });
  });

  it("requeue bounds the limit to the door's own", async () => {
    const requeue =
      vi.fn<ContextItemExtractionPort["requeueContextItemExtractions"]>();
    requeue.mockResolvedValue({
      outcome: "requeued",
      queuedCount: 1,
      redispatchedCount: 2,
      hasMore: false,
    });
    const port = { requeueContextItemExtractions: requeue };
    for (const limit of [0, 101, 1.5, "10", null, Number.NaN])
      expect(
        await requeueContextItemExtractions(port, { limit, correlationId }),
      ).toEqual({
        outcome: "invalid_request",
      });
    expect(
      await requeueContextItemExtractions(port, {
        limit: 10,
        correlationId: "x",
      }),
    ).toEqual({ outcome: "invalid_request" });
    expect(requeue).not.toHaveBeenCalled();
    for (const limit of [1, 100])
      expect(
        await requeueContextItemExtractions(port, { limit, correlationId }),
      ).toMatchObject({
        outcome: "requeued",
      });
    expect(requeue).toHaveBeenCalledTimes(2);
  });

  it("retry checks the Member and the ids before the door", async () => {
    const retry =
      vi.fn<ContextItemExtractionPort["retryContextItemExtraction"]>();
    retry.mockResolvedValue({
      outcome: "queued",
      itemId,
      extractionId,
      attemptNumber: 2,
      outboxEventId: eventId,
    });
    const port = { retryContextItemExtraction: retry };
    for (const bad of [
      { actor: { ...actor, actorMemberId: "x" }, itemId, correlationId },
      { actor: { ...actor, actorAuthUserId: "" }, itemId, correlationId },
      { actor, itemId: "x", correlationId },
      { actor, itemId, correlationId: null },
    ])
      expect(await retryContextItemExtractionForMember(port, bad)).toEqual({
        outcome: "invalid_request",
      });
    expect(retry).not.toHaveBeenCalled();
    expect(
      await retryContextItemExtractionForMember(port, {
        actor,
        itemId,
        correlationId,
      }),
    ).toMatchObject({ outcome: "queued", attemptNumber: 2 });
    expect(retry).toHaveBeenCalledWith(actor, { itemId, correlationId });
  });
});
