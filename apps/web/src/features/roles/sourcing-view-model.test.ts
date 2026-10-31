// @vitest-environment node
import { describe, expect, it } from "vitest";

import type {
  SourcingChatTurnSnapshot,
  SourcingWorkspaceSnapshot,
} from "@provena/application";
import { sourcingSearchSpecSchema } from "@provena/contracts";

import { toSourcingWorkspaceView } from "@/features/roles/sourcing-view-model";

const roleId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";
const strategyId = "33333333-3333-4333-8333-333333333333";
const otherStrategyId = "44444444-4444-4444-8444-444444444444";
const runId = "55555555-5555-4555-8555-555555555555";

function threadSnapshot(
  id: string,
  threadNumber: number,
  overrides: Partial<SourcingWorkspaceSnapshot["threads"][number]> = {},
): SourcingWorkspaceSnapshot["threads"][number] {
  return Object.freeze({
    approved: false,
    archivedAt: null,
    archivedByName: null,
    createdAt: new Date("2026-10-01T00:00:00.000Z"),
    hasActiveTurn: false,
    id,
    lastActivityAt: new Date("2026-10-02T00:00:00.000Z"),
    lockVersion: BigInt(threadNumber),
    newestRunSource: null,
    threadNumber,
    title: null,
    ...overrides,
  });
}

function activeRunIn(
  owner: string,
): NonNullable<SourcingWorkspaceSnapshot["activeRun"]> {
  return Object.freeze({
    runId,
    runNumber: 4,
    status: "running" as const,
    strategyId: owner,
    threadNumber: owner === strategyId ? 1 : 2,
    threadTitle: owner === strategyId ? "Fintech SDRs" : "NYC sellers",
  });
}

const checklistV2Spec = sourcingSearchSpecSchema.parse({
  kind: "checklist",
  schemaVersion: 2,
  queryPlan: {
    schemaVersion: 1,
    variants: [{ query: "SDRs in New York", numResults: 10 }],
  },
  ranking: [],
  requirements: [],
  definitions: [],
  notes: { assumptions: [], answers: [] },
});

const checklistV1Spec = sourcingSearchSpecSchema.parse({
  kind: "checklist",
  schemaVersion: 1,
  filters: [
    {
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: ["Account Executive"],
    },
  ],
  ranking: [],
  sort: "stable",
  requirements: [],
  definitions: [],
  notes: { assumptions: [], answers: [] },
});

function snapshot(
  overrides: Partial<SourcingWorkspaceSnapshot> = {},
): SourcingWorkspaceSnapshot {
  return Object.freeze({
    activeRun: null,
    approval: null,
    currentVersion: Object.freeze({
      changeReason: null,
      createdAt: new Date("2026-09-17T12:00:00.000Z"),
      createdByName: "Sam Whitfield",
      criteriaDisplayText: "tenure stability (high)",
      filtersDisplayText: "current title includes X",
      id: versionId,
      promptText: "Founding AEs in New York.",
      queryPlan: null,
      source: "prompt_generated",
      spec: checklistV2Spec,
      versionNumber: 3,
    }),
    currentVersionId: versionId,
    latestApprovedVersionId: null,
    latestEstimate: null,
    latestRun: null,
    lockVersion: BigInt(2),
    roleBrainApproved: true,
    runActive: false,
    strategyId,
    threads: [threadSnapshot(strategyId, 1, { title: "Fintech SDRs" })],
    turns: [] as const,
    ...overrides,
  });
}

function turnSnapshot(
  overrides: Partial<SourcingChatTurnSnapshot> = {},
): SourcingChatTurnSnapshot {
  return Object.freeze({
    agentReply: "I set up a search for founding AEs.",
    analysis: null,
    answers: null,
    assumptions: [],
    baseVersionId: null,
    baseVersionNumber: null,
    completedAt: new Date("2026-09-18T00:05:00.000Z"),
    components: [],
    costMicroUsd: 0,
    createdAt: new Date("2026-09-18T00:00:00.000Z"),
    envelopeVersion: 6,
    estimate: null,
    errorCode: null,
    id: "66666666-6666-4666-8666-666666666666",
    kind: "message",
    memberMessage: "Find founding AEs",
    preview: null,
    progressDetail: null,
    progressLabel: "drafting_filters",
    questions: null,
    resultVersionId: versionId,
    status: "succeeded",
    turnIntent: "answer",
    webSources: [],
    ...overrides,
  });
}

function latestRunSnapshot(
  overrides: Partial<NonNullable<SourcingWorkspaceSnapshot["latestRun"]>> = {},
): NonNullable<SourcingWorkspaceSnapshot["latestRun"]> {
  return Object.freeze({
    batchSize: 100,
    companyCreditsUsedMilli: 0,
    completedAt: new Date("2026-10-02T00:10:00.000Z"),
    costCapMicroUsd: 2_500_000,
    costMicroUsd: 97_000,
    createdAt: new Date("2026-10-02T00:05:00.000Z"),
    creditCapMilli: null,
    creditsKnown: false,
    creditsUsedMilli: null,
    failureCode: null,
    findMore: Object.freeze({ available: false, reason: "not_completed" }),
    hiddenCount: null,
    id: runId,
    lineageKind: null,
    lineageScanPoolAsOfDate: null,
    lineageScanVersionId: versionId,
    matchCount: null,
    nearMissCount: null,
    netNewCount: 0,
    notRecheckedCount: null,
    pageCount: 0,
    parentRunId: null,
    pendingJudgementCount: 0,
    poolTotalCount: null,
    queryVariantCap: 3,
    recheckedCount: null,
    requestedMatchCount: null,
    requirementPassCounts: [],
    resultMatchCount: 0,
    resultNearMissCount: 0,
    returnedCount: 0,
    runNumber: 1,
    scannedCount: null,
    source: "exa_search",
    status: "completed",
    stopReason: null,
    strategyVersionId: versionId,
    ...overrides,
  }) as NonNullable<SourcingWorkspaceSnapshot["latestRun"]>;
}

describe("toSourcingWorkspaceView locking (D9)", () => {
  it("leaves a thread with no strategy yet unlocked", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        currentVersion: null,
        currentVersionId: null,
        lockVersion: null,
      }),
      roleId,
    );
    expect(view.locked).toBe(false);
  });

  it("leaves a checklist v2 strategy with no search run unlocked", () => {
    expect(toSourcingWorkspaceView(snapshot(), roleId).locked).toBe(false);
  });

  it("locks a thread whose strategy is not a checklist v2 spec", () => {
    const base = snapshot();
    const view = toSourcingWorkspaceView(
      snapshot({
        currentVersion: Object.freeze({
          ...base.currentVersion!,
          spec: checklistV1Spec,
        }),
      }),
      roleId,
    );
    expect(view.locked).toBe(true);
  });

  it("locks a thread whose newest search run is a Crust run", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        threads: [
          threadSnapshot(strategyId, 1, { newestRunSource: "crust_search" }),
        ],
      }),
      roleId,
    );
    expect(view.locked).toBe(true);
  });

  it("leaves a thread unlocked when its newest run is an Exa run", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        threads: [
          threadSnapshot(strategyId, 1, { newestRunSource: "exa_search" }),
        ],
      }),
      roleId,
    );
    expect(view.locked).toBe(false);
  });

  it("reads another thread's Crust run as that thread's lock, not this one's", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        threads: [
          threadSnapshot(strategyId, 1),
          threadSnapshot(otherStrategyId, 2, {
            newestRunSource: "crust_search",
          }),
        ],
      }),
      roleId,
    );
    expect(view.locked).toBe(false);
  });
});

describe("toSourcingWorkspaceView turns", () => {
  it("passes a kept preview's match count and samples through", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        turns: [
          turnSnapshot({
            preview: {
              matchCount: 1_240,
              matchCountRelation: null,
              samples: [
                {
                  currentCompanyName: "Fake Fintech Co",
                  currentTitle: "Founding Account Executive",
                  fullName: "Fake Preview Person",
                  linkedinUrl:
                    "https://www.linkedin.com/in/fake-preview-person",
                },
              ],
            },
          }),
        ],
      }),
      roleId,
    );
    expect(view.turns[0]?.preview).toEqual({
      matchCount: 1_240,
      matchCountRelation: null,
      samples: [
        {
          currentCompanyName: "Fake Fintech Co",
          currentTitle: "Founding Account Executive",
          fullName: "Fake Preview Person",
          linkedinUrl: "https://www.linkedin.com/in/fake-preview-person",
        },
      ],
    });
  });

  it("maps a turn with no kept preview to a null preview", () => {
    const view = toSourcingWorkspaceView(
      snapshot({ turns: [turnSnapshot({ preview: null })] }),
      roleId,
    );
    expect(view.turns[0]?.preview).toBeNull();
  });

  it("carries a turn's intent, envelope, components and cost", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        turns: [
          turnSnapshot({
            components: [
              { kind: "text", paragraphs: ["Done."] },
              { kind: "unsupported" },
            ],
            costMicroUsd: 1_250,
            envelopeVersion: 6,
            turnIntent: "answer",
          }),
        ],
      }),
      roleId,
    );
    expect(view.turns[0]).toMatchObject({
      components: [
        { kind: "text", paragraphs: ["Done."] },
        { kind: "unsupported" },
      ],
      costMicroUsd: 1_250,
      envelopeVersion: 6,
      intent: "answer",
      isSystem: false,
    });
  });

  it("carries a stored v6 clarify turn's questions, defaulting a question that names none", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        turns: [
          turnSnapshot({
            components: [
              {
                kind: "question_options",
                questions: [
                  {
                    allowFreeText: true,
                    defaultOptionId: null,
                    id: "location-scope",
                    options: [
                      { id: "metro", label: "The metro area" },
                      { id: "city", label: "The city only" },
                    ],
                    prompt: "Which locations count?",
                  },
                ],
              },
            ],
            questions: [
              {
                defaultOptionId: "metro",
                id: "location-scope",
                options: [
                  { id: "metro", label: "The metro area" },
                  { id: "city", label: "The city only" },
                ],
                prompt: "Which locations count?",
              },
            ],
            turnIntent: "clarify",
          }),
        ],
      }),
      roleId,
    );
    expect(view.turns[0]).toMatchObject({
      components: [{ kind: "question_options" }],
      intent: "clarify",
      questions: [{ id: "location-scope", prompt: "Which locations count?" }],
    });
  });

  it("reads a free-text answer by the words the Member typed", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        turns: [
          turnSnapshot({
            answers: [
              {
                label: "The metro area",
                optionId: "metro",
                prompt: "Which locations count?",
                questionId: "location-scope",
                text: null,
              },
              {
                label: null,
                optionId: null,
                prompt: "Anything else?",
                questionId: "anything-else",
                text: "No finance companies",
              },
            ],
            turnIntent: null,
          }),
        ],
      }),
      roleId,
    );
    expect(view.turns[0]?.answers).toEqual([
      {
        label: "The metro area",
        optionId: "metro",
        prompt: "Which locations count?",
        questionId: "location-scope",
      },
      {
        label: "No finance companies",
        optionId: null,
        prompt: "Anything else?",
        questionId: "anything-else",
      },
    ]);
  });

  it("reads a system turn as having no Member message", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        turns: [
          turnSnapshot({
            agentReply: null,
            components: [{ kind: "text", paragraphs: ["Searching."] }],
            memberMessage: null,
            turnIntent: "system",
          }),
        ],
      }),
      roleId,
    );
    expect(view.turns[0]).toMatchObject({
      isSystem: true,
      memberMessage: null,
    });
  });

  it("reads a turn written before the Exa chat as having no intent or components", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        turns: [turnSnapshot({ envelopeVersion: 5, turnIntent: null })],
      }),
      roleId,
    );
    expect(view.turns[0]).toMatchObject({
      components: [],
      envelopeVersion: 5,
      intent: null,
      isSystem: false,
    });
  });

  it("leaves an analysis out of the transcript", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        turns: [
          turnSnapshot({ id: "77777777-7777-4777-8777-777777777777" }),
          turnSnapshot({ kind: "analysis" }),
        ],
      }),
      roleId,
    );
    expect(view.turns.map((turn) => turn.id)).toEqual([
      "77777777-7777-4777-8777-777777777777",
    ]);
  });

  it("is busy while any turn is pending or processing, even an analysis", () => {
    const idle = toSourcingWorkspaceView(
      snapshot({ turns: [turnSnapshot()] }),
      roleId,
    );
    expect(idle.hasActiveTurn).toBe(false);
    expect(idle.activeTurn).toBeNull();
    const pending = toSourcingWorkspaceView(
      snapshot({ turns: [turnSnapshot({ status: "pending" })] }),
      roleId,
    );
    expect(pending.hasActiveTurn).toBe(true);
    expect(pending.turns[0]?.isActive).toBe(true);
    expect(pending.activeTurn).toMatchObject({
      id: pending.turns[0]?.id,
      status: "pending",
    });
    const analyzing = toSourcingWorkspaceView(
      snapshot({
        turns: [turnSnapshot({ kind: "analysis", status: "processing" })],
      }),
      roleId,
    );
    expect(analyzing.hasActiveTurn).toBe(true);
    expect(analyzing.turns).toEqual([]);
    // The transcript leaves it out, but the poller and the Stop control read
    // it, so they agree with the closed composer.
    expect(analyzing.activeTurn).toMatchObject({ status: "processing" });
  });
});

describe("toSourcingWorkspaceView runs", () => {
  it("has no run until a search has been requested", () => {
    const view = toSourcingWorkspaceView(snapshot(), roleId);
    expect(view.latestRun).toBeNull();
    expect(view.activeRun).toBeNull();
    expect(view.runActive).toBe(false);
  });

  it("carries the latest run's source and what it spent", () => {
    const view = toSourcingWorkspaceView(
      snapshot({ latestRun: latestRunSnapshot() }),
      roleId,
    );
    expect(view.latestRun).toEqual({
      cardCount: null,
      completedAt: "2026-10-02T00:10:00.000Z",
      costCapMicroUsd: 2_500_000,
      costMicroUsd: 97_000,
      createdAt: "2026-10-02T00:05:00.000Z",
      failureCode: null,
      id: runId,
      queryVariantCap: 3,
      runNumber: 1,
      source: "exa_search",
      status: "completed",
      strategyVersionId: versionId,
    });
  });

  it("says whether the viewed chat owns the Role's active search", () => {
    const owned = toSourcingWorkspaceView(
      snapshot({ activeRun: activeRunIn(strategyId), runActive: true }),
      roleId,
    );
    expect(owned.activeRun).toMatchObject({
      ownedByViewedThread: true,
      runId,
    });
    const elsewhere = toSourcingWorkspaceView(
      snapshot({ activeRun: activeRunIn(otherStrategyId), runActive: true }),
      roleId,
    );
    expect(elsewhere.activeRun?.ownedByViewedThread).toBe(false);
    expect(elsewhere.runActive).toBe(true);
  });
});

describe("toSourcingWorkspaceView chats", () => {
  it("lists every chat with its lock and says which one is viewed", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        threads: [
          threadSnapshot(strategyId, 1, { title: "Fintech SDRs" }),
          threadSnapshot(otherStrategyId, 2),
        ],
      }),
      roleId,
    );
    expect(view.threadId).toBe(strategyId);
    expect(view.threadTitle).toBe("Fintech SDRs");
    expect(view.threadNumber).toBe(1);
    expect(view.threadLockVersion).toBe("1");
    expect(view.threadArchived).toBe(false);
    expect(view.threads.map((thread) => thread.id)).toEqual([
      strategyId,
      otherStrategyId,
    ]);
    expect(view.threads[1]?.title).toBeNull();
    expect(view.threadNotFound).toBe(false);
  });

  it("reads an archived chat as read-only and keeps it out of the open count", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        threads: [
          threadSnapshot(strategyId, 1, {
            archivedAt: new Date("2026-10-05T00:00:00.000Z"),
            archivedByName: "Sam Whitfield",
            title: "Fintech SDRs",
          }),
        ],
      }),
      roleId,
    );
    expect(view.threadArchived).toBe(true);
    expect(view.threads[0]?.archivedAt).toBe("2026-10-05T00:00:00.000Z");
    expect(view.threadsBlockedReason).toBeNull();
  });

  it("blocks another chat at ten open chats and not before", () => {
    const open = (count: number) =>
      toSourcingWorkspaceView(
        snapshot({
          threads: Array.from({ length: count }, (_, index) =>
            threadSnapshot(
              index === 0
                ? strategyId
                : `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
              index + 1,
            ),
          ),
        }),
        roleId,
      );
    expect(open(9).threadsBlockedReason).toBeNull();
    expect(open(10).threadsBlockedReason).toBe("limit_reached");
    expect(open(10).threadLimit).toBe(10);
  });

  it("marks a chat running when it has a turn in flight or owns the active search", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        activeRun: activeRunIn(otherStrategyId),
        runActive: true,
        threads: [
          threadSnapshot(strategyId, 1),
          threadSnapshot(otherStrategyId, 2),
          threadSnapshot("88888888-8888-4888-8888-888888888888", 3, {
            hasActiveTurn: true,
          }),
          threadSnapshot("99999999-9999-4999-8999-999999999999", 4),
        ],
      }),
      roleId,
    );
    expect(view.threads.map((thread) => thread.running)).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });

  it("carries each chat's newest run source", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        threads: [
          threadSnapshot(strategyId, 1, { newestRunSource: "exa_search" }),
          threadSnapshot(otherStrategyId, 2, {
            newestRunSource: "crust_search",
          }),
        ],
      }),
      roleId,
    );
    expect(view.threads.map((thread) => thread.newestRunSource)).toEqual([
      "exa_search",
      "crust_search",
    ]);
  });

  it("carries a stale ?thread= notice", () => {
    const view = toSourcingWorkspaceView(snapshot(), roleId, {
      threadNotFound: true,
    });
    expect(view.threadNotFound).toBe(true);
  });

  it("has no chat at all for a Role that has never been chatted with", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        currentVersion: null,
        currentVersionId: null,
        lockVersion: null,
        strategyId: null,
        threads: [],
      }),
      roleId,
    );
    expect(view.threadId).toBeNull();
    expect(view.threadLockVersion).toBeNull();
    expect(view.threads).toEqual([]);
    expect(view.versionMeta).toBeNull();
    expect(view.locked).toBe(false);
  });

  it("carries the approval gate and the current version's facts", () => {
    const view = toSourcingWorkspaceView(
      snapshot({ roleBrainApproved: false }),
      roleId,
    );
    expect(view.brainApproved).toBe(false);
    expect(view.currentVersionId).toBe(versionId);
    expect(view.lockVersion).toBe("2");
    expect(view.versionMeta).toEqual({
      createdAt: "2026-09-17T12:00:00.000Z",
      createdByName: "Sam Whitfield",
      source: "prompt_generated",
      versionNumber: 3,
    });
  });
});

describe("toSourcingWorkspaceView candidate cards (PRO-489)", () => {
  const statusTurnId = "77777777-7777-4777-8777-777777777777";
  const newerStatusTurnId = "88888888-8888-4888-8888-888888888888";
  const otherRunId = "99999999-9999-4999-8999-999999999999";
  const statusTurn = (id: string, forRunId: string) =>
    turnSnapshot({
      components: [
        {
          kind: "run_status",
          runId: forRunId,
          steps: [{ code: "searching", detailCount: null }],
        },
      ],
      id,
      memberMessage: null,
      turnIntent: "system",
    });
  const cardsFor = (
    components: readonly { kind: string }[],
  ): readonly { kind: string }[] =>
    components.filter((component) => component.kind === "candidate_cards");

  it("hangs a finished run's cards on its newest status turn", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        latestRun: latestRunSnapshot(),
        turns: [
          statusTurn(statusTurnId, runId),
          statusTurn(newerStatusTurnId, runId),
        ],
      }),
      roleId,
    );
    expect(view.cardsRun).toEqual({
      runId,
      strategyVersionId: versionId,
      turnId: newerStatusTurnId,
    });
    expect(cardsFor(view.turns[0]?.components ?? [])).toEqual([]);
    expect(view.turns[1]?.components.at(-1)).toEqual({
      kind: "candidate_cards",
      runId,
      strategyVersionId: versionId,
    });
  });

  it("ignores a status turn that names another run", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        latestRun: latestRunSnapshot(),
        turns: [statusTurn(statusTurnId, otherRunId)],
      }),
      roleId,
    );
    expect(view.cardsRun).toEqual({
      runId,
      strategyVersionId: versionId,
      turnId: null,
    });
    expect(view.turns.flatMap((turn) => cardsFor(turn.components))).toEqual([]);
  });

  it("gives a run with no status turn cards that hang on none", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        latestRun: latestRunSnapshot({ source: "crust_search" }),
        turns: [turnSnapshot()],
      }),
      roleId,
    );
    expect(view.cardsRun?.turnId).toBeNull();
    expect(view.turns.flatMap((turn) => cardsFor(turn.components))).toEqual([]);
  });

  it.each([
    ["evaluating", { status: "evaluating" as const }],
    [
      "failed on unfinished judgement",
      {
        failureCode: "sourcing_scoring_incomplete" as const,
        status: "failed" as const,
      },
    ],
  ])("shows cards for a run that is %s", (_name, overrides) => {
    const view = toSourcingWorkspaceView(
      snapshot({ latestRun: latestRunSnapshot(overrides) }),
      roleId,
    );
    expect(view.cardsRun?.runId).toBe(runId);
  });

  it.each([
    ["queued", { status: "queued" as const }],
    ["running", { status: "running" as const }],
    ["cancelled", { status: "cancelled" as const }],
    [
      "failed for another reason",
      {
        failureCode: "provider_unavailable" as const,
        status: "failed" as const,
      },
    ],
  ])("shows no cards for a run that is %s", (_name, overrides) => {
    const view = toSourcingWorkspaceView(
      snapshot({
        latestRun: latestRunSnapshot(overrides),
        turns: [statusTurn(statusTurnId, runId)],
      }),
      roleId,
    );
    expect(view.cardsRun).toBeNull();
    expect(view.turns.flatMap((turn) => cardsFor(turn.components))).toEqual([]);
  });

  it("counts the matches and near misses a run shows", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        latestRun: latestRunSnapshot({ matchCount: 6, nearMissCount: 2 }),
      }),
      roleId,
    );
    expect(view.latestRun?.cardCount).toBe(8);
  });

  it("shows no cards before any search", () => {
    expect(toSourcingWorkspaceView(snapshot(), roleId).cardsRun).toBeNull();
  });
});
