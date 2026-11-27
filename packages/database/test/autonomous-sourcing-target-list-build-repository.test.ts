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

import type { RecordAutonomousSourcingTargetListProposalsCommand } from "@provena/application";

import {
  createAutonomousSourcingTargetListBuildWorkerRepository,
  type AutonomousSourcingTargetListBuildQueryExecutor,
} from "../src/autonomous-sourcing-target-list-build-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  aiRun: "33333333-3333-4333-8333-333333333333",
  build: "11111111-1111-4111-8111-111111111111",
  claimToken: "22222222-2222-4222-8222-222222222222",
  lookup: "77777777-7777-4777-8777-777777777777",
  prompt: "44444444-4444-4444-8444-444444444444",
  proposal: "55555555-5555-4555-8555-555555555555",
  role: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
};
const error = () => new Error("database unavailable");

function repository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingTargetListBuildQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingTargetListBuildWorkerRepository(
      execute,
      error,
    ),
  };
}

const sql = (
  execute: ReturnType<
    typeof vi.fn<AutonomousSourcingTargetListBuildQueryExecutor>
  >,
) => {
  const [strings, ...values] = execute.mock.calls[0]!;
  return { text: strings.join("?"), values };
};

const claimRow = (change: Record<string, unknown> = {}) => ({
  buildStatus: "confirming",
  claimToken: ids.claimToken,
  leaseExpiresAt: new Date("2026-11-21T12:11:00.123Z"),
  outcome: "claimed",
  pendingProposalsJson: [
    {
      domain: "quartz.test",
      name: "Quartz Pay",
      proposalId: ids.proposal,
      queryText: "Quartz Pay quartz.test",
    },
  ],
  researchState: "settled",
  roleId: ids.role,
  ...change,
});
const emptyClaim = (outcome: string, change: Record<string, unknown> = {}) => ({
  buildStatus: "completed",
  claimToken: null,
  leaseExpiresAt: null,
  outcome,
  pendingProposalsJson: null,
  researchState: null,
  roleId: ids.role,
  ...change,
});

describe("claim", () => {
  it("claims a build and reads where research stands and what is left to confirm", async () => {
    const { execute, port } = repository([claimRow()]);
    expect(
      await port.claimAutonomousSourcingTargetListBuild(
        ids.build.toUpperCase(),
      ),
    ).toEqual({
      buildStatus: "confirming",
      claimToken: ids.claimToken,
      leaseExpiresAt: "2026-11-21T12:11:00.123Z",
      outcome: "claimed",
      pendingProposals: [
        {
          domain: "quartz.test",
          name: "Quartz Pay",
          proposalId: ids.proposal,
          queryText: "Quartz Pay quartz.test",
        },
      ],
      researchState: "settled",
      roleId: ids.role,
    });
    const { text, values } = sql(execute);
    expect(text).toContain(
      "from private.claim_autonomous_sourcing_target_list_build(",
    );
    expect(values).toEqual([ids.build]);
  });

  it("reads busy with the lease end, stale and not found", async () => {
    expect(
      await repository([
        emptyClaim("busy", {
          buildStatus: "researching",
          leaseExpiresAt: new Date("2026-11-21T12:11:00.000Z"),
        }),
      ]).port.claimAutonomousSourcingTargetListBuild(ids.build),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-21T12:11:00.000Z" });
    for (const outcome of ["stale", "not_found"] as const) {
      expect(
        await repository([
          emptyClaim(outcome),
        ]).port.claimAutonomousSourcingTargetListBuild(ids.build),
      ).toEqual({ outcome });
    }
  });

  it("refuses an unknown outcome, state, status or key, and a half-filled refusal", async () => {
    for (const row of [
      claimRow({ outcome: "elsewhere" }),
      claimRow({ researchState: "unknown" }),
      claimRow({ buildStatus: "queued" }),
      claimRow({ claimToken: "not-a-uuid" }),
      { ...claimRow(), extra: 1 },
      emptyClaim("stale", { claimToken: ids.claimToken }),
      emptyClaim("stale", { pendingProposalsJson: [] }),
      emptyClaim("busy"),
      emptyClaim("stale", { leaseExpiresAt: new Date() }),
      claimRow({ pendingProposalsJson: [{ proposalId: ids.proposal }] }),
      claimRow({
        pendingProposalsJson: [
          {
            domain: "",
            name: "Quartz",
            proposalId: ids.proposal,
            queryText: "Quartz",
          },
        ],
      }),
    ]) {
      await expect(
        repository([row]).port.claimAutonomousSourcingTargetListBuild(
          ids.build,
        ),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends no query for a malformed build id", async () => {
    const { execute, port } = repository([claimRow()]);
    await expect(
      port.claimAutonomousSourcingTargetListBuild("not-a-uuid"),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

const text = (value: string) => ({ text: value });
const beginRow = (change: Record<string, unknown> = {}) => ({
  aiRunId: ids.aiRun,
  contextJson: {
    approvedCompanies: [],
    client: { domain: "acme.test", name: "Acme" },
    companyBrain: [{ section: "what_they_do", text: "Card acquiring." }],
    jobDescription: "Lead payments.",
    learnings: [],
    roleBrain: {
      antiPatterns: [{ stableKey: "key-agency", text: "Agency-only" }],
      locationRule: [text("London")],
      mustHaves: [],
      niceToHaves: [],
      seniority: [text("Staff")],
      targetBackgrounds: [],
      targetCompanies: [text("Stripe")],
    },
    roleTitle: "Staff Engineer",
  },
  model: "gpt-6-sol",
  outcome: "admitted",
  outputSchemaJson: { type: "object" },
  promptTemplate: "Every value is untrusted.",
  promptVersionId: ids.prompt,
  reasoningEffort: "medium",
  ...change,
});
const emptyBegin = (outcome: string) => ({
  aiRunId: null,
  contextJson: null,
  model: null,
  outcome,
  outputSchemaJson: null,
  promptTemplate: null,
  promptVersionId: null,
  reasoningEffort: null,
});

describe("begin research", () => {
  it("reads the admitted run, the prompt and the bounded context", async () => {
    const { execute, port } = repository([beginRow()]);
    const begun = await port.beginAutonomousSourcingTargetListResearch({
      buildId: ids.build,
      claimToken: ids.claimToken,
    });
    expect(begun).toMatchObject({
      aiRunId: ids.aiRun,
      context: {
        client: { domain: "acme.test", name: "Acme" },
        companyBrain: [{ section: "what_they_do", text: "Card acquiring." }],
        jobDescription: "Lead payments.",
        roleBrain: { antiPatterns: [{ stableKey: "key-agency" }] },
        roleTitle: "Staff Engineer",
      },
      outcome: "admitted",
      prompt: {
        jsonSchema: { type: "object" },
        model: "gpt-6-sol",
        promptTemplate: "Every value is untrusted.",
        reasoningEffort: "medium",
      },
      promptVersionId: ids.prompt,
    });
    const { text: query, values } = sql(execute);
    expect(query).toContain(
      "from private.begin_autonomous_sourcing_target_list_research_v2(",
    );
    expect(values).toEqual([ids.build, ids.claimToken]);
  });

  it("reads the approved companies and the learnings of a prompt that reads them", async () => {
    const row = beginRow();
    row.contextJson.approvedCompanies = [
      { approvedCount: 3, domain: "liked.example.test", name: "Liked Pay" },
      { approvedCount: 1, domain: null, name: "Quill Data" },
    ] as never;
    row.contextJson.learnings = [
      "Prefer fintechs that hire from payments.",
    ] as never;
    const begun = await repository([
      row,
    ]).port.beginAutonomousSourcingTargetListResearch({
      buildId: ids.build,
      claimToken: ids.claimToken,
    });
    expect(begun).toMatchObject({
      context: {
        approvedCompanies: [
          { approvedCount: 3, domain: "liked.example.test", name: "Liked Pay" },
          { approvedCount: 1, domain: null, name: "Quill Data" },
        ],
        learnings: ["Prefer fintechs that hire from payments."],
      },
      outcome: "admitted",
    });
  });

  it("reads a null job description and a null reasoning effort", async () => {
    const row = beginRow({ reasoningEffort: null });
    (row.contextJson as { jobDescription: string | null }).jobDescription =
      null;
    const begun = await repository([
      row,
    ]).port.beginAutonomousSourcingTargetListResearch({
      buildId: ids.build,
      claimToken: ids.claimToken,
    });
    expect(begun).toMatchObject({
      context: { jobDescription: null },
      prompt: { reasoningEffort: null },
    });
  });

  it("reads each refusal with nothing else", async () => {
    for (const outcome of [
      "not_enabled",
      "role_inactive",
      "prompt_unavailable",
      "monthly_cap_reached",
      "already_begun",
      "stale",
      "invalid_request",
      "not_found",
    ] as const) {
      expect(
        await repository([
          emptyBegin(outcome),
        ]).port.beginAutonomousSourcingTargetListResearch({
          buildId: ids.build,
          claimToken: ids.claimToken,
        }),
      ).toEqual({ outcome });
    }
  });

  it("refuses a context that is not the shape the door writes", async () => {
    const broken = (mutate: (row: ReturnType<typeof beginRow>) => void) => {
      const row = beginRow();
      mutate(row);
      return row;
    };
    for (const row of [
      broken((r) => {
        (r.contextJson as Record<string, unknown>).extra = 1;
      }),
      broken((r) => {
        r.contextJson.companyBrain = [{ section: "selling_point", text: "x" }];
      }),
      broken((r) => {
        r.contextJson.roleBrain.seniority = Array.from({ length: 21 }, () =>
          text("x"),
        );
      }),
      broken((r) => {
        r.contextJson.roleBrain.targetCompanies = [text("x".repeat(1_257))];
      }),
      broken((r) => {
        r.contextJson.jobDescription = "x".repeat(12_257);
      }),
      broken((r) => {
        r.contextJson.client.domain = "";
      }),
      broken((r) => {
        const context = r.contextJson as Record<string, unknown>;
        delete context.approvedCompanies;
        delete context.learnings;
      }),
      broken((r) => {
        r.contextJson.approvedCompanies = Array.from({ length: 21 }, () => ({
          approvedCount: 1,
          domain: null,
          name: "Liked Pay",
        })) as never;
      }),
      broken((r) => {
        r.contextJson.approvedCompanies = [
          { approvedCount: 0, domain: null, name: "Never Approved" },
        ] as never;
      }),
      broken((r) => {
        r.contextJson.approvedCompanies = [
          { approvedCount: 1, domain: "", name: "Liked Pay" },
        ] as never;
      }),
      broken((r) => {
        r.contextJson.approvedCompanies = [
          { approvedCount: 1, domain: null, name: "Liked Pay", note: "x" },
        ] as never;
      }),
      broken((r) => {
        r.contextJson.learnings = [7] as never;
      }),
      broken((r) => {
        r.contextJson.learnings = ["x".repeat(301)] as never;
      }),
      broken((r) => {
        r.contextJson.learnings = Array.from(
          { length: 51 },
          () => "A line.",
        ) as never;
      }),
      broken((r) => {
        r.outputSchemaJson = [] as unknown as { type: string };
      }),
      broken((r) => {
        r.reasoningEffort = "extreme";
      }),
      { ...emptyBegin("stale"), aiRunId: ids.aiRun },
      { ...emptyBegin("admitted") },
    ]) {
      await expect(
        repository([row]).port.beginAutonomousSourcingTargetListResearch({
          buildId: ids.build,
          claimToken: ids.claimToken,
        }),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends no query for a malformed id", async () => {
    const { execute, port } = repository([beginRow()]);
    await expect(
      port.beginAutonomousSourcingTargetListResearch({
        buildId: ids.build,
        claimToken: "nope",
      }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

const answer = {
  antiPatternExclusions: [
    {
      antiPatternStableKey: "key-agency",
      domain: null,
      name: "Staffing Bureau",
    },
  ],
  clientAffiliates: [
    { domain: "parent.test", name: "Acme Parent", relation: "parent" as const },
  ],
  droppedAntiPatterns: [{ domain: null, name: "Made Up" }],
  recommended: [
    { domain: "quartz.test", name: "Quartz Pay", reason: "Rails." },
  ],
};
const recordCommand = (
  change: Partial<RecordAutonomousSourcingTargetListProposalsCommand> = {},
): RecordAutonomousSourcingTargetListProposalsCommand => ({
  aiRunId: ids.aiRun,
  answer,
  buildId: ids.build,
  cost: { costMicroUsd: 190_000, status: "calculated" },
  errorCode: null,
  inputTokenCount: 12_000,
  outcome: "succeeded",
  outputTokenCount: 3_000,
  ...change,
});

describe("record proposals", () => {
  it("sends the answer as one json document with the priced cost", async () => {
    const { execute, port } = repository([
      {
        exclusionsAdded: 2,
        exclusionsSkipped: 1,
        outcome: "recorded",
        recommendedCount: 1,
      },
    ]);
    expect(
      await port.recordAutonomousSourcingTargetListProposals(recordCommand()),
    ).toEqual({
      exclusionsAdded: 2,
      exclusionsSkipped: 1,
      outcome: "recorded",
      recommendedCount: 1,
    });
    const { text: query, values } = sql(execute);
    expect(query).toContain(
      "from private.record_autonomous_sourcing_target_list_proposals(",
    );
    expect(values).toEqual([
      ids.build,
      ids.aiRun,
      "succeeded",
      JSON.stringify(answer),
      null,
      12_000,
      3_000,
      190_000,
      "calculated",
    ]);
  });

  it("sends a failure with its code and no amount when the cost is unknown", async () => {
    const { execute, port } = repository([
      {
        exclusionsAdded: 0,
        exclusionsSkipped: 0,
        outcome: "recorded",
        recommendedCount: 0,
      },
    ]);
    await port.recordAutonomousSourcingTargetListProposals(
      recordCommand({
        answer: null,
        cost: { status: "unknown" },
        errorCode: "provider_timeout",
        outcome: "provider_failed",
      }),
    );
    expect(sql(execute).values).toEqual([
      ids.build,
      ids.aiRun,
      "provider_failed",
      null,
      "provider_timeout",
      12_000,
      3_000,
      null,
      "unknown",
    ]);
  });

  it("reads a replay, a stale answer and a refusal with no counts", async () => {
    for (const outcome of [
      "replayed",
      "stale",
      "invalid_request",
      "not_found",
    ] as const) {
      expect(
        await repository([
          {
            exclusionsAdded: null,
            exclusionsSkipped: null,
            outcome,
            recommendedCount: null,
          },
        ]).port.recordAutonomousSourcingTargetListProposals(recordCommand()),
      ).toEqual({ outcome });
    }
  });

  it("sends nothing for a command the door could not read", async () => {
    for (const change of [
      { answer: null },
      { errorCode: "provider_timeout" as const },
      { answer: null, errorCode: null, outcome: "provider_failed" as const },
      {
        answer: null,
        errorCode: "provider_timeout" as const,
        outcome: "agent_unavailable" as const,
      },
      { outcome: "other" as unknown as "succeeded" },
      { inputTokenCount: -1 },
      { outputTokenCount: 1.5 },
      { aiRunId: "nope" },
      { cost: { costMicroUsd: -1, status: "calculated" as const } },
    ]) {
      const { execute, port } = repository([]);
      await expect(
        port.recordAutonomousSourcingTargetListProposals(recordCommand(change)),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("refuses an unknown outcome and a half-filled refusal", async () => {
    for (const row of [
      {
        exclusionsAdded: 0,
        exclusionsSkipped: 0,
        outcome: "done",
        recommendedCount: 0,
      },
      {
        exclusionsAdded: 0,
        exclusionsSkipped: 0,
        outcome: "stale",
        recommendedCount: 1,
      },
      {
        exclusionsAdded: null,
        exclusionsSkipped: 0,
        outcome: "recorded",
        recommendedCount: 0,
      },
    ]) {
      await expect(
        repository([row]).port.recordAutonomousSourcingTargetListProposals(
          recordCommand(),
        ),
      ).rejects.toThrow("database unavailable");
    }
  });
});

describe("begin a proposal's lookup", () => {
  it("reads the lookup that fences the call", async () => {
    const { execute, port } = repository([
      { lookupId: ids.lookup, outcome: "admitted" },
    ]);
    expect(
      await port.beginAutonomousSourcingProposalLookup({
        buildId: ids.build,
        claimToken: ids.claimToken,
        proposalId: ids.proposal,
        skipReason: null,
      }),
    ).toEqual({ lookupId: ids.lookup, outcome: "admitted" });
    const { text: query, values } = sql(execute);
    expect(query).toContain(
      "from private.begin_autonomous_sourcing_proposal_lookup(",
    );
    expect(values).toEqual([ids.build, ids.claimToken, ids.proposal, null]);
  });

  it("sends the skip reason, and reads each refusal", async () => {
    const skipped = repository([{ lookupId: null, outcome: "skipped" }]);
    expect(
      await skipped.port.beginAutonomousSourcingProposalLookup({
        buildId: ids.build,
        claimToken: ids.claimToken,
        proposalId: ids.proposal,
        skipReason: "query_refused",
      }),
    ).toEqual({ outcome: "skipped" });
    expect(sql(skipped.execute).values[3]).toBe("query_refused");
    for (const outcome of [
      "already_dispatched",
      "stale",
      "invalid_request",
      "not_found",
      "company_excluded",
      "not_enabled",
      "role_inactive",
      "monthly_cap_reached",
    ] as const) {
      expect(
        await repository([
          { lookupId: null, outcome },
        ]).port.beginAutonomousSourcingProposalLookup({
          buildId: ids.build,
          claimToken: ids.claimToken,
          proposalId: ids.proposal,
          skipReason: null,
        }),
      ).toEqual({ outcome });
    }
  });

  it("sends no query for a malformed id or a skip reason that is not query_refused, and refuses a half-filled answer", async () => {
    for (const change of [
      { proposalId: "nope" },
      { skipReason: "other" as unknown as "query_refused" },
    ]) {
      const { execute, port } = repository([]);
      await expect(
        port.beginAutonomousSourcingProposalLookup({
          buildId: ids.build,
          claimToken: ids.claimToken,
          proposalId: ids.proposal,
          skipReason: null,
          ...change,
        }),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
    for (const row of [
      { lookupId: ids.lookup, outcome: "stale" },
      { lookupId: null, outcome: "admitted" },
      { lookupId: null, outcome: "elsewhere" },
    ]) {
      await expect(
        repository([row]).port.beginAutonomousSourcingProposalLookup({
          buildId: ids.build,
          claimToken: ids.claimToken,
          proposalId: ids.proposal,
          skipReason: null,
        }),
      ).rejects.toThrow("database unavailable");
    }
  });
});

describe("release, complete, fail and dead letter", () => {
  const command = { buildId: ids.build, claimToken: ids.claimToken };

  it("releases a claim", async () => {
    expect(
      await repository([
        { outcome: "released" },
      ]).port.releaseAutonomousSourcingTargetListBuild(command),
    ).toEqual({ outcome: "released" });
    expect(
      await repository([
        { outcome: "stale" },
      ]).port.releaseAutonomousSourcingTargetListBuild(command),
    ).toEqual({ outcome: "stale" });
    await expect(
      repository([
        { outcome: "elsewhere" },
      ]).port.releaseAutonomousSourcingTargetListBuild(command),
    ).rejects.toThrow("database unavailable");
  });

  it("notes the answer's detail as one json document and reads a closed outcome", async () => {
    const detail = {
      drops: { name_unusable: 1 },
      issues: [{ code: "name_unusable", path: "recommended.0" }],
      kept: null,
      reason: "output_invalid",
      received: null,
      result: "invalid",
      schemaVersion: 1,
    } as never;
    const { execute, port } = repository([{ outcome: "recorded" }]);
    expect(
      await port.noteAutonomousSourcingTargetListAnswer({
        aiRunId: ids.aiRun,
        buildId: ids.build,
        detail,
      }),
    ).toEqual({ outcome: "recorded" });
    const values = execute.mock.calls[0]!.slice(1);
    expect(values).toEqual([ids.build, ids.aiRun, JSON.stringify(detail)]);
    for (const outcome of ["replayed", "invalid_request", "not_found"]) {
      expect(
        await repository([
          { outcome },
        ]).port.noteAutonomousSourcingTargetListAnswer({
          aiRunId: ids.aiRun,
          buildId: ids.build,
          detail,
        }),
      ).toEqual({ outcome });
    }
    await expect(
      repository([
        { outcome: "elsewhere" },
      ]).port.noteAutonomousSourcingTargetListAnswer({
        aiRunId: ids.aiRun,
        buildId: ids.build,
        detail,
      }),
    ).rejects.toThrow("database unavailable");
    const refused = repository([{ outcome: "recorded" }]);
    await expect(
      refused.port.noteAutonomousSourcingTargetListAnswer({
        aiRunId: "nope",
        buildId: ids.build,
        detail,
      }),
    ).rejects.toThrow("database unavailable");
    expect(refused.execute).not.toHaveBeenCalled();
  });

  it("completes a build and reads the counts and the cycle's outcome", async () => {
    const { execute, port } = repository([
      {
        addedCount: 2,
        cycleStartOutcome: "opened",
        mergedCount: 1,
        notCheckedCount: 0,
        notConfirmedCount: 3,
        outcome: "completed",
      },
    ]);
    expect(
      await port.completeAutonomousSourcingTargetListBuild(command),
    ).toEqual({
      addedCount: 2,
      cycleStartOutcome: "opened",
      mergedCount: 1,
      notCheckedCount: 0,
      notConfirmedCount: 3,
      outcome: "completed",
    });
    expect(sql(execute).text).toContain(
      "from private.complete_autonomous_sourcing_target_list_build_v2(",
    );
  });

  it("reads a replay with its outcome, a refusal with nothing, and a half-filled answer is refused", async () => {
    const empty = {
      addedCount: null,
      cycleStartOutcome: null,
      mergedCount: null,
      notCheckedCount: null,
      notConfirmedCount: null,
    };
    expect(
      await repository([
        { ...empty, cycleStartOutcome: "cycle_active", outcome: "replayed" },
      ]).port.completeAutonomousSourcingTargetListBuild(command),
    ).toEqual({ cycleStartOutcome: "cycle_active", outcome: "replayed" });
    for (const outcome of ["stale", "invalid_state", "not_found"] as const) {
      expect(
        await repository([
          { ...empty, outcome },
        ]).port.completeAutonomousSourcingTargetListBuild(command),
      ).toEqual({ outcome });
    }
    for (const row of [
      { ...empty, cycleStartOutcome: "elsewhere", outcome: "replayed" },
      { ...empty, cycleStartOutcome: "opened", outcome: "stale" },
      { ...empty, addedCount: 1, outcome: "stale" },
      { ...empty, outcome: "completed" },
    ]) {
      await expect(
        repository([row]).port.completeAutonomousSourcingTargetListBuild(
          command,
        ),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("fails a build with a closed reason and reads the cycle's outcome", async () => {
    const { execute, port } = repository([
      { cycleStartOutcome: "no_target_companies", outcome: "failed" },
    ]);
    expect(
      await port.failAutonomousSourcingTargetListBuild({
        ...command,
        errorCode: "prompt_unavailable",
      }),
    ).toEqual({ cycleStartOutcome: "no_target_companies", outcome: "failed" });
    expect(sql(execute).values).toEqual([
      ids.build,
      ids.claimToken,
      "prompt_unavailable",
    ]);
    for (const outcome of ["stale", "invalid_request", "not_found"] as const) {
      expect(
        await repository([
          { cycleStartOutcome: null, outcome },
        ]).port.failAutonomousSourcingTargetListBuild({
          ...command,
          errorCode: "output_invalid",
        }),
      ).toEqual({ outcome });
    }
  });

  it("sends no query for a reason outside the closed list, and one the worker may not give", async () => {
    for (const errorCode of [
      "something_else",
      "workflow_retries_exhausted",
    ] as const) {
      const { execute, port } = repository([]);
      await expect(
        port.failAutonomousSourcingTargetListBuild({
          ...command,
          errorCode: errorCode as "output_invalid",
        }),
      ).rejects.toThrow("database unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("dead-letters a build, and reads a replay, not found and a busy lease with its end", async () => {
    const { execute, port } = repository([
      { outcome: "dead_lettered", retryAt: null },
    ]);
    expect(
      await port.deadLetterAutonomousSourcingTargetListBuild(ids.build),
    ).toEqual({ outcome: "dead_lettered" });
    expect(sql(execute).values).toEqual([ids.build]);
    for (const outcome of ["replayed", "not_found"] as const) {
      expect(
        await repository([
          { outcome, retryAt: null },
        ]).port.deadLetterAutonomousSourcingTargetListBuild(ids.build),
      ).toEqual({ outcome });
    }
    expect(
      await repository([
        { outcome: "busy", retryAt: new Date("2026-11-21T12:11:00.000Z") },
      ]).port.deadLetterAutonomousSourcingTargetListBuild(ids.build),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-21T12:11:00.000Z" });
    for (const row of [
      { outcome: "busy", retryAt: null },
      { outcome: "replayed", retryAt: new Date() },
      { outcome: "elsewhere", retryAt: null },
    ]) {
      await expect(
        repository([row]).port.deadLetterAutonomousSourcingTargetListBuild(
          ids.build,
        ),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("answers an unavailable database with the caller's error, whatever it said", async () => {
    const execute = vi
      .fn<AutonomousSourcingTargetListBuildQueryExecutor>()
      .mockRejectedValue(new Error("Quartz Pay secret detail"));
    const port = createAutonomousSourcingTargetListBuildWorkerRepository(
      execute,
      error,
    );
    await expect(
      port.claimAutonomousSourcingTargetListBuild(ids.build),
    ).rejects.toThrow("database unavailable");
  });
});

describe("runtime guards", () => {
  beforeEach(() => {
    prisma.query.mockReset();
  });
  const url = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";
  const command = { buildId: ids.build, claimToken: ids.claimToken };

  async function callEveryDoor(
    database: ReturnType<typeof createDatabase>,
  ): Promise<void> {
    for (const call of [
      () => database.claimAutonomousSourcingTargetListBuild(ids.build),
      () => database.beginAutonomousSourcingTargetListResearch(command),
      () =>
        database.recordAutonomousSourcingTargetListProposals(recordCommand()),
      () =>
        database.beginAutonomousSourcingProposalLookup({
          ...command,
          proposalId: ids.proposal,
          skipReason: null,
        }),
      () =>
        database.noteAutonomousSourcingTargetListAnswer({
          aiRunId: ids.aiRun,
          buildId: ids.build,
          detail: {} as never,
        }),
      () => database.releaseAutonomousSourcingTargetListBuild(command),
      () => database.completeAutonomousSourcingTargetListBuild(command),
      () =>
        database.failAutonomousSourcingTargetListBuild({
          ...command,
          errorCode: "output_invalid",
        }),
      () => database.deadLetterAutonomousSourcingTargetListBuild(ids.build),
    ]) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
  }

  it("keeps the nine doors to the worker runtime", async () => {
    for (const runtime of [
      "web",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await callEveryDoor(database);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("refuses the eight doors on a closed handle", async () => {
    const worker = createDatabase(url, { runtime: "worker" });
    await worker.close();
    await callEveryDoor(worker);
    expect(prisma.query).not.toHaveBeenCalled();
  });
});

describe("text lengths are counted in code points, as the database counts them", () => {
  // One code point that takes two UTF-16 units, so a value at its limit is twice as long as
  // `.length` says.
  const astral = (count: number) => "😀".repeat(count);
  const begin = (mutate: (row: ReturnType<typeof beginRow>) => void) => {
    const row = beginRow();
    mutate(row);
    return repository([row]).port.beginAutonomousSourcingTargetListResearch({
      buildId: ids.build,
      claimToken: ids.claimToken,
    });
  };
  const approved = (name: string, domain: string | null = null) =>
    [{ approvedCount: 2, domain, name }] as never;

  it("reads an approved company whose name and domain are astral text at their limits", async () => {
    // A stored name may be 300 code points, and the request builder cuts it afterwards.
    const begun = await begin((row) => {
      row.contextJson.approvedCompanies = approved(astral(300), astral(253));
    });
    expect(begun).toMatchObject({
      context: {
        approvedCompanies: [
          { approvedCount: 2, domain: astral(253), name: astral(300) },
        ],
      },
      outcome: "admitted",
    });
  });

  it("refuses an approved company one code point past its limits", async () => {
    await expect(
      begin((row) => {
        row.contextJson.approvedCompanies = approved(astral(301));
      }),
    ).rejects.toThrow("database unavailable");
    await expect(
      begin((row) => {
        row.contextJson.approvedCompanies = approved("Liked Pay", astral(254));
      }),
    ).rejects.toThrow("database unavailable");
  });

  it("reads astral learnings, Role Brain items, anti-pattern text and keys, and a job description at their limits", async () => {
    const begun = await begin((row) => {
      row.contextJson.learnings = [astral(300)] as never;
      row.contextJson.roleBrain.mustHaves = [text(astral(1_256))] as never;
      row.contextJson.roleBrain.antiPatterns = [
        { stableKey: astral(128), text: astral(1_256) },
      ];
      row.contextJson.companyBrain = [
        { section: "what_they_do", text: astral(1_256) },
      ];
      row.contextJson.jobDescription = astral(12_256);
    });
    expect(begun).toMatchObject({ outcome: "admitted" });
  });

  it("refuses each of them one code point past its limit", async () => {
    for (const mutate of [
      (row: ReturnType<typeof beginRow>) => {
        row.contextJson.learnings = [astral(301)] as never;
      },
      (row: ReturnType<typeof beginRow>) => {
        row.contextJson.roleBrain.mustHaves = [text(astral(1_257))] as never;
      },
      (row: ReturnType<typeof beginRow>) => {
        row.contextJson.roleBrain.antiPatterns = [
          { stableKey: astral(129), text: "x" },
        ];
      },
      (row: ReturnType<typeof beginRow>) => {
        row.contextJson.companyBrain = [
          { section: "what_they_do", text: astral(1_257) },
        ];
      },
      (row: ReturnType<typeof beginRow>) => {
        row.contextJson.jobDescription = astral(12_257);
      },
    ])
      await expect(begin(mutate)).rejects.toThrow("database unavailable");
  });

  it("reads a pending proposal whose name and query are astral text at their limits, and refuses one past them", async () => {
    const pending = (name: string, queryText: string) =>
      repository([
        claimRow({
          pendingProposalsJson: [
            { domain: astral(253), name, proposalId: ids.proposal, queryText },
          ],
        }),
      ]).port.claimAutonomousSourcingTargetListBuild(ids.build);
    expect(await pending(astral(200), astral(200))).toMatchObject({
      outcome: "claimed",
      pendingProposals: [{ name: astral(200), queryText: astral(200) }],
    });
    await expect(pending(astral(201), "q")).rejects.toThrow(
      "database unavailable",
    );
    await expect(pending("n", astral(201))).rejects.toThrow(
      "database unavailable",
    );
  });
});
