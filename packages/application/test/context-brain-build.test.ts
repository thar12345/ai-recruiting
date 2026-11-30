import { describe, expect, it, vi } from "vitest";

import {
  claimContextBrainBuild,
  composeContextBrain,
  deadLetterContextBrainBuild,
  queueContextBrainBuildForTrigger,
  queueDueContextBrainBuilds,
  requestContextBrainBuildForMember,
  type BeginContextBrainCompositionPortResult,
  type CompanyContextBrainComposerInput,
  type ContextBrainBuildPort,
  type ContextBrainComposerInput,
  type ContextBrainComposerOutcome,
  type ContextBrainComposerPort,
  type SettleContextBrainBuildCommand,
} from "../src/context-brain-build.ts";
import type { ContextBrainVersionDocument } from "../src/context-brain.ts";

const buildId = "11111111-1111-4111-8111-111111111111";
const companyId = "22222222-2222-4222-8222-222222222222";
const recordId = "33333333-3333-4333-8333-333333333333";
const eventId = "44444444-4444-4444-8444-444444444444";
const correlationId = "55555555-5555-4555-8555-555555555555";
const itemOne = "66666666-6666-4666-8666-666666666666";
const runOne = "88888888-8888-4888-8888-888888888881";
const runTwo = "88888888-8888-4888-8888-888888888882";
const memberId = "99999999-9999-4999-8999-999999999999";
const actor = {
  actorMemberId: memberId,
  actorAuthUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};
const workflowRunId = "run-1";
const clock = { now: () => new Date("2026-11-29T12:00:00.000Z") };

const fundingFactText = "Northwind closed a Series C in March 2026.";
const productFactText = "Northwind sells freight software to carriers.";
const fundingQuote = "Northwind closed its Series C in March 2026.";
const productQuote = "Northwind sells freight software to carriers.";
const webFundingText = "Northwind raised a Series B in 2025.";
const webCompetitorText = "Northwind competes with Contoso Freight.";

const usage = {
  inputTokens: 20_000,
  cachedInputTokens: 0,
  outputTokens: 2_000,
  reasoningTokens: 500,
  webSearchCalls: 0,
};

type CompanyBegun = Extract<
  BeginContextBrainCompositionPortResult,
  { outcome: "begun"; scope?: undefined }
>;

function companyInput(
  input: ContextBrainComposerInput,
): CompanyContextBrainComposerInput {
  if (input.scope !== "company") throw new Error("expected a Company input");
  return input;
}

function begun(overrides: Partial<CompanyBegun> = {}): CompanyBegun {
  return {
    outcome: "begun",
    lockVersion: 0,
    path: "single",
    runs: [{ aiRunId: runOne, sectionKey: null }],
    prompt: {
      versionId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      model: "gpt-5.6-luna",
      reasoningEffort: "medium",
      template: "Reviewed template text.",
      outputSchema: { type: "object" },
    },
    facts: [
      {
        id: "cccccccc-cccc-4ccc-8ccc-cccccccccc01",
        sectionKey: "stage_and_funding",
        subject: "organisation",
        statement: fundingFactText,
        itemId: itemOne,
        itemKind: "note",
        sourceGroup: "member_paste",
        datedOn: "2026-04-01",
        quotes: [{ segmentPosition: 1, quote: fundingQuote }],
      },
      {
        id: "cccccccc-cccc-4ccc-8ccc-cccccccccc02",
        sectionKey: "what_they_do",
        subject: "organisation",
        statement: productFactText,
        itemId: itemOne,
        itemKind: "note",
        sourceGroup: "member_paste",
        datedOn: "2026-04-01",
        quotes: [{ segmentPosition: 2, quote: productQuote }],
      },
    ],
    webItems: [
      {
        id: "dddddddd-dddd-4ddd-8ddd-dddddddddd01",
        sectionKey: "stage_and_funding",
        text: webFundingText,
        publishedOn: "2025-05-01",
        sources: [
          {
            url: "https://news.example.com/northwind-series-b",
            title: "Northwind raises a Series B",
            publisher: "news.example.com",
          },
        ],
      },
      {
        id: "dddddddd-dddd-4ddd-8ddd-dddddddddd02",
        sectionKey: "competitors",
        text: webCompetitorText,
        publishedOn: null,
        sources: [
          {
            url: "https://example.org/contoso",
            title: "Contoso Freight",
            publisher: null,
          },
        ],
      },
    ],
    previousVersion: null,
    segments: [
      { contextItemId: itemOne, segmentPosition: 1, text: fundingQuote },
      { contextItemId: itemOne, segmentPosition: 2, text: productQuote },
    ],
    ...overrides,
  };
}

function proposal(
  sections: readonly {
    section: string;
    items: readonly Record<string, unknown>[];
  }[],
  conflicts: readonly Record<string, unknown>[] = [],
) {
  return {
    sections: sections.map((section) => ({
      section: section.section,
      coverage: section.items.length > 0 ? "covered" : "not_covered",
      items: section.items.map((item) => ({
        factRefs: [],
        webRefs: [],
        previousRef: null,
        contradictsPrevious: false,
        ...item,
      })),
    })),
    conflicts,
  };
}

function succeeded(
  output: unknown,
  overrides: Partial<
    Extract<ContextBrainComposerOutcome, { outcome: "succeeded" }>
  > = {},
): ContextBrainComposerOutcome {
  return {
    outcome: "succeeded",
    output,
    inputTokenCount: 20_000,
    outputTokenCount: 2_000,
    usage,
    providerResponseId: "resp_synthetic_1",
    ...overrides,
  };
}

function setup(
  begin: BeginContextBrainCompositionPortResult,
  composed:
    | ContextBrainComposerOutcome
    | Error
    | readonly (ContextBrainComposerOutcome | Error)[],
  settle: Awaited<
    ReturnType<ContextBrainBuildPort["settleContextBrainBuild"]>
  > = {
    outcome: "published",
    versionId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    versionNumber: 1,
  },
) {
  const port = {
    beginContextBrainComposition:
      vi.fn<ContextBrainBuildPort["beginContextBrainComposition"]>(),
    settleContextBrainBuild:
      vi.fn<ContextBrainBuildPort["settleContextBrainBuild"]>(),
  };
  port.beginContextBrainComposition.mockResolvedValue(begin);
  port.settleContextBrainBuild.mockResolvedValue(settle);
  const compose = vi.fn<ContextBrainComposerPort["compose"]>();
  const sequence = Array.isArray(composed) ? composed : [composed];
  sequence.forEach((entry, index) => {
    const last = index === sequence.length - 1;
    const call = (value: ContextBrainComposerOutcome | Error) =>
      value instanceof Error
        ? compose.mockRejectedValueOnce(value)
        : compose.mockResolvedValueOnce(value);
    call(entry);
    if (last) {
      if (entry instanceof Error) compose.mockRejectedValue(entry);
      else compose.mockResolvedValue(entry);
    }
  });
  return {
    port,
    compose,
    composer: { compose } satisfies ContextBrainComposerPort,
  };
}

function run(fixture: ReturnType<typeof setup>, overrides = {}) {
  return composeContextBrain(
    fixture.port,
    fixture.composer,
    { buildId, workflowRunId, correlationId, ...overrides },
    clock,
  );
}

function settled(
  fixture: ReturnType<typeof setup>,
): SettleContextBrainBuildCommand {
  expect(fixture.port.settleContextBrainBuild).toHaveBeenCalledTimes(1);
  return fixture.port.settleContextBrainBuild.mock.calls[0]![0];
}

function composedItems(command: SettleContextBrainBuildCommand) {
  expect(command.result.outcome).toBe("composed");
  if (command.result.outcome !== "composed") throw new Error("not composed");
  return command.result;
}

describe("the build commands", () => {
  it("queue a build only for a well-formed trigger", async () => {
    const port = {
      queueContextBrainBuildForTrigger: vi
        .fn<ContextBrainBuildPort["queueContextBrainBuildForTrigger"]>()
        .mockResolvedValue({ outcome: "queued", buildId }),
    };
    const good = {
      companyId,
      roleId: null,
      trigger: "extraction_finished",
      recordId,
      outboxEventId: eventId,
      correlationId,
    };
    await expect(queueContextBrainBuildForTrigger(port, good)).resolves.toEqual(
      { outcome: "queued", buildId },
    );
    expect(port.queueContextBrainBuildForTrigger).toHaveBeenCalledWith(good);
    for (const bad of [
      { companyId: "x" },
      { roleId: "x" },
      { trigger: "rebuild" },
      { trigger: null },
      { recordId: null },
      { outboxEventId: "x" },
      { correlationId: "x" },
    ]) {
      await expect(
        queueContextBrainBuildForTrigger(port, { ...good, ...bad }),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    expect(port.queueContextBrainBuildForTrigger).toHaveBeenCalledTimes(1);
  });

  it("claim, dead-letter and sweep only with valid ids, a bounded limit and a run id", async () => {
    const port = {
      claimContextBrainBuild: vi
        .fn<ContextBrainBuildPort["claimContextBrainBuild"]>()
        .mockResolvedValue({ outcome: "claimed", buildId }),
      deadLetterContextBrainBuild: vi
        .fn<ContextBrainBuildPort["deadLetterContextBrainBuild"]>()
        .mockResolvedValue({ outcome: "dead_lettered", buildId }),
      queueDueContextBrainBuilds: vi
        .fn<ContextBrainBuildPort["queueDueContextBrainBuilds"]>()
        .mockResolvedValue({
          outcome: "queued",
          queuedCount: 1,
          redispatchedCount: 0,
          expiredCount: 0,
          hasMore: false,
        }),
    };
    await expect(
      claimContextBrainBuild(port, { buildId, workflowRunId }),
    ).resolves.toEqual({ outcome: "claimed", buildId });
    for (const bad of [
      { buildId: "x", workflowRunId },
      { buildId, workflowRunId: "" },
      { buildId, workflowRunId: " run" },
      { buildId, workflowRunId: "r".repeat(256) },
    ])
      await expect(claimContextBrainBuild(port, bad)).resolves.toEqual({
        outcome: "invalid_request",
      });
    await expect(
      deadLetterContextBrainBuild(port, {
        outboxEventId: eventId,
        workflowRunId,
      }),
    ).resolves.toEqual({ outcome: "dead_lettered", buildId });
    await expect(
      deadLetterContextBrainBuild(port, {
        outboxEventId: "x",
        workflowRunId,
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    await expect(
      queueDueContextBrainBuilds(port, { limit: 25, correlationId }),
    ).resolves.toMatchObject({ outcome: "queued" });
    for (const limit of [0, 26, 1.5, "25", null])
      await expect(
        queueDueContextBrainBuilds(port, { limit, correlationId }),
      ).resolves.toEqual({ outcome: "invalid_request" });
    await expect(
      queueDueContextBrainBuilds(port, { limit: 5, correlationId: "x" }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(port.claimContextBrainBuild).toHaveBeenCalledTimes(1);
    expect(port.deadLetterContextBrainBuild).toHaveBeenCalledTimes(1);
    expect(port.queueDueContextBrainBuilds).toHaveBeenCalledTimes(1);
  });

  it("let a Member ask for a rebuild with valid ids", async () => {
    const port = {
      requestContextBrainBuild: vi
        .fn<ContextBrainBuildPort["requestContextBrainBuild"]>()
        .mockResolvedValue({ outcome: "coalesced", buildId }),
    };
    await expect(
      requestContextBrainBuildForMember(port, {
        actor,
        companyId,
        roleId: null,
        correlationId,
      }),
    ).resolves.toEqual({ outcome: "coalesced", buildId });
    for (const bad of [
      { actor: { ...actor, actorMemberId: "x" } },
      { actor: { ...actor, actorAuthUserId: "x" } },
      { companyId: "x" },
      { roleId: "x" },
      { correlationId: null },
    ])
      await expect(
        requestContextBrainBuildForMember(port, {
          actor,
          companyId,
          roleId: null,
          correlationId,
          ...bad,
        }),
      ).resolves.toEqual({ outcome: "invalid_request" });
    expect(port.requestContextBrainBuild).toHaveBeenCalledTimes(1);
  });
});

describe("composeContextBrain", () => {
  it("builds evidence from client facts and web research, and settles the call priced", async () => {
    const fixture = setup(
      begun(),
      succeeded(
        proposal([
          {
            section: "stage_and_funding",
            items: [
              { text: fundingFactText, factRefs: ["f1"], webRefs: ["w1"] },
            ],
          },
          {
            section: "what_they_do",
            items: [{ text: productFactText, factRefs: ["f2"] }],
          },
          {
            section: "competitors",
            items: [{ text: webCompetitorText, webRefs: ["w2"] }],
          },
        ]),
      ),
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      outcome: "published",
      versionNumber: 1,
      path: "single",
      callCount: 1,
      factCount: 2,
      webItemCount: 2,
      keptItemCount: 3,
      droppedItemCount: 0,
      refusedItemCount: 0,
      conflictCount: 0,
      errorCode: null,
    });
    const command = settled(fixture);
    expect(command).toMatchObject({ buildId, workflowRunId, correlationId });
    expect(command.runs).toEqual([
      {
        aiRunId: runOne,
        outcome: "succeeded",
        errorCode: null,
        inputTokenCount: 20_000,
        outputTokenCount: 2_000,
        usageMeasurementStatus: "reported",
        providerResponseId: "resp_synthetic_1",
        cost: expect.objectContaining({ status: "calculated" }),
      },
    ]);
    const composed = composedItems(command);
    expect(composed.counts).toEqual({
      proposed: 3,
      kept: 3,
      dropped: 0,
      refused: 0,
      conflicts: 0,
    });
    expect(composed.sections?.map((entry) => entry.coverage)).toEqual([
      "covered",
      "not_covered",
      "covered",
      "not_covered",
      "covered",
      "not_covered",
      "not_covered",
      "not_covered",
    ]);
    const funding = composed.items!.find(
      (item) => item.sectionKey === "stage_and_funding",
    )!;
    expect(funding.origin).toBe("composed");
    expect(funding.evidence.map((row) => row.kind)).toEqual([
      "context_segment",
      "web_source",
    ]);
    expect(funding.evidence[0]).toMatchObject({
      contextItemId: itemOne,
      segmentPosition: 1,
      quote: fundingQuote,
    });
    expect(funding.evidence[1]).toMatchObject({
      webUrl: "https://news.example.com/northwind-series-b",
      webPublisher: "news.example.com",
    });
    const competitor = composed.items!.find(
      (item) => item.sectionKey === "competitors",
    )!;
    expect(competitor.evidence[0]).toMatchObject({
      webPublisher: "example.org",
    });
  });

  it("builds from web research alone when there are no client facts", async () => {
    const fixture = setup(
      begun({ facts: [], segments: [] }),
      succeeded(
        proposal([
          {
            section: "stage_and_funding",
            items: [{ text: webFundingText, webRefs: ["w1"] }],
          },
        ]),
      ),
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      outcome: "published",
      factCount: 0,
      webItemCount: 2,
      keptItemCount: 1,
    });
    const composed = composedItems(settled(fixture));
    expect(composed.items![0]!.evidence.map((row) => row.kind)).toEqual([
      "web_source",
    ]);
    const input = companyInput(fixture.compose.mock.calls[0]![0].input);
    expect(input.untrustedClientFacts).toEqual([]);
  });

  it("lets the client win a conflict and counts one the rules cannot settle", async () => {
    const fixture = setup(
      begun({
        facts: [
          {
            ...begun().facts[0]!,
            datedOn: "2024-01-15",
          },
        ],
        webItems: [
          {
            id: "dddddddd-dddd-4ddd-8ddd-dddddddddd01",
            sectionKey: "stage_and_funding",
            text: webFundingText,
            publishedOn: "2026-02-01",
            sources: [
              {
                url: "https://news.example.com/northwind-series-b",
                title: "Northwind raises a Series B",
                publisher: "news.example.com",
              },
            ],
          },
        ],
      }),
      succeeded(
        proposal(
          [
            {
              section: "stage_and_funding",
              items: [
                { text: fundingFactText, factRefs: ["f1"] },
                { text: webFundingText, webRefs: ["w1"] },
              ],
            },
          ],
          [{ section: "stage_and_funding", refs: ["f1", "w1"] }],
        ),
      ),
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      outcome: "published",
      keptItemCount: 1,
      droppedItemCount: 1,
      conflictCount: 1,
    });
    const composed = composedItems(settled(fixture));
    expect(composed.items!.map((item) => item.text)).toEqual([fundingFactText]);
    expect(composed.counts).toEqual({
      proposed: 2,
      kept: 1,
      dropped: 1,
      refused: 0,
      conflicts: 1,
    });
  });

  it("drops an item that cites a reference it was not given", async () => {
    const fixture = setup(
      begun(),
      succeeded(
        proposal([
          {
            section: "what_they_do",
            items: [
              { text: productFactText, factRefs: ["f2"] },
              { text: "A fabricated claim about revenue.", factRefs: ["f99"] },
              { text: "An unsupported claim.", factRefs: [], webRefs: [] },
            ],
          },
        ]),
      ),
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      outcome: "published",
      keptItemCount: 1,
      droppedItemCount: 2,
    });
    const composed = composedItems(settled(fixture));
    expect(composed.items!.map((item) => item.text)).toEqual([productFactText]);
  });

  it("refuses text with an email address or an age and counts it", async () => {
    const fixture = setup(
      begun(),
      succeeded(
        proposal([
          {
            section: "what_they_do",
            items: [
              { text: productFactText, factRefs: ["f2"] },
              {
                text: "Contact the founder at ceo@example.test.",
                factRefs: ["f2"],
              },
              {
                text: "The founder is 45 years old and sells software.",
                factRefs: ["f2"],
              },
            ],
          },
        ]),
      ),
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      keptItemCount: 1,
      refusedItemCount: 2,
    });
  });

  it("settles with nothing kept when every item is dropped, so the build fails and the live version stays", async () => {
    const fixture = setup(
      begun(),
      succeeded(
        proposal([
          {
            section: "what_they_do",
            items: [{ text: "Nothing real.", factRefs: ["f99"] }],
          },
        ]),
      ),
      { outcome: "failed", errorCode: "no_grounded_items" },
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      outcome: "failed",
      errorCode: "no_grounded_items",
      keptItemCount: 0,
      droppedItemCount: 1,
    });
    const composed = composedItems(settled(fixture));
    expect(composed.sections).toBeNull();
    expect(composed.items).toBeNull();
    expect(composed.counts.kept).toBe(0);
  });

  it("carries Member and pinned items into the version and tells the model to leave them", async () => {
    const memberEvidence = {
      position: 1,
      kind: "member_statement",
      contextItemId: null,
      segmentPosition: null,
      quote: null,
      webUrl: null,
      webTitle: null,
      webPublisher: null,
      memberId,
    } as const;
    const previousVersion: ContextBrainVersionDocument = {
      id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      versionNumber: 2,
      source: "member_edit",
      aiRunId: null,
      buildId: null,
      replacesVersionId: null,
      restoredFromVersionId: null,
      createdByMemberId: memberId,
      createdAt: "2026-11-29T10:00:00.000Z",
      withdrawn: false,
      seniorityBand: null,
      sections: [],
      items: [
        {
          id: "00000000-0000-4000-8000-000000000001",
          sectionKey: "founders_and_team",
          position: 1,
          text: "The founders previously ran a haulage firm.",
          origin: "member",
          stableKey: "a".repeat(32),
          pinned: false,
          evidence: [memberEvidence],
        },
        {
          id: "00000000-0000-4000-8000-000000000002",
          sectionKey: "what_they_do",
          position: 1,
          text: "An earlier line about freight software.",
          origin: "composed",
          stableKey: "b".repeat(32),
          pinned: false,
          evidence: [],
        },
        {
          id: "00000000-0000-4000-8000-000000000003",
          sectionKey: "competitors",
          position: 1,
          text: "A pinned competitor line.",
          origin: "composed",
          stableKey: "c".repeat(32),
          pinned: true,
          evidence: [
            {
              position: 1,
              kind: "web_source",
              contextItemId: null,
              segmentPosition: null,
              quote: null,
              webUrl: "https://example.org/contoso",
              webTitle: "Contoso Freight",
              webPublisher: "example.org",
              memberId: null,
            },
          ],
        },
      ],
    };
    const fixture = setup(
      begun({ previousVersion, lockVersion: 4 }),
      succeeded(
        proposal([
          {
            section: "what_they_do",
            items: [
              {
                text: "Reworded, same fact.",
                factRefs: ["f2"],
                previousRef: "p1",
              },
            ],
          },
        ]),
      ),
    );
    const result = await run(fixture);
    expect(result).toMatchObject({ outcome: "published", keptItemCount: 1 });
    const input = fixture.compose.mock.calls[0]![0].input;
    expect(input.untrustedKeptItems).toEqual([
      {
        section: "founders_and_team",
        text: "The founders previously ran a haulage firm.",
      },
      { section: "competitors", text: "A pinned competitor line." },
    ]);
    expect(input.untrustedPreviousItems).toEqual([
      {
        ref: "p1",
        section: "what_they_do",
        text: "An earlier line about freight software.",
      },
    ]);
    const composed = composedItems(settled(fixture));
    expect(
      composed.items!.map(
        (item) => `${item.sectionKey}:${item.origin}:${item.pinned}`,
      ),
    ).toEqual([
      "what_they_do:composed:false",
      "competitors:composed:true",
      "founders_and_team:member:false",
    ]);
    const kept = composed.items!.find(
      (item) => item.sectionKey === "what_they_do",
    )!;
    expect(kept.text).toBe("An earlier line about freight software.");
    expect(kept.stableKey).toBe("b".repeat(32));
    expect(
      composed.items!.find((item) => item.origin === "member"),
    ).toMatchObject({
      text: "The founders previously ran a haulage firm.",
      stableKey: "a".repeat(32),
      evidence: [memberEvidence],
    });
    expect(composed.counts.kept).toBe(1);
  });

  it("calls once per section when the input did not fit one call, and merges the answers", async () => {
    const fixture = setup(
      begun({
        path: "by_section",
        runs: [
          { aiRunId: runOne, sectionKey: "stage_and_funding" },
          { aiRunId: runTwo, sectionKey: "what_they_do" },
        ],
      }),
      [
        succeeded(
          proposal([
            {
              section: "stage_and_funding",
              items: [{ text: fundingFactText, factRefs: ["f1"] }],
            },
          ]),
        ),
        succeeded(
          proposal([
            {
              section: "what_they_do",
              items: [{ text: productFactText, factRefs: ["f2"] }],
            },
          ]),
        ),
      ],
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      outcome: "published",
      path: "by_section",
      callCount: 2,
      keptItemCount: 2,
    });
    expect(fixture.compose).toHaveBeenCalledTimes(2);
    const inputs = fixture.compose.mock.calls.map((call) =>
      companyInput(call[0].input),
    );
    expect(inputs.map((input) => input.sections)).toEqual([
      ["stage_and_funding"],
      ["what_they_do"],
    ]);
    expect(inputs[0]!.untrustedClientFacts.map((fact) => fact.ref)).toEqual([
      "f1",
    ]);
    expect(inputs[1]!.untrustedClientFacts.map((fact) => fact.ref)).toEqual([
      "f2",
    ]);
    expect(inputs[0]!.untrustedWebItems.map((item) => item.ref)).toEqual([
      "w1",
    ]);
    expect(inputs[1]!.untrustedWebItems).toEqual([]);
    const command = settled(fixture);
    expect(command.runs.map((entry) => entry.aiRunId)).toEqual([
      runOne,
      runTwo,
    ]);
    expect(composedItems(command).items).toHaveLength(2);
  });

  it("drops what a section call says about a reference or a section it was never sent", async () => {
    const fixture = setup(
      begun({
        path: "by_section",
        runs: [
          { aiRunId: runOne, sectionKey: "stage_and_funding" },
          { aiRunId: runTwo, sectionKey: "what_they_do" },
        ],
      }),
      [
        succeeded(
          proposal([
            {
              section: "stage_and_funding",
              items: [
                { text: fundingFactText, factRefs: ["f1"] },
                { text: "Borrowed from the other call.", factRefs: ["f2"] },
              ],
            },
            {
              section: "what_they_do",
              items: [{ text: productFactText, factRefs: ["f2"] }],
            },
          ]),
        ),
        succeeded(
          proposal([
            {
              section: "what_they_do",
              items: [{ text: productFactText, factRefs: ["f2"] }],
            },
          ]),
        ),
      ],
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      outcome: "published",
      keptItemCount: 2,
      droppedItemCount: 2,
    });
    const items = composedItems(settled(fixture)).items!;
    expect(items.map((item) => item.text)).toEqual([
      productFactText,
      fundingFactText,
    ]);
  });

  it("settles an answer that is not the contract as a failed call that is not retried", async () => {
    const fixture = setup(
      begun(),
      succeeded({ sections: [], conflicts: [], note: "extra" }),
      {
        outcome: "failed",
        errorCode: "context_brain_composition_output_invalid",
      },
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      outcome: "failed",
      errorCode: "context_brain_composition_output_invalid",
    });
    const command = settled(fixture);
    expect(command.result).toEqual({
      outcome: "failed",
      errorCode: "context_brain_composition_output_invalid",
      retryable: false,
    });
    expect(command.runs[0]).toMatchObject({
      outcome: "failed",
      errorCode: "context_brain_composition_output_invalid",
      inputTokenCount: 20_000,
      cost: { status: "calculated" },
    });
  });

  it("asks for another attempt when every failure can be retried", async () => {
    const fixture = setup(
      begun(),
      { outcome: "failed", errorCode: "provider_timeout", retryable: true },
      { outcome: "retry" },
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      outcome: "retryable_failure",
      errorCode: "provider_timeout",
    });
    const command = settled(fixture);
    expect(command.result).toEqual({
      outcome: "failed",
      errorCode: "provider_timeout",
      retryable: true,
    });
    expect(command.runs[0]).toMatchObject({
      outcome: "failed",
      usageMeasurementStatus: "unknown",
      cost: { status: "unknown" },
    });
  });

  it("settles a thrown error as a retryable unknown failure", async () => {
    const fixture = setup(begun(), new Error("socket closed"), {
      outcome: "retry",
    });
    const result = await run(fixture);
    expect(result).toMatchObject({
      outcome: "retryable_failure",
      errorCode: "provider_unknown_failure",
    });
    expect(settled(fixture).result).toEqual({
      outcome: "failed",
      errorCode: "provider_unknown_failure",
      retryable: true,
    });
  });

  it("does not retry when any failed call cannot be, and still settles the call that worked", async () => {
    const fixture = setup(
      begun({
        path: "by_section",
        runs: [
          { aiRunId: runOne, sectionKey: "stage_and_funding" },
          { aiRunId: runTwo, sectionKey: "what_they_do" },
        ],
      }),
      [
        succeeded(proposal([{ section: "stage_and_funding", items: [] }])),
        { outcome: "failed", errorCode: "provider_refused", retryable: false },
      ],
      { outcome: "failed", errorCode: "provider_refused" },
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      outcome: "failed",
      errorCode: "provider_refused",
    });
    const command = settled(fixture);
    expect(command.result).toEqual({
      outcome: "failed",
      errorCode: "provider_refused",
      retryable: false,
    });
    expect(command.runs.map((entry) => entry.outcome)).toEqual([
      "succeeded",
      "failed",
    ]);
  });

  it("never prices a call whose usage the provider did not report", async () => {
    const fixture = setup(
      begun(),
      succeeded(
        proposal([
          {
            section: "what_they_do",
            items: [{ text: productFactText, factRefs: ["f2"] }],
          },
        ]),
        { usage: null, inputTokenCount: 123, providerResponseId: " bad id " },
      ),
    );
    await run(fixture);
    expect(settled(fixture).runs[0]).toMatchObject({
      inputTokenCount: 0,
      outputTokenCount: 0,
      usageMeasurementStatus: "unknown",
      providerResponseId: null,
      cost: { status: "unknown" },
    });
  });

  it("maps the other answers of the begin door without calling the model", async () => {
    for (const [begin, expected] of [
      [
        { outcome: "unchanged", versionId: eventId, versionNumber: 3 },
        { outcome: "unchanged", versionNumber: 3 },
      ],
      [{ outcome: "nothing_to_build" }, { outcome: "nothing_to_build" }],
      [
        { outcome: "failed", errorCode: "spend_ceiling_reached" },
        { outcome: "failed", errorCode: "spend_ceiling_reached" },
      ],
      [{ outcome: "stale" }, { outcome: "stale" }],
      [{ outcome: "invalid_request" }, { outcome: "stale" }],
      [{ outcome: "not_found" }, { outcome: "not_found" }],
    ] as const) {
      const fixture = setup(
        begin as BeginContextBrainCompositionPortResult,
        succeeded({}),
      );
      await expect(run(fixture)).resolves.toMatchObject(expected);
      expect(fixture.compose).not.toHaveBeenCalled();
      expect(fixture.port.settleContextBrainBuild).not.toHaveBeenCalled();
    }
  });

  it("settles the same calls as a failure when the settle door refuses what was composed", async () => {
    const answer = succeeded(
      proposal([
        {
          section: "what_they_do",
          items: [{ text: productFactText, factRefs: ["f2"] }],
        },
      ]),
    );
    const fixture = setup(begun(), answer, { outcome: "invalid_request" });
    fixture.port.settleContextBrainBuild
      .mockResolvedValueOnce({ outcome: "invalid_request" })
      .mockResolvedValueOnce({
        outcome: "failed",
        errorCode: "context_brain_composition_output_invalid",
      });
    await expect(run(fixture)).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "context_brain_composition_output_invalid",
    });
    expect(fixture.port.settleContextBrainBuild).toHaveBeenCalledTimes(2);
    const [first, second] = fixture.port.settleContextBrainBuild.mock.calls.map(
      (call) => call[0],
    );
    expect(first!.result.outcome).toBe("composed");
    expect(second!.result).toEqual({
      outcome: "failed",
      errorCode: "context_brain_composition_output_invalid",
      retryable: false,
    });
    expect(second!.runs).toEqual(first!.runs);

    const refused = setup(begun(), answer, { outcome: "invalid_request" });
    await expect(run(refused)).resolves.toMatchObject({ outcome: "stale" });
    expect(refused.port.settleContextBrainBuild).toHaveBeenCalledTimes(2);
  });

  it("returns the outcome the settle door gave when the build moved on", async () => {
    for (const [settle, expected] of [
      [{ outcome: "superseded" }, "superseded"],
      [{ outcome: "stale" }, "stale"],
      [
        { outcome: "unchanged", versionId: eventId, versionNumber: 2 },
        "unchanged",
      ],
      [{ outcome: "failed", errorCode: "version_refused" }, "failed"],
    ] as const) {
      const fixture = setup(
        begun(),
        succeeded(
          proposal([
            {
              section: "what_they_do",
              items: [{ text: productFactText, factRefs: ["f2"] }],
            },
          ]),
        ),
        settle,
      );
      await expect(run(fixture)).resolves.toMatchObject({ outcome: expected });
    }
  });

  it("refuses ids and run ids that are not well formed before calling anything", async () => {
    const fixture = setup(begun(), succeeded({}));
    for (const bad of [
      { buildId: "x" },
      { workflowRunId: "" },
      { workflowRunId: " run" },
      { correlationId: null },
    ])
      await expect(run(fixture, bad)).resolves.toMatchObject({
        outcome: "not_found",
      });
    expect(fixture.port.beginContextBrainComposition).not.toHaveBeenCalled();
  });

  it("sends facts, web text and earlier items to the model only under untrusted keys, and returns no text", async () => {
    const fixture = setup(
      begun(),
      succeeded(
        proposal([
          {
            section: "what_they_do",
            items: [{ text: productFactText, factRefs: ["f2"] }],
          },
        ]),
      ),
    );
    const result = await run(fixture);
    const request = fixture.compose.mock.calls[0]![0];
    const input = companyInput(request.input);
    expect(request).toMatchObject({
      model: "gpt-5.6-luna",
      reasoningEffort: "medium",
      promptTemplate: "Reviewed template text.",
      schemaVersion: 1,
    });
    expect(Object.keys(request.input).sort()).toEqual([
      "scope",
      "sections",
      "untrustedClientFacts",
      "untrustedKeptItems",
      "untrustedPreviousItems",
      "untrustedWebItems",
    ]);
    expect(input.untrustedClientFacts[0]).toEqual({
      ref: "f1",
      section: "stage_and_funding",
      statement: fundingFactText,
      source: { kind: "note", group: "member_paste", datedOn: "2026-04-01" },
    });
    expect(input.untrustedWebItems[1]).toEqual({
      ref: "w2",
      section: "competitors",
      text: webCompetitorText,
      publishedOn: null,
      publishers: [],
    });
    const everythingElse = JSON.stringify({
      scope: request.input.scope,
      sections: request.input.sections,
      result,
    });
    for (const text of [
      fundingFactText,
      productFactText,
      webFundingText,
      webCompetitorText,
      fundingQuote,
    ])
      expect(everythingElse).not.toContain(text);
    expect(Object.keys(result).sort()).toEqual([
      "callCount",
      "conflictCount",
      "droppedItemCount",
      "errorCode",
      "factCount",
      "keptItemCount",
      "outcome",
      "path",
      "refusedItemCount",
      "scope",
      "seniorityBandProposed",
      "versionNumber",
      "webItemCount",
    ]);
    expect(result).toMatchObject({
      scope: "company",
      seniorityBandProposed: null,
    });
  });
});

type RoleBegun = Extract<
  BeginContextBrainCompositionPortResult,
  { outcome: "begun"; scope: "role" }
>;

const jobDescriptionItem = "66666666-6666-4666-8666-666666666601";
const transcriptItem = "66666666-6666-4666-8666-666666666602";
const sellingPointText = "Remote-first with a four-day working week.";
const yearsRequiredText = "Six or more years of experience.";
const yearsFineText = "Four or more years of experience.";
const salaryText = "£95,000 to £115,000 a year.";
const seniorityText = "A senior hire with four to ten years of experience.";
const kubernetesText = "Experience running Kubernetes in production.";

function roleFact(
  index: number,
  sectionKey: RoleBegun["facts"][number]["sectionKey"],
  statement: string,
  quote: string,
  overrides: Partial<RoleBegun["facts"][number]> = {},
): RoleBegun["facts"][number] {
  return {
    id: `cccccccc-cccc-4ccc-8ccc-cccccccccc0${index}`,
    sectionKey,
    subject: "organisation",
    statement,
    itemId: jobDescriptionItem,
    itemKind: "job_description",
    sourceGroup: "role_intake",
    datedOn: "2026-08-01",
    quotes: [{ segmentPosition: index, quote }],
    ...overrides,
  };
}

const transcriptOverrides = {
  itemId: transcriptItem,
  itemKind: "meeting_transcript",
  datedOn: "2026-10-05",
} as const;

function roleBegun(overrides: Partial<RoleBegun> = {}): RoleBegun {
  return {
    outcome: "begun",
    scope: "role",
    lockVersion: 0,
    path: "single",
    runs: [{ aiRunId: runOne, sectionKey: null }],
    prompt: {
      versionId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3",
      model: "gpt-5.6-luna",
      reasoningEffort: "medium",
      template: "Reviewed Role template text.",
      outputSchema: { type: "object" },
    },
    facts: [
      roleFact(
        1,
        "must_have",
        "The role requires six or more years of experience.",
        "You have 6+ years of experience.",
      ),
      roleFact(
        2,
        "must_have",
        "Four or more years is fine.",
        "Four plus years is fine for us.",
        transcriptOverrides,
      ),
      roleFact(
        3,
        "salary_band",
        "Salary is £95,000–£115,000.",
        "Salary: £95,000–£115,000.",
      ),
      roleFact(
        4,
        "seniority",
        "A senior hire with four to ten years of experience.",
        "We want someone senior, four to ten years in.",
        transcriptOverrides,
      ),
      roleFact(
        5,
        "nice_to_have",
        "Kubernetes experience is expected.",
        "Ideally you have run Kubernetes in production.",
      ),
    ],
    sellingPoints: [{ text: sellingPointText }],
    previousVersion: null,
    segments: [
      {
        contextItemId: jobDescriptionItem,
        segmentPosition: 1,
        text: "You have 6+ years of experience.",
      },
      {
        contextItemId: transcriptItem,
        segmentPosition: 2,
        text: "Four plus years is fine for us.",
      },
      {
        contextItemId: jobDescriptionItem,
        segmentPosition: 3,
        text: "Salary: £95,000–£115,000.",
      },
      {
        contextItemId: transcriptItem,
        segmentPosition: 4,
        text: "We want someone senior, four to ten years in.",
      },
      {
        contextItemId: jobDescriptionItem,
        segmentPosition: 5,
        text: "Ideally you have run Kubernetes in production.",
      },
    ],
    ...overrides,
  };
}

function roleOutput(
  sections: readonly {
    section: string;
    items: readonly Record<string, unknown>[];
  }[],
  extra: Readonly<{
    conflicts?: readonly Record<string, unknown>[];
    seniorityBand?: Record<string, unknown> | null;
  }> = {},
) {
  return {
    sections: sections.map((section) => ({
      section: section.section,
      coverage: section.items.length > 0 ? "covered" : "not_covered",
      items: section.items.map((item) => ({
        factRefs: ["f1"],
        previousRef: null,
        contradictsPrevious: false,
        ...item,
      })),
    })),
    conflicts: extra.conflicts ?? [],
    seniorityBand: extra.seniorityBand ?? null,
  };
}

const supportedBand = {
  levelMin: "senior",
  levelMax: "lead",
  yearsMin: 4,
  yearsMax: 10,
  factRefs: ["f4"],
};

function roleInput(input: ContextBrainComposerInput) {
  if (input.scope !== "role") throw new Error("expected a Role input");
  return input;
}

function placed(command: SettleContextBrainBuildCommand) {
  const result = composedItems(command);
  return {
    result,
    items: (result.items ?? []).map((item) => ({
      section: item.sectionKey,
      text: item.text,
      origin: item.origin,
    })),
  };
}

describe("composeContextBrain for a Role", () => {
  it("builds from a transcript and a job description, lets the transcript win, and settles the band", async () => {
    const fixture = setup(
      roleBegun(),
      succeeded(
        roleOutput(
          [
            {
              section: "must_have",
              items: [
                { text: yearsRequiredText, factRefs: ["f1"] },
                { text: yearsFineText, factRefs: ["f2"] },
              ],
            },
            {
              section: "salary_band",
              items: [{ text: salaryText, factRefs: ["f3"] }],
            },
            {
              section: "seniority",
              items: [{ text: seniorityText, factRefs: ["f4"] }],
            },
          ],
          {
            conflicts: [{ section: "must_have", refs: ["f1", "f2"] }],
            seniorityBand: supportedBand,
          },
        ),
      ),
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      outcome: "published",
      scope: "role",
      path: "single",
      callCount: 1,
      factCount: 5,
      keptItemCount: 3,
      droppedItemCount: 1,
      refusedItemCount: 0,
      conflictCount: 0,
      seniorityBandProposed: true,
    });
    const { result: composed, items } = placed(settled(fixture));
    expect(items).toEqual([
      { section: "must_have", text: yearsFineText, origin: "composed" },
      { section: "salary_band", text: salaryText, origin: "composed" },
      { section: "seniority", text: seniorityText, origin: "composed" },
    ]);
    expect(composed.seniorityBand).toEqual({
      levelMin: "senior",
      levelMax: "lead",
      yearsMin: 4,
      yearsMax: 10,
    });
    expect(
      composed.sections?.find((section) => section.sectionKey === "seniority"),
    ).toEqual({ sectionKey: "seniority", coverage: "covered" });
    expect(composed.items![0]!.evidence).toEqual([
      expect.objectContaining({
        kind: "context_segment",
        contextItemId: transcriptItem,
        segmentPosition: 2,
      }),
    ]);
  });

  it("builds from a job description alone and leaves the band unset when no fact states one", async () => {
    const jobDescriptionOnly = roleBegun({
      facts: [roleBegun().facts[0]!, roleBegun().facts[2]!],
    });
    const fixture = setup(
      jobDescriptionOnly,
      succeeded(
        roleOutput(
          [
            {
              section: "must_have",
              items: [{ text: yearsRequiredText, factRefs: ["f1"] }],
            },
            {
              section: "seniority",
              items: [{ text: seniorityText, factRefs: ["f1"] }],
            },
          ],
          { seniorityBand: null },
        ),
      ),
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      outcome: "published",
      keptItemCount: 1,
      droppedItemCount: 1,
      seniorityBandProposed: false,
    });
    const { result: composed, items } = placed(settled(fixture));
    expect(items).toEqual([
      { section: "must_have", text: yearsRequiredText, origin: "composed" },
    ]);
    expect(composed.seniorityBand).toBeNull();
    expect(
      composed.sections?.find((section) => section.sectionKey === "seniority"),
    ).toEqual({ sectionKey: "seniority", coverage: "not_covered" });
  });

  it("counts a conflict the rules cannot settle and keeps the transcript's statement", async () => {
    const fixture = setup(
      roleBegun({
        facts: [
          roleFact(
            1,
            "must_have",
            "The role requires six or more years of experience.",
            "You have 6+ years of experience.",
            { datedOn: "2026-11-01" },
          ),
          roleFact(
            2,
            "must_have",
            "Four or more years is fine.",
            "Four plus years is fine for us.",
            { ...transcriptOverrides, datedOn: "2026-01-10" },
          ),
        ],
      }),
      succeeded(
        roleOutput(
          [
            {
              section: "must_have",
              items: [
                { text: yearsRequiredText, factRefs: ["f1"] },
                { text: yearsFineText, factRefs: ["f2"] },
              ],
            },
          ],
          { conflicts: [{ section: "must_have", refs: ["f2", "f1"] }] },
        ),
      ),
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      outcome: "published",
      keptItemCount: 1,
      conflictCount: 1,
    });
    expect(placed(settled(fixture)).items).toEqual([
      { section: "must_have", text: yearsFineText, origin: "composed" },
    ]);
  });

  it("drops an item that cites a reference it was not given", async () => {
    const fixture = setup(
      roleBegun(),
      succeeded(
        roleOutput([
          {
            section: "must_have",
            items: [
              { text: yearsRequiredText, factRefs: ["f1"] },
              { text: "Invented requirement.", factRefs: ["f99"] },
            ],
          },
        ]),
      ),
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      keptItemCount: 1,
      droppedItemCount: 1,
    });
    expect(placed(settled(fixture)).items).toEqual([
      { section: "must_have", text: yearsRequiredText, origin: "composed" },
    ]);
  });

  it("reports a band the facts do not support as a gap and publishes no band", async () => {
    const fixture = setup(
      roleBegun(),
      succeeded(
        roleOutput(
          [
            {
              section: "must_have",
              items: [{ text: yearsRequiredText, factRefs: ["f1"] }],
            },
            {
              section: "seniority",
              items: [{ text: seniorityText, factRefs: ["f4"] }],
            },
          ],
          { seniorityBand: { ...supportedBand, factRefs: ["f99"] } },
        ),
      ),
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      outcome: "published",
      keptItemCount: 1,
      droppedItemCount: 1,
      seniorityBandProposed: false,
    });
    const { result: composed } = placed(settled(fixture));
    expect(composed.seniorityBand).toBeNull();
    expect(
      composed.sections?.find((section) => section.sectionKey === "seniority"),
    ).toEqual({ sectionKey: "seniority", coverage: "not_covered" });
  });

  it("refuses an item that mentions age or gender and counts it", async () => {
    const fixture = setup(
      roleBegun(),
      succeeded(
        roleOutput([
          {
            section: "target_background",
            items: [
              { text: "Someone who is 45 years old.", factRefs: ["f1"] },
              { text: "A recent graduate.", factRefs: ["f1"] },
            ],
          },
        ]),
      ),
    );
    const result = await run(fixture);
    expect(result).toMatchObject({ keptItemCount: 1, refusedItemCount: 1 });
    expect(placed(settled(fixture)).items).toEqual([
      {
        section: "target_background",
        text: "A recent graduate.",
        origin: "composed",
      },
    ]);
  });

  it("moves a must-have the source hedges to nice_to_have", async () => {
    const fixture = setup(
      roleBegun(),
      succeeded(
        roleOutput([
          {
            section: "must_have",
            items: [{ text: kubernetesText, factRefs: ["f5"] }],
          },
        ]),
      ),
    );
    const result = await run(fixture);
    expect(result).toMatchObject({ keptItemCount: 1, droppedItemCount: 0 });
    expect(placed(settled(fixture)).items).toEqual([
      { section: "nice_to_have", text: kubernetesText, origin: "composed" },
    ]);
  });

  it("drops a salary item with a figure the source does not state, and a copied selling point", async () => {
    const fixture = setup(
      roleBegun(),
      succeeded(
        roleOutput([
          {
            section: "salary_band",
            items: [
              { text: salaryText, factRefs: ["f3"] },
              { text: "£95k to £115k a year.", factRefs: ["f3"] },
            ],
          },
          {
            section: "selling_point",
            items: [{ text: sellingPointText, factRefs: ["f1"] }],
          },
        ]),
      ),
    );
    const result = await run(fixture);
    expect(result).toMatchObject({ keptItemCount: 1, droppedItemCount: 2 });
    expect(placed(settled(fixture)).items).toEqual([
      { section: "salary_band", text: salaryText, origin: "composed" },
    ]);
  });

  it("calls once per section, takes the band only from the seniority call, and gives selling points only to the selling_point call", async () => {
    const fixture = setup(
      roleBegun({
        path: "by_section",
        runs: [
          { aiRunId: runOne, sectionKey: "must_have" },
          { aiRunId: runTwo, sectionKey: "seniority" },
          {
            aiRunId: "88888888-8888-4888-8888-888888888883",
            sectionKey: "selling_point",
          },
        ],
      }),
      [
        succeeded(
          roleOutput(
            [
              {
                section: "must_have",
                items: [{ text: yearsRequiredText, factRefs: ["f1"] }],
              },
            ],
            { seniorityBand: { ...supportedBand, levelMin: "mid" } },
          ),
        ),
        succeeded(
          roleOutput(
            [
              {
                section: "seniority",
                items: [{ text: seniorityText, factRefs: ["f4"] }],
              },
            ],
            { seniorityBand: supportedBand },
          ),
        ),
        succeeded(roleOutput([{ section: "selling_point", items: [] }])),
      ],
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      outcome: "published",
      path: "by_section",
      callCount: 3,
      keptItemCount: 2,
      seniorityBandProposed: true,
    });
    const inputs = fixture.compose.mock.calls.map((call) =>
      roleInput(call[0].input),
    );
    expect(inputs.map((input) => input.sections)).toEqual([
      ["must_have"],
      ["seniority"],
      ["selling_point"],
    ]);
    expect(inputs.map((input) => input.untrustedCompanySellingPoints)).toEqual([
      [],
      [],
      [{ text: sellingPointText }],
    ]);
    expect(inputs[0]!.untrustedRoleFacts.map((fact) => fact.ref)).toEqual([
      "f1",
      "f2",
    ]);
    expect(inputs[1]!.untrustedRoleFacts.map((fact) => fact.ref)).toEqual([
      "f4",
    ]);
    expect(composedItems(settled(fixture)).seniorityBand).toEqual({
      levelMin: "senior",
      levelMax: "lead",
      yearsMin: 4,
      yearsMax: 10,
    });
  });

  it("drops what a section call says about a reference or a section it was never sent", async () => {
    const fixture = setup(
      roleBegun({
        path: "by_section",
        runs: [
          { aiRunId: runOne, sectionKey: "must_have" },
          { aiRunId: runTwo, sectionKey: "seniority" },
        ],
      }),
      [
        succeeded(
          roleOutput([
            {
              section: "must_have",
              items: [
                { text: yearsRequiredText, factRefs: ["f1"] },
                { text: "Borrowed from the seniority call.", factRefs: ["f4"] },
              ],
            },
            {
              section: "nice_to_have",
              items: [{ text: kubernetesText, factRefs: ["f1"] }],
            },
          ]),
        ),
        succeeded(
          roleOutput(
            [
              {
                section: "seniority",
                items: [{ text: seniorityText, factRefs: ["f4"] }],
              },
            ],
            { seniorityBand: supportedBand },
          ),
        ),
      ],
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      outcome: "published",
      keptItemCount: 2,
      droppedItemCount: 2,
    });
    expect(placed(settled(fixture)).items).toEqual([
      { section: "must_have", text: yearsRequiredText, origin: "composed" },
      { section: "seniority", text: seniorityText, origin: "composed" },
    ]);
  });

  it("refuses a band that cites a fact the seniority call was not sent", async () => {
    const fixture = setup(
      roleBegun({
        path: "by_section",
        runs: [
          { aiRunId: runOne, sectionKey: "must_have" },
          { aiRunId: runTwo, sectionKey: "seniority" },
        ],
      }),
      [
        succeeded(
          roleOutput([
            {
              section: "must_have",
              items: [{ text: yearsRequiredText, factRefs: ["f1"] }],
            },
          ]),
        ),
        succeeded(
          roleOutput(
            [
              {
                section: "seniority",
                items: [{ text: seniorityText, factRefs: ["f4"] }],
              },
            ],
            { seniorityBand: { ...supportedBand, factRefs: ["f1"] } },
          ),
        ),
      ],
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      outcome: "published",
      keptItemCount: 1,
      droppedItemCount: 1,
      seniorityBandProposed: false,
    });
    expect(composedItems(settled(fixture)).seniorityBand).toBeNull();
  });

  it("settles the same calls as a failure when the settle door refuses what was composed", async () => {
    const answer = succeeded(
      roleOutput([
        {
          section: "must_have",
          items: [{ text: yearsRequiredText, factRefs: ["f1"] }],
        },
      ]),
    );
    const fixture = setup(roleBegun(), answer, { outcome: "invalid_request" });
    fixture.port.settleContextBrainBuild
      .mockResolvedValueOnce({ outcome: "invalid_request" })
      .mockResolvedValueOnce({
        outcome: "failed",
        errorCode: "context_brain_composition_output_invalid",
      });
    await expect(run(fixture)).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "context_brain_composition_output_invalid",
    });
    expect(fixture.port.settleContextBrainBuild).toHaveBeenCalledTimes(2);
    const [first, second] = fixture.port.settleContextBrainBuild.mock.calls.map(
      (call) => call[0],
    );
    expect(first!.result.outcome).toBe("composed");
    expect(second!.result).toEqual({
      outcome: "failed",
      errorCode: "context_brain_composition_output_invalid",
      retryable: false,
    });
    expect(second!.runs).toEqual(first!.runs);
  });

  it("carries Member items and keeps a previous item's key and wording", async () => {
    const previousVersion: ContextBrainVersionDocument = {
      id: "ffffffff-ffff-4fff-8fff-ffffffffff01",
      versionNumber: 3,
      source: "composed",
      aiRunId: null,
      buildId: null,
      replacesVersionId: null,
      restoredFromVersionId: null,
      createdByMemberId: null,
      createdAt: "2026-11-01T00:00:00.000Z",
      withdrawn: false,
      seniorityBand: null,
      sections: [],
      items: [
        {
          id: "ffffffff-ffff-4fff-8fff-ffffffffff11",
          sectionKey: "anti_pattern",
          position: 1,
          text: "No agency veterans.",
          origin: "member",
          stableKey: "a".repeat(32),
          pinned: false,
          evidence: [
            {
              position: 1,
              kind: "member_statement",
              contextItemId: null,
              segmentPosition: null,
              quote: null,
              webUrl: null,
              webTitle: null,
              webPublisher: null,
              memberId,
            },
          ],
        },
        {
          id: "ffffffff-ffff-4fff-8fff-ffffffffff12",
          sectionKey: "must_have",
          position: 1,
          text: yearsRequiredText,
          origin: "composed",
          stableKey: "b".repeat(32),
          pinned: false,
          evidence: [],
        },
      ],
    };
    const fixture = setup(
      roleBegun({ previousVersion }),
      succeeded(
        roleOutput([
          {
            section: "must_have",
            items: [
              {
                text: "Six plus years of experience, reworded.",
                factRefs: ["f1"],
                previousRef: "p1",
              },
            ],
          },
        ]),
      ),
    );
    await run(fixture);
    const request = fixture.compose.mock.calls[0]![0];
    const input = roleInput(request.input);
    expect(input.untrustedKeptItems).toEqual([
      { section: "anti_pattern", text: "No agency veterans." },
    ]);
    expect(input.untrustedPreviousItems).toEqual([
      { ref: "p1", section: "must_have", text: yearsRequiredText },
    ]);
    const { result } = placed(settled(fixture));
    expect(result.items!.map((item) => [item.sectionKey, item.text])).toEqual([
      ["must_have", yearsRequiredText],
      ["anti_pattern", "No agency veterans."],
    ]);
    expect(result.items![0]!.stableKey).toBe("b".repeat(32));
  });

  it("sends text to the model only under untrusted keys, only the Role's own shape, and returns no text", async () => {
    const fixture = setup(
      roleBegun(),
      succeeded(
        roleOutput([
          {
            section: "must_have",
            items: [{ text: yearsRequiredText, factRefs: ["f1"] }],
          },
        ]),
      ),
    );
    const result = await run(fixture);
    const request = fixture.compose.mock.calls[0]![0];
    expect(request.schemaVersion).toBe(1);
    expect(Object.keys(request.input).sort()).toEqual([
      "scope",
      "sections",
      "untrustedCompanySellingPoints",
      "untrustedKeptItems",
      "untrustedPreviousItems",
      "untrustedRoleFacts",
    ]);
    const input = roleInput(request.input);
    expect(input.sections).toHaveLength(9);
    expect(input.untrustedRoleFacts[0]).toEqual({
      ref: "f1",
      section: "must_have",
      statement: "The role requires six or more years of experience.",
      source: {
        kind: "job_description",
        group: "role_intake",
        datedOn: "2026-08-01",
      },
    });
    expect(input.untrustedCompanySellingPoints).toEqual([
      { text: sellingPointText },
    ]);
    const outside = JSON.stringify({
      scope: input.scope,
      sections: input.sections,
      model: request.model,
      template: request.promptTemplate,
    });
    for (const text of [sellingPointText, yearsRequiredText, "Salary"])
      expect(outside).not.toContain(text);
    const returned = JSON.stringify(result);
    for (const text of [
      sellingPointText,
      yearsRequiredText,
      "6+ years",
      "£95,000",
    ])
      expect(returned).not.toContain(text);
  });

  it("settles a failed call without a band and asks for another attempt when it can be retried", async () => {
    const fixture = setup(
      roleBegun(),
      {
        outcome: "failed",
        errorCode: "provider_rate_limited",
        retryable: true,
      },
      { outcome: "retry" },
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      outcome: "retryable_failure",
      scope: "role",
      errorCode: "provider_rate_limited",
      seniorityBandProposed: null,
    });
    expect(settled(fixture).result).toEqual({
      outcome: "failed",
      errorCode: "provider_rate_limited",
      retryable: true,
    });
  });

  it("settles nothing kept with no band when every item is dropped", async () => {
    const fixture = setup(
      roleBegun(),
      succeeded(
        roleOutput(
          [
            {
              section: "must_have",
              items: [{ text: "Invented.", factRefs: ["f99"] }],
            },
          ],
          { seniorityBand: supportedBand },
        ),
      ),
      { outcome: "failed", errorCode: "no_grounded_items" },
    );
    const result = await run(fixture);
    expect(result).toMatchObject({
      outcome: "failed",
      errorCode: "no_grounded_items",
      keptItemCount: 0,
      seniorityBandProposed: null,
    });
    expect(composedItems(settled(fixture))).toMatchObject({
      sections: null,
      items: null,
      seniorityBand: null,
    });
  });

  it("answers an archived Role's build as the door says without calling the model", async () => {
    const fixture = setup(
      { outcome: "failed", errorCode: "role_unavailable" },
      succeeded(roleOutput([])),
    );
    await expect(run(fixture)).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "role_unavailable",
      scope: null,
    });
    expect(fixture.compose).not.toHaveBeenCalled();
  });
});
