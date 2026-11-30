import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  disconnect: vi.fn(async () => undefined),
  query: vi.fn(),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));

import type { SettleContextBrainBuildCommand } from "@provena/application";

import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";
import { createContextBrainBuildRepository } from "../src/context-brain-build-repository.ts";

const ids = {
  member: "10000000-0000-4000-8000-000000000001",
  user: "10000000-0000-4000-8000-000000000002",
  company: "10000000-0000-4000-8000-000000000003",
  event: "10000000-0000-4000-8000-000000000004",
  record: "10000000-0000-4000-8000-000000000005",
  correlation: "10000000-0000-4000-8000-000000000006",
  build: "10000000-0000-4000-8000-000000000007",
  run: "10000000-0000-4000-8000-000000000008",
  runTwo: "10000000-0000-4000-8000-000000000009",
  role: "10000000-0000-4000-8000-00000000000a",
  version: "10000000-0000-4000-8000-00000000000b",
  item: "10000000-0000-4000-8000-00000000000c",
  fact: "10000000-0000-4000-8000-00000000000d",
  webItem: "10000000-0000-4000-8000-00000000000e",
  prompt: "10000000-0000-4000-8000-00000000000f",
};
const secretText = "Synthetic private sentence of a client item";
const secretQuote = "synthetic private quote of a client";
const fixedMessage = "database_unavailable";
const error = () => new Error(fixedMessage);
const rows = (value: unknown) => vi.fn().mockResolvedValue([{ value }]);
const callValues = (execute: ReturnType<typeof vi.fn>) =>
  execute.mock.calls[0]!.slice(1) as unknown[];
const statementOf = (execute: ReturnType<typeof vi.fn>) =>
  (execute.mock.calls[0]![0] as readonly string[]).join("?");
const actor = { actorMemberId: ids.member, actorAuthUserId: ids.user };
const runId = "run-1";
const retryAt = "2026-11-29T12:00:00.123456Z";
const repository = (execute: ReturnType<typeof vi.fn>) =>
  createContextBrainBuildRepository(
    execute as unknown as Parameters<
      typeof createContextBrainBuildRepository
    >[0],
    error,
  );

const trigger = {
  companyId: ids.company,
  roleId: null,
  trigger: "extraction_finished",
  recordId: ids.record,
  outboxEventId: ids.event,
  correlationId: ids.correlation,
} as const;
const build = { buildId: ids.build, workflowRunId: runId };

const evidenceSegment = {
  position: 1,
  kind: "context_segment",
  contextItemId: ids.item,
  segmentPosition: 1,
  quote: secretQuote,
  webUrl: null,
  webTitle: null,
  webPublisher: null,
  memberId: null,
};
const evidenceWeb = {
  position: 2,
  kind: "web_source",
  contextItemId: null,
  segmentPosition: null,
  quote: null,
  webUrl: "https://example.com/a",
  webTitle: "A page",
  webPublisher: "example.com",
  memberId: null,
};

function document(overrides: Record<string, unknown> = {}) {
  return {
    id: ids.version,
    versionNumber: 2,
    source: "member_edit",
    aiRunId: null,
    buildId: null,
    replacesVersionId: null,
    restoredFromVersionId: null,
    createdByMemberId: ids.member,
    createdAt: "2026-11-29T10:00:00.000000+00:00",
    withdrawn: false,
    seniorityBand: null,
    sections: [{ sectionKey: "what_they_do", coverage: "covered" }],
    items: [
      {
        id: ids.fact,
        sectionKey: "what_they_do",
        position: 1,
        text: secretText,
        origin: "composed",
        stableKey: "a".repeat(32),
        pinned: false,
        evidence: [evidenceSegment, evidenceWeb],
      },
    ],
    ...overrides,
  };
}

function begun(overrides: Record<string, unknown> = {}) {
  return {
    outcome: "begun",
    lockVersion: 3,
    path: "single",
    runs: [{ aiRunId: ids.run, sectionKey: null }],
    prompt: {
      versionId: ids.prompt,
      model: "gpt-5.6-luna",
      reasoningEffort: "medium",
      template: "Reviewed template.",
      outputSchema: { type: "object" },
    },
    facts: [
      {
        id: ids.fact,
        sectionKey: "what_they_do",
        subject: "organisation",
        statement: secretText,
        itemId: ids.item,
        itemKind: "note",
        sourceGroup: "member_paste",
        datedOn: "2026-04-01",
        quotes: [{ segmentPosition: 1, quote: secretQuote }],
      },
    ],
    webItems: [
      {
        id: ids.webItem,
        sectionKey: "competitors",
        text: secretText,
        publishedOn: null,
        sources: [
          { url: "https://example.com/a", title: "A page", publisher: null },
        ],
      },
    ],
    previousVersion: document(),
    segments: [
      { contextItemId: ids.item, segmentPosition: 1, text: secretText },
      { contextItemId: ids.item, segmentPosition: 2, text: null },
    ],
    ...overrides,
  };
}

const succeededRun = {
  aiRunId: ids.run,
  outcome: "succeeded",
  errorCode: null,
  inputTokenCount: 100,
  outputTokenCount: 50,
  usageMeasurementStatus: "reported",
  providerResponseId: "resp_1",
  cost: { status: "calculated", costMicroUsd: 1234 },
} as const;
const failedRun = {
  aiRunId: ids.runTwo,
  outcome: "failed",
  errorCode: "provider_timeout",
  inputTokenCount: 0,
  outputTokenCount: 0,
  usageMeasurementStatus: "unknown",
  providerResponseId: null,
  cost: { status: "unknown" },
} as const;
const composedCommand: SettleContextBrainBuildCommand = {
  buildId: ids.build,
  workflowRunId: runId,
  correlationId: ids.correlation,
  runs: [succeededRun],
  result: {
    outcome: "composed",
    counts: { proposed: 3, kept: 1, dropped: 1, refused: 1, conflicts: 2 },
    sections: [
      { sectionKey: "what_they_do", coverage: "covered" },
      { sectionKey: "competitors", coverage: "not_covered" },
    ],
    items: [
      {
        sectionKey: "what_they_do",
        position: 1,
        text: secretText,
        origin: "composed",
        stableKey: "a".repeat(32),
        pinned: false,
        evidence: [evidenceSegment, evidenceWeb].map((row) => ({
          ...row,
          kind: row.kind as "context_segment" | "web_source",
        })),
      },
    ],
    seniorityBand: null,
  },
};
const failedCommand: SettleContextBrainBuildCommand = {
  buildId: ids.build,
  workflowRunId: runId,
  correlationId: ids.correlation,
  runs: [failedRun],
  result: {
    outcome: "failed",
    errorCode: "provider_timeout",
    retryable: true,
  },
};

describe("queue for a trigger", () => {
  it("sends the ids and the trigger as bound parameters and parses each answer", async () => {
    const execute = rows({ outcome: "queued", buildId: ids.build });
    await expect(
      repository(execute).queueContextBrainBuildForTrigger(trigger),
    ).resolves.toEqual({ outcome: "queued", buildId: ids.build });
    expect(statementOf(execute)).toContain(
      "private.queue_context_brain_build_for_trigger(",
    );
    expect(callValues(execute)).toEqual([
      ids.company,
      null,
      "extraction_finished",
      ids.record,
      ids.event,
      ids.correlation,
    ]);
    for (const outcome of ["coalesced", "already_settled"] as const)
      await expect(
        repository(
          rows({ outcome, buildId: ids.build }),
        ).queueContextBrainBuildForTrigger(trigger),
      ).resolves.toEqual({ outcome, buildId: ids.build });
    for (const outcome of [
      "company_archived",
      "role_archived",
      "not_found",
      "invalid_request",
    ] as const)
      await expect(
        repository(rows({ outcome })).queueContextBrainBuildForTrigger(trigger),
      ).resolves.toEqual({ outcome });
  });

  it("fails closed on an unknown outcome, a missing build id or an extra key", async () => {
    for (const answer of [
      { outcome: "queued" },
      { outcome: "queued", buildId: ids.build, extra: 1 },
      { outcome: "queued", buildId: "not-a-uuid" },
      { outcome: "company_archived", buildId: ids.build },
      { outcome: "maybe" },
      {},
    ])
      await expect(
        repository(rows(answer)).queueContextBrainBuildForTrigger(trigger),
      ).rejects.toThrow(fixedMessage);
  });

  it("refuses a malformed id or trigger before the statement", async () => {
    const execute = vi.fn();
    for (const bad of [
      { companyId: "x" },
      { roleId: "x" },
      { trigger: "rebuild" },
      { recordId: "x" },
      { outboxEventId: "x" },
      { correlationId: "x" },
    ])
      await expect(
        repository(execute).queueContextBrainBuildForTrigger({
          ...trigger,
          ...bad,
        } as unknown as typeof trigger),
      ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("claim", () => {
  it("sends the build and run and parses every answer", async () => {
    const execute = rows({ outcome: "claimed", buildId: ids.build });
    await expect(
      repository(execute).claimContextBrainBuild(build),
    ).resolves.toEqual({ outcome: "claimed", buildId: ids.build });
    expect(statementOf(execute)).toContain(
      "private.claim_context_brain_build(",
    );
    expect(callValues(execute)).toEqual([ids.build, runId]);
    for (const outcome of ["busy", "waiting"] as const)
      await expect(
        repository(rows({ outcome, retryAt })).claimContextBrainBuild(build),
      ).resolves.toEqual({ outcome, retryAt });
    await expect(
      repository(
        rows({
          outcome: "already_settled",
          buildId: ids.build,
          status: "failed",
        }),
      ).claimContextBrainBuild(build),
    ).resolves.toEqual({
      outcome: "already_settled",
      buildId: ids.build,
      status: "failed",
    });
    await expect(
      repository(
        rows({ outcome: "company_unavailable", buildId: ids.build }),
      ).claimContextBrainBuild(build),
    ).resolves.toEqual({ outcome: "company_unavailable", buildId: ids.build });
    await expect(
      repository(
        rows({ outcome: "role_unavailable", buildId: ids.build }),
      ).claimContextBrainBuild(build),
    ).resolves.toEqual({ outcome: "role_unavailable", buildId: ids.build });
    for (const outcome of ["not_found", "invalid_request"] as const)
      await expect(
        repository(rows({ outcome })).claimContextBrainBuild(build),
      ).resolves.toEqual({ outcome });
  });

  it("fails closed on a drifted answer", async () => {
    for (const answer of [
      { outcome: "busy" },
      { outcome: "busy", retryAt: "soon" },
      { outcome: "waiting", retryAt, buildId: ids.build },
      { outcome: "already_settled", buildId: ids.build, status: "paused" },
      { outcome: "already_settled", buildId: ids.build },
      { outcome: "claimed" },
    ])
      await expect(
        repository(rows(answer)).claimContextBrainBuild(build),
      ).rejects.toThrow(fixedMessage);
  });

  it("refuses a malformed id or run id before the statement", async () => {
    const execute = vi.fn();
    for (const bad of [
      { buildId: "x" },
      { workflowRunId: "" },
      { workflowRunId: " run" },
      { workflowRunId: "r".repeat(256) },
    ])
      await expect(
        repository(execute).claimContextBrainBuild({ ...build, ...bad }),
      ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("begin", () => {
  it("sends the build and run and parses the facts, research, version and segments", async () => {
    const execute = rows(begun());
    const result =
      await repository(execute).beginContextBrainComposition(build);
    expect(statementOf(execute)).toContain(
      "private.begin_context_brain_composition(",
    );
    expect(callValues(execute)).toEqual([ids.build, runId]);
    expect(result).toMatchObject({
      outcome: "begun",
      lockVersion: 3,
      path: "single",
      runs: [{ aiRunId: ids.run, sectionKey: null }],
      prompt: {
        versionId: ids.prompt,
        model: "gpt-5.6-luna",
        reasoningEffort: "medium",
        template: "Reviewed template.",
        outputSchema: { type: "object" },
      },
    });
    if (result.outcome !== "begun" || result.scope === "role")
      throw new Error("not a Company begin");
    expect(result.facts[0]).toMatchObject({
      id: ids.fact,
      statement: secretText,
      datedOn: "2026-04-01",
      quotes: [{ segmentPosition: 1, quote: secretQuote }],
    });
    expect(result.webItems[0]).toMatchObject({
      sectionKey: "competitors",
      publishedOn: null,
      sources: [
        { url: "https://example.com/a", title: "A page", publisher: null },
      ],
    });
    expect(result.previousVersion).toMatchObject({
      id: ids.version,
      versionNumber: 2,
      items: [{ stableKey: "a".repeat(32), origin: "composed" }],
    });
    expect(result.segments).toEqual([
      { contextItemId: ids.item, segmentPosition: 1, text: secretText },
      { contextItemId: ids.item, segmentPosition: 2, text: null },
    ]);
  });

  it("parses a build with no previous version, one run per section and no pinned effort", async () => {
    const result = await repository(
      rows(
        begun({
          path: "by_section",
          previousVersion: null,
          runs: [
            { aiRunId: ids.run, sectionKey: "what_they_do" },
            { aiRunId: ids.runTwo, sectionKey: "competitors" },
          ],
          prompt: { ...begun().prompt, reasoningEffort: null },
        }),
      ),
    ).beginContextBrainComposition(build);
    expect(result).toMatchObject({
      outcome: "begun",
      path: "by_section",
      previousVersion: null,
      runs: [{ sectionKey: "what_they_do" }, { sectionKey: "competitors" }],
      prompt: { reasoningEffort: null },
    });
  });

  it("parses the answers that end the build early", async () => {
    await expect(
      repository(
        rows({
          outcome: "unchanged",
          versionId: ids.version,
          versionNumber: 4,
        }),
      ).beginContextBrainComposition(build),
    ).resolves.toEqual({
      outcome: "unchanged",
      versionId: ids.version,
      versionNumber: 4,
    });
    await expect(
      repository(
        rows({ outcome: "failed", errorCode: "spend_ceiling_reached" }),
      ).beginContextBrainComposition(build),
    ).resolves.toEqual({
      outcome: "failed",
      errorCode: "spend_ceiling_reached",
    });
    for (const outcome of [
      "nothing_to_build",
      "stale",
      "not_found",
      "invalid_request",
    ] as const)
      await expect(
        repository(rows({ outcome })).beginContextBrainComposition(build),
      ).resolves.toEqual({ outcome });
  });

  it("fails closed on a drifted answer, whatever key or value moved", async () => {
    const fact = begun().facts[0]!;
    const web = begun().webItems[0]!;
    const drifted: Record<string, unknown>[] = [
      begun({ extra: 1 }),
      begun({ lockVersion: -1 }),
      begun({ path: "per_item" }),
      begun({ runs: [] }),
      begun({ runs: [{ aiRunId: ids.run }] }),
      begun({ runs: [{ aiRunId: ids.run, sectionKey: "must_have" }] }),
      begun({ prompt: { ...begun().prompt, extra: 1 } }),
      begun({ prompt: { ...begun().prompt, template: "" } }),
      begun({ prompt: { ...begun().prompt, outputSchema: "text" } }),
      begun({ facts: [{ ...fact, extra: 1 }] }),
      begun({ facts: [{ ...fact, sectionKey: "must_have" }] }),
      begun({ facts: [{ ...fact, subject: "private_individual" }] }),
      begun({ facts: [{ ...fact, datedOn: "April" }] }),
      begun({ facts: [{ ...fact, statement: "" }] }),
      begun({
        facts: [{ ...fact, quotes: [{ segmentPosition: 0, quote: "q" }] }],
      }),
      begun({
        facts: [{ ...fact, quotes: [{ segmentPosition: 1, quote: "" }] }],
      }),
      begun({ webItems: [{ ...web, extra: 1 }] }),
      begun({ webItems: [{ ...web, publishedOn: "May" }] }),
      begun({
        webItems: [{ ...web, sources: [{ url: "https://e.com", title: "t" }] }],
      }),
      begun({ segments: [{ contextItemId: ids.item, segmentPosition: 1 }] }),
      begun({
        segments: [{ contextItemId: ids.item, segmentPosition: 1, text: 4 }],
      }),
      begun({ previousVersion: document({ extra: 1 }) }),
      begun({
        previousVersion: document({
          items: [{ ...document().items[0]!, origin: "robot" }],
        }),
      }),
      begun({
        previousVersion: document({
          items: [{ ...document().items[0]!, evidence: [] }],
        }),
      }),
      { ...begun(), facts: undefined },
      { outcome: "unchanged", versionId: ids.version },
      { outcome: "failed", errorCode: "oops" },
      { outcome: "nothing_to_build", extra: 1 },
      { outcome: "maybe" },
    ];
    for (const answer of drifted)
      await expect(
        repository(rows(answer)).beginContextBrainComposition(build),
      ).rejects.toThrow(fixedMessage);
  });
});

function roleDocument(overrides: Record<string, unknown> = {}) {
  return {
    ...document({
      sections: [{ sectionKey: "must_have", coverage: "covered" }],
      items: [
        {
          id: ids.fact,
          sectionKey: "must_have",
          position: 1,
          text: secretText,
          origin: "composed",
          stableKey: "b".repeat(32),
          pinned: false,
          evidence: [evidenceSegment],
        },
      ],
      seniorityBand: {
        levelMin: "senior",
        levelMax: "lead",
        yearsMin: 4,
        yearsMax: 10,
      },
    }),
    ...overrides,
  };
}

function roleBegun(overrides: Record<string, unknown> = {}) {
  return {
    ...Object.fromEntries(
      Object.entries(begun()).filter(([key]) => key !== "webItems"),
    ),
    scope: "role",
    facts: [
      {
        id: ids.fact,
        sectionKey: "seniority",
        subject: "organisation",
        statement: secretText,
        itemId: ids.item,
        itemKind: "meeting_transcript",
        sourceGroup: "role_intake",
        datedOn: "2026-10-05",
        quotes: [{ segmentPosition: 1, quote: secretQuote }],
      },
    ],
    sellingPoints: [{ text: "Synthetic selling point of a client" }],
    previousVersion: roleDocument(),
    ...overrides,
  };
}

describe("begin for a Role", () => {
  it("parses the Role shape with its facts, selling points, version and segments", async () => {
    const result = await repository(
      rows(roleBegun()),
    ).beginContextBrainComposition(build);
    if (result.outcome !== "begun" || result.scope !== "role")
      throw new Error("not a Role begin");
    expect(result).toMatchObject({
      lockVersion: 3,
      path: "single",
      runs: [{ aiRunId: ids.run, sectionKey: null }],
    });
    expect(result.facts[0]).toMatchObject({
      sectionKey: "seniority",
      itemKind: "meeting_transcript",
      datedOn: "2026-10-05",
    });
    expect(result.sellingPoints).toEqual([
      { text: "Synthetic selling point of a client" },
    ]);
    expect(result.previousVersion).toMatchObject({
      seniorityBand: { levelMin: "senior", levelMax: "lead" },
      items: [{ sectionKey: "must_have" }],
    });
    expect("webItems" in result).toBe(false);
  });

  it("parses a Role build with no selling points, no previous version and a run per section", async () => {
    const result = await repository(
      rows(
        roleBegun({
          path: "by_section",
          sellingPoints: [],
          previousVersion: null,
          runs: [
            { aiRunId: ids.run, sectionKey: "must_have" },
            { aiRunId: ids.runTwo, sectionKey: "selling_point" },
          ],
        }),
      ),
    ).beginContextBrainComposition(build);
    expect(result).toMatchObject({
      outcome: "begun",
      scope: "role",
      sellingPoints: [],
      previousVersion: null,
      runs: [{ sectionKey: "must_have" }, { sectionKey: "selling_point" }],
    });
  });

  it("keeps the Company shape exact: a Company answer with the Role keys, or a Role answer with web items, fails closed", async () => {
    const company = begun();
    const role = roleBegun();
    const fact = role.facts[0]!;
    const drifted: Record<string, unknown>[] = [
      { ...company, scope: "role" },
      { ...company, scope: "company" },
      { ...company, sellingPoints: [] },
      { ...role, webItems: [] },
      { ...role, scope: "company" },
      { ...role, extra: 1 },
      { ...role, sellingPoints: undefined },
      roleBegun({ sellingPoints: [{ text: "" }] }),
      roleBegun({ sellingPoints: [{ text: "x", extra: 1 }] }),
      roleBegun({ sellingPoints: "none" }),
      roleBegun({ facts: [{ ...fact, sectionKey: "what_they_do" }] }),
      roleBegun({ facts: [{ ...fact, sectionKey: "selling_points" }] }),
      roleBegun({ facts: [{ ...fact, extra: 1 }] }),
      roleBegun({ runs: [{ aiRunId: ids.run, sectionKey: "what_they_do" }] }),
      roleBegun({ runs: [] }),
      roleBegun({
        previousVersion: roleDocument({
          seniorityBand: { levelMin: "senior" },
        }),
      }),
    ];
    for (const answer of drifted)
      await expect(
        repository(rows(answer)).beginContextBrainComposition(build),
      ).rejects.toThrow(fixedMessage);
    await expect(
      repository(
        rows(
          begun({ facts: [{ ...begun().facts[0]!, sectionKey: "must_have" }] }),
        ),
      ).beginContextBrainComposition(build),
    ).rejects.toThrow(fixedMessage);
  });

  it("accepts nine runs, one per Role section", async () => {
    const result = await repository(
      rows(
        roleBegun({
          path: "by_section",
          runs: Array.from({ length: 9 }, (_, index) => ({
            aiRunId: `10000000-0000-4000-8000-0000000001${String(index).padStart(2, "0")}`,
            sectionKey: [
              "must_have",
              "nice_to_have",
              "anti_pattern",
              "target_company",
              "target_background",
              "salary_band",
              "location_rule",
              "seniority",
              "selling_point",
            ][index],
          })),
        }),
      ),
    ).beginContextBrainComposition(build);
    expect(result).toMatchObject({ outcome: "begun" });
    if (result.outcome !== "begun") throw new Error("not begun");
    expect(result.runs).toHaveLength(9);
    await expect(
      repository(
        rows(
          roleBegun({
            runs: Array.from({ length: 10 }, (_, index) => ({
              aiRunId: `10000000-0000-4000-8000-0000000002${String(index).padStart(2, "0")}`,
              sectionKey: null,
            })),
          }),
        ),
      ).beginContextBrainComposition(build),
    ).rejects.toThrow(fixedMessage);
  });
});

describe("settle", () => {
  it("sends a composition with the runs, the counts, the sections and the items as JSON with only the keys the door takes", async () => {
    const execute = rows({
      outcome: "published",
      versionId: ids.version,
      versionNumber: 5,
    });
    await expect(
      repository(execute).settleContextBrainBuild(composedCommand),
    ).resolves.toEqual({
      outcome: "published",
      versionId: ids.version,
      versionNumber: 5,
    });
    expect(statementOf(execute)).toContain(
      "private.settle_context_brain_build(",
    );
    const [
      buildId,
      run,
      runs,
      outcome,
      errorCode,
      retryable,
      counts,
      sections,
      items,
      seniorityBand,
      correlation,
    ] = callValues(execute);
    expect([
      buildId,
      run,
      outcome,
      errorCode,
      retryable,
      seniorityBand,
      correlation,
    ]).toEqual([
      ids.build,
      runId,
      "composed",
      null,
      null,
      null,
      ids.correlation,
    ]);
    expect(callValues(execute)).toHaveLength(11);
    expect(JSON.parse(runs as string)).toEqual([
      {
        aiRunId: ids.run,
        costCalculationStatus: "calculated",
        costMicroUsd: 1234,
        errorCode: null,
        inputTokenCount: 100,
        outcome: "succeeded",
        outputTokenCount: 50,
        providerResponseId: "resp_1",
        usageMeasurementStatus: "reported",
      },
    ]);
    expect(Object.keys(JSON.parse(counts as string)).sort()).toEqual([
      "conflicts",
      "dropped",
      "kept",
      "proposed",
      "refused",
    ]);
    expect(JSON.parse(counts as string)).toEqual({
      conflicts: 2,
      dropped: 1,
      kept: 1,
      proposed: 3,
      refused: 1,
    });
    expect(JSON.parse(sections as string)).toEqual([
      { sectionKey: "what_they_do", coverage: "covered" },
      { sectionKey: "competitors", coverage: "not_covered" },
    ]);
    const parsedItems = JSON.parse(items as string);
    expect(Object.keys(parsedItems[0]).sort()).toEqual([
      "evidence",
      "origin",
      "pinned",
      "position",
      "sectionKey",
      "stableKey",
      "text",
    ]);
    expect(Object.keys(parsedItems[0].evidence[0]).sort()).toEqual([
      "contextItemId",
      "kind",
      "memberId",
      "position",
      "quote",
      "segmentPosition",
      "webPublisher",
      "webTitle",
      "webUrl",
    ]);
  });

  it("sends a failed call with its code and whether it can be retried, and no counts or items", async () => {
    const execute = rows({ outcome: "retry" });
    await expect(
      repository(execute).settleContextBrainBuild(failedCommand),
    ).resolves.toEqual({ outcome: "retry" });
    const values = callValues(execute);
    expect(JSON.parse(values[2] as string)).toEqual([
      {
        aiRunId: ids.runTwo,
        costCalculationStatus: "unknown",
        costMicroUsd: null,
        errorCode: "provider_timeout",
        inputTokenCount: 0,
        outcome: "failed",
        outputTokenCount: 0,
        providerResponseId: null,
        usageMeasurementStatus: "unknown",
      },
    ]);
    expect([
      values[3],
      values[4],
      values[5],
      values[6],
      values[7],
      values[8],
      values[9],
    ]).toEqual(["failed", "provider_timeout", true, null, null, null, null]);
  });

  it("sends a composition with nothing kept with no sections or items", async () => {
    const execute = rows({ outcome: "failed", errorCode: "no_grounded_items" });
    await expect(
      repository(execute).settleContextBrainBuild({
        ...composedCommand,
        result: {
          outcome: "composed",
          counts: {
            proposed: 2,
            kept: 0,
            dropped: 2,
            refused: 0,
            conflicts: 0,
          },
          sections: null,
          items: null,
          seniorityBand: null,
        },
      }),
    ).resolves.toEqual({ outcome: "failed", errorCode: "no_grounded_items" });
    const values = callValues(execute);
    expect([values[7], values[8]]).toEqual([null, null]);
  });

  it("sends the band of a Role version as the tenth parameter with only the four fields", async () => {
    const execute = rows({
      outcome: "published",
      versionId: ids.version,
      versionNumber: 6,
    });
    await repository(execute).settleContextBrainBuild({
      ...composedCommand,
      result: {
        ...(composedCommand.result as Extract<
          SettleContextBrainBuildCommand["result"],
          { outcome: "composed" }
        >),
        seniorityBand: {
          levelMin: "senior",
          levelMax: "lead",
          yearsMin: 4,
          yearsMax: 10,
        },
      },
    });
    const values = callValues(execute);
    expect(values).toHaveLength(11);
    expect(JSON.parse(values[9] as string)).toEqual({
      levelMax: "lead",
      levelMin: "senior",
      yearsMax: 10,
      yearsMin: 4,
    });
    expect(statementOf(execute)).toContain("::jsonb, ?::uuid)::jsonb as value");
  });

  it("parses every other answer", async () => {
    await expect(
      repository(
        rows({
          outcome: "unchanged",
          versionId: ids.version,
          versionNumber: 2,
        }),
      ).settleContextBrainBuild(composedCommand),
    ).resolves.toEqual({
      outcome: "unchanged",
      versionId: ids.version,
      versionNumber: 2,
    });
    for (const outcome of [
      "superseded",
      "retry",
      "stale",
      "not_found",
      "invalid_request",
    ] as const)
      await expect(
        repository(rows({ outcome })).settleContextBrainBuild(composedCommand),
      ).resolves.toEqual({ outcome });
    await expect(
      repository(
        rows({ outcome: "failed", errorCode: "version_refused" }),
      ).settleContextBrainBuild(composedCommand),
    ).resolves.toEqual({ outcome: "failed", errorCode: "version_refused" });
    await expect(
      repository(
        rows({ outcome: "failed", errorCode: "role_unavailable" }),
      ).settleContextBrainBuild(composedCommand),
    ).resolves.toEqual({ outcome: "failed", errorCode: "role_unavailable" });
  });

  it("fails closed on a drifted answer", async () => {
    for (const answer of [
      { outcome: "published", versionId: ids.version },
      { outcome: "published", versionId: ids.version, versionNumber: 0 },
      { outcome: "failed" },
      { outcome: "failed", errorCode: "oops" },
      { outcome: "superseded", versionId: ids.version },
      { outcome: "maybe" },
    ])
      await expect(
        repository(rows(answer)).settleContextBrainBuild(composedCommand),
      ).rejects.toThrow(fixedMessage);
  });

  it("refuses tokens, costs, counts or runs the door could not take before the statement", async () => {
    const execute = vi.fn();
    const refused: SettleContextBrainBuildCommand[] = [
      { ...composedCommand, runs: [] },
      {
        ...composedCommand,
        runs: Array.from({ length: 10 }, () => succeededRun),
      },
      { ...composedCommand, runs: [{ ...succeededRun, inputTokenCount: -1 }] },
      {
        ...composedCommand,
        runs: [{ ...succeededRun, outputTokenCount: 1.5 }],
      },
      {
        ...composedCommand,
        runs: [
          {
            ...succeededRun,
            cost: { status: "calculated", costMicroUsd: 1.5 },
          },
        ],
      },
      { ...composedCommand, runs: [{ ...succeededRun, aiRunId: "x" }] },
      {
        ...composedCommand,
        result: {
          outcome: "composed",
          counts: {
            proposed: 1,
            kept: -1,
            dropped: 0,
            refused: 0,
            conflicts: 0,
          },
          sections: null,
          items: null,
          seniorityBand: null,
        },
      },
      {
        ...composedCommand,
        result: {
          outcome: "composed",
          counts: {
            proposed: 1_000_000,
            kept: 0,
            dropped: 0,
            refused: 0,
            conflicts: 0,
          },
          sections: null,
          items: null,
          seniorityBand: null,
        },
      },
      { ...composedCommand, workflowRunId: "" },
      { ...composedCommand, buildId: "x" },
      { ...composedCommand, correlationId: "x" },
    ];
    for (const command of refused)
      await expect(
        repository(execute).settleContextBrainBuild(command),
      ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("dead-letter, sweep and request", () => {
  it("sends the event and run to the dead-letter door and parses its answers", async () => {
    const execute = rows({ outcome: "dead_lettered", buildId: ids.build });
    await expect(
      repository(execute).deadLetterContextBrainBuild({
        outboxEventId: ids.event,
        workflowRunId: runId,
      }),
    ).resolves.toEqual({ outcome: "dead_lettered", buildId: ids.build });
    expect(statementOf(execute)).toContain(
      "private.dead_letter_context_brain_build(",
    );
    expect(callValues(execute)).toEqual([ids.event, runId]);
    await expect(
      repository(
        rows({ outcome: "replayed", buildId: ids.build }),
      ).deadLetterContextBrainBuild({
        outboxEventId: ids.event,
        workflowRunId: runId,
      }),
    ).resolves.toEqual({ outcome: "replayed", buildId: ids.build });
    for (const outcome of ["not_eligible", "invalid_request"] as const)
      await expect(
        repository(rows({ outcome })).deadLetterContextBrainBuild({
          outboxEventId: ids.event,
          workflowRunId: runId,
        }),
      ).resolves.toEqual({ outcome });
    await expect(
      repository(
        rows({ outcome: "dead_lettered" }),
      ).deadLetterContextBrainBuild({
        outboxEventId: ids.event,
        workflowRunId: runId,
      }),
    ).rejects.toThrow(fixedMessage);
    await expect(
      repository(vi.fn()).deadLetterContextBrainBuild({
        outboxEventId: "x",
        workflowRunId: runId,
      }),
    ).rejects.toThrow(fixedMessage);
  });

  it("sends the limit to the sweep and parses its counts", async () => {
    const execute = rows({
      outcome: "queued",
      queuedCount: 3,
      redispatchedCount: 1,
      expiredCount: 2,
      hasMore: true,
    });
    await expect(
      repository(execute).queueDueContextBrainBuilds({
        limit: 25,
        correlationId: ids.correlation,
      }),
    ).resolves.toEqual({
      outcome: "queued",
      queuedCount: 3,
      redispatchedCount: 1,
      expiredCount: 2,
      hasMore: true,
    });
    expect(statementOf(execute)).toContain(
      "private.queue_due_context_brain_builds(",
    );
    expect(callValues(execute)).toEqual([25, ids.correlation]);
    await expect(
      repository(
        rows({ outcome: "invalid_request" }),
      ).queueDueContextBrainBuilds({
        limit: 1,
        correlationId: ids.correlation,
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    for (const answer of [
      { outcome: "queued", queuedCount: 1, redispatchedCount: 0 },
      {
        outcome: "queued",
        queuedCount: 1,
        redispatchedCount: 0,
        hasMore: false,
      },
      {
        outcome: "queued",
        queuedCount: -1,
        redispatchedCount: 0,
        expiredCount: 0,
        hasMore: false,
      },
      {
        outcome: "queued",
        queuedCount: 1,
        redispatchedCount: 0,
        expiredCount: -1,
        hasMore: false,
      },
      {
        outcome: "queued",
        queuedCount: 1,
        redispatchedCount: 0,
        expiredCount: 0,
        hasMore: "no",
      },
    ])
      await expect(
        repository(rows(answer)).queueDueContextBrainBuilds({
          limit: 1,
          correlationId: ids.correlation,
        }),
      ).rejects.toThrow(fixedMessage);
  });

  it("refuses a limit the door would refuse before the statement", async () => {
    const execute = vi.fn();
    for (const limit of [0, 26, 1.5, Number.NaN])
      await expect(
        repository(execute).queueDueContextBrainBuilds({
          limit,
          correlationId: ids.correlation,
        }),
      ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
  });

  it("sends the Member pair and the Company to the request door and parses its answers", async () => {
    const execute = rows({
      outcome: "queued",
      buildId: ids.build,
      outboxEventId: ids.event,
    });
    const command = {
      companyId: ids.company,
      roleId: null,
      correlationId: ids.correlation,
    };
    await expect(
      repository(execute).requestContextBrainBuild(actor, command),
    ).resolves.toEqual({
      outcome: "queued",
      buildId: ids.build,
      outboxEventId: ids.event,
    });
    expect(statementOf(execute)).toContain(
      "private.request_context_brain_build(",
    );
    expect(callValues(execute)).toEqual([
      ids.member,
      ids.user,
      ids.company,
      null,
      ids.correlation,
    ]);
    await expect(
      repository(
        rows({ outcome: "coalesced", buildId: ids.build }),
      ).requestContextBrainBuild(actor, command),
    ).resolves.toEqual({ outcome: "coalesced", buildId: ids.build });
    for (const outcome of [
      "not_found",
      "company_archived",
      "role_archived",
      "invalid_request",
      "actor_forbidden",
    ] as const)
      await expect(
        repository(rows({ outcome })).requestContextBrainBuild(actor, command),
      ).resolves.toEqual({ outcome });
    await expect(
      repository(
        rows({ outcome: "queued", buildId: ids.build }),
      ).requestContextBrainBuild(actor, command),
    ).rejects.toThrow(fixedMessage);
    await expect(
      repository(vi.fn()).requestContextBrainBuild(
        { actorMemberId: "x", actorAuthUserId: ids.user },
        command,
      ),
    ).rejects.toThrow(fixedMessage);
  });
});

describe("failures", () => {
  it("replaces whatever the database said with the fixed error and keeps no cause", async () => {
    const execute = vi
      .fn()
      .mockRejectedValue(new Error(`violates the row ${secretText}`));
    const caught: unknown = await repository(execute)
      .claimContextBrainBuild(build)
      .then(
        () => null,
        (reason: unknown) => reason,
      );
    if (!(caught instanceof Error)) throw new Error("expected a rejection");
    expect(caught.message).toBe(fixedMessage);
    expect(caught.cause).toBeUndefined();
    expect(JSON.stringify(caught)).not.toContain(secretText);
  });

  it("rejects a statement that returns no row or two", async () => {
    for (const result of [
      [],
      [{ value: { outcome: "stale" } }, { value: { outcome: "stale" } }],
    ])
      await expect(
        repository(
          vi.fn().mockResolvedValue(result),
        ).beginContextBrainComposition(build),
      ).rejects.toThrow(fixedMessage);
  });
});

describe("the runtime gates", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockClear();
  });
  const url = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";
  const workerDoors = (database: ReturnType<typeof createDatabase>) => [
    database.queueContextBrainBuildForTrigger(trigger),
    database.claimContextBrainBuild(build),
    database.beginContextBrainComposition(build),
    database.settleContextBrainBuild(failedCommand),
    database.deadLetterContextBrainBuild({
      outboxEventId: ids.event,
      workflowRunId: runId,
    }),
    database.queueDueContextBrainBuilds({
      limit: 1,
      correlationId: ids.correlation,
    }),
  ];
  const webDoors = (database: ReturnType<typeof createDatabase>) => [
    database.requestContextBrainBuild(actor, {
      companyId: ids.company,
      roleId: null,
      correlationId: ids.correlation,
    }),
  ];

  it("keeps the six build doors to the worker runtime", async () => {
    for (const runtime of [
      "web",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      for (const door of workerDoors(database))
        await expect(door).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("keeps the Member request to the web runtime", async () => {
    for (const runtime of [
      "worker",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      for (const door of webDoors(database))
        await expect(door).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("refuses every door on a closed handle", async () => {
    const closedWorker = createDatabase(url, { runtime: "worker" });
    await closedWorker.close();
    for (const door of workerDoors(closedWorker))
      await expect(door).rejects.toBeInstanceOf(RuntimeDatabaseError);
    const closedWeb = createDatabase(url, { runtime: "web" });
    await closedWeb.close();
    for (const door of webDoors(closedWeb))
      await expect(door).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
