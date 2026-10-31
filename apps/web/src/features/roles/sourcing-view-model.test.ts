// @vitest-environment node
import { describe, expect, it } from "vitest";

import type {
  SourcingChatTurnSnapshot,
  SourcingWorkspaceSnapshot,
} from "@provena/application";
import { sourcingSearchSpecSchema } from "@provena/contracts";

import type { LinkedInImportDisplay } from "@/features/roles/linkedin-import-view-model";
import {
  interleaveSourcingImports,
  isSourcingThreadLocked,
  toSourcingWorkspaceView,
  withSourcingActivation,
  withSourcingImports,
  type SourcingChatTurnView,
} from "@/features/roles/sourcing-view-model";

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
      evaluationJobId: null,
      failureCode: null,
      findMoreAvailable: false,
      id: runId,
      queryVariantCap: 3,
      runNumber: 1,
      source: "exa_search",
      status: "completed",
      stopReason: null,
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

const proposalComponent = Object.freeze({
  additions: [{ end: 24, start: 10 }],
  assumptions: [],
  kind: "proposal" as const,
  promptText: "Find SDRs in New York or willing to move.",
});

const secondVersionId = "77777777-7777-4777-8777-777777777777";

function proposalTurn(
  id: string,
  resultVersionId: string | null,
  overrides: Partial<SourcingChatTurnSnapshot> = {},
) {
  return turnSnapshot({
    components: [proposalComponent],
    id,
    resultVersionId,
    turnIntent: "proposal",
    ...overrides,
  });
}

describe("toSourcingWorkspaceView proposals", () => {
  const firstTurnId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const secondTurnId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  it("reads the current version, until it is approved, as pending", () => {
    const view = toSourcingWorkspaceView(
      snapshot({ turns: [proposalTurn(firstTurnId, versionId)] }),
      roleId,
    );
    expect(view.turns[0]).toMatchObject({
      proposalNumber: 1,
      proposalState: "pending",
      resultVersionId: versionId,
    });
  });

  it("reads the current version the approval pointer names as approved", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        latestApprovedVersionId: versionId,
        turns: [proposalTurn(firstTurnId, versionId)],
      }),
      roleId,
    );
    expect(view.turns[0]?.proposalState).toBe("approved");
    expect(view.latestApprovedVersionId).toBe(versionId);
  });

  it("reads a card whose version is no longer current, with no newer proposal on the page, as stale", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        currentVersionId: secondVersionId,
        turns: [proposalTurn(firstTurnId, versionId)],
      }),
      roleId,
    );
    expect(view.turns[0]?.proposalState).toBe("stale");
  });

  it("does not read an approval of another version as this card's", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        currentVersionId: secondVersionId,
        latestApprovedVersionId: versionId,
        turns: [proposalTurn(firstTurnId, versionId)],
      }),
      roleId,
    );
    expect(view.turns[0]?.proposalState).toBe("stale");
  });

  it("reads a card a later proposal replaced as superseded and numbers the proposals in order", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        currentVersionId: secondVersionId,
        latestApprovedVersionId: versionId,
        turns: [
          proposalTurn(firstTurnId, versionId),
          turnSnapshot({ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }),
          proposalTurn(secondTurnId, secondVersionId),
        ],
      }),
      roleId,
    );
    expect(view.turns.map((turn) => turn.proposalState)).toEqual([
      "superseded",
      null,
      "pending",
    ]);
    expect(view.turns.map((turn) => turn.proposalNumber)).toEqual([1, null, 2]);
  });

  it("does not count a proposal turn that failed", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        turns: [
          proposalTurn(firstTurnId, versionId),
          proposalTurn(secondTurnId, null, {
            components: [],
            status: "failed",
          }),
        ],
      }),
      roleId,
    );
    expect(view.turns[0]?.proposalState).toBe("pending");
    expect(view.turns[1]?.proposalState).toBeNull();
  });

  describe("whether an approved proposal can start its search", () => {
    const approved = (overrides: Partial<SourcingWorkspaceSnapshot>) =>
      toSourcingWorkspaceView(
        snapshot({
          latestApprovedVersionId: versionId,
          turns: [proposalTurn(firstTurnId, versionId)],
          ...overrides,
        }),
        roleId,
      ).turns[0]?.searchStartable;

    it("can when its version has no search the snapshot knows of: never started, or stopped", () => {
      expect(approved({})).toBe(true);
    });

    it("cannot once a search of that version exists, whatever became of it", () => {
      expect(
        approved({
          latestRun: latestRunSnapshot({
            status: "failed",
            failureCode: "provider_timeout",
          }),
        }),
      ).toBe(false);
      expect(approved({ latestRun: latestRunSnapshot() })).toBe(false);
    });

    it("cannot while a search is active, and can after an earlier version's search", () => {
      expect(
        approved({ activeRun: activeRunIn(strategyId), runActive: true }),
      ).toBe(false);
      expect(
        approved({
          latestRun: latestRunSnapshot({ strategyVersionId: secondVersionId }),
        }),
      ).toBe(true);
    });

    it("is never true for a pending, stale or replaced card", () => {
      const view = toSourcingWorkspaceView(
        snapshot({ turns: [proposalTurn(firstTurnId, versionId)] }),
        roleId,
      );
      expect(view.turns[0]?.searchStartable).toBe(false);
    });
  });

  it("reads a proposal that stored no version as stale", () => {
    const view = toSourcingWorkspaceView(
      snapshot({ turns: [proposalTurn(firstTurnId, null)] }),
      roleId,
    );
    expect(view.turns[0]?.proposalState).toBe("stale");
  });
});

function systemTurn(
  id: string,
  forRun: string,
  steps: readonly {
    code:
      | "done"
      | "failed"
      | "judging"
      | "read_brains"
      | "reading_profiles"
      | "searching"
      | "stopped";
    detailCount: number | null;
  }[],
  createdAt?: Date,
) {
  return turnSnapshot({
    ...(createdAt === undefined ? {} : { createdAt }),
    agentReply: null,
    components: [{ kind: "run_status", runId: forRun, steps: [...steps] }],
    id,
    memberMessage: null,
    resultVersionId: null,
    turnIntent: "system",
  });
}

describe("toSourcingWorkspaceView run status", () => {
  const entryOne = "10000000-0000-4000-8000-000000000001";
  const entryTwo = "10000000-0000-4000-8000-000000000002";
  const entryThree = "10000000-0000-4000-8000-000000000003";
  const laterRunId = "99999999-9999-4999-8999-999999999999";

  it("merges a run's entries onto its last turn and drops the earlier ones", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        activeRun: activeRunIn(strategyId),
        latestRun: latestRunSnapshot({ status: "running" }),
        runActive: true,
        turns: [
          systemTurn(entryOne, runId, [
            { code: "searching", detailCount: null },
          ]),
          systemTurn(entryTwo, runId, [
            { code: "reading_profiles", detailCount: 12 },
          ]),
          systemTurn(entryThree, runId, [
            { code: "reading_profiles", detailCount: 40 },
          ]),
        ],
      }),
      roleId,
    );
    expect(view.turns.map((turn) => turn.id)).toEqual([entryThree]);
    expect(view.turns[0]?.runStatus).toEqual({
      outcome: "in_progress",
      run: expect.objectContaining({ status: "running" }),
      runId,
      steps: [
        { code: "searching", detailCount: null, inFlight: false },
        { code: "reading_profiles", detailCount: 40, inFlight: true },
      ],
      stoppable: true,
    });
  });

  it.each([
    ["queued", true],
    ["running", true],
    ["evaluating", true],
    ["partially_completed", false],
  ] as const)(
    "is stoppable only while a %s run is active: %s",
    (status, stoppable) => {
      const view = toSourcingWorkspaceView(
        snapshot({
          activeRun: Object.freeze({ ...activeRunIn(strategyId), status }),
          latestRun: latestRunSnapshot({ status }),
          runActive: true,
          turns: [
            systemTurn(entryOne, runId, [
              { code: "searching", detailCount: null },
            ]),
          ],
        }),
        roleId,
      );
      expect(view.turns[0]?.runStatus?.stoppable).toBe(stoppable);
    },
  );

  it("reads the newest run's own record for how it ended", () => {
    const completed = toSourcingWorkspaceView(
      snapshot({
        latestApprovedVersionId: versionId,
        latestRun: latestRunSnapshot({
          costMicroUsd: 210_000,
          findMore: Object.freeze({ available: true, reason: "none" }),
          status: "completed",
          stopReason: "target_reached",
        }),
        turns: [
          systemTurn(entryOne, runId, [
            { code: "reading_profiles", detailCount: 87 },
          ]),
        ],
      }),
      roleId,
    );
    expect(completed.turns[0]?.runStatus).toEqual({
      outcome: "completed",
      run: {
        costCapMicroUsd: 2_500_000,
        costMicroUsd: 210_000,
        evaluationJobId: null,
        failureCode: null,
        findMoreAvailable: true,
        status: "completed",
        stopReason: "target_reached",
      },
      runId,
      steps: [{ code: "reading_profiles", detailCount: 87, inFlight: false }],
      stoppable: false,
    });

    const failed = toSourcingWorkspaceView(
      snapshot({
        latestRun: latestRunSnapshot({
          failureCode: "provider_rate_limited",
          status: "failed",
        }),
        turns: [
          systemTurn(entryOne, runId, [
            { code: "searching", detailCount: null },
            { code: "failed", detailCount: null },
          ]),
        ],
      }),
      roleId,
    );
    expect(failed.turns[0]?.runStatus).toMatchObject({
      outcome: "failed",
      run: { failureCode: "provider_rate_limited" },
      steps: [{ code: "searching", inFlight: false }],
    });
  });

  describe("whether Find more is offered", () => {
    const offered = (run: Parameters<typeof latestRunSnapshot>[0]) =>
      toSourcingWorkspaceView(
        snapshot({ latestRun: latestRunSnapshot(run) }),
        roleId,
      ).latestRun?.findMoreAvailable;
    const hint = (available: boolean) =>
      Object.freeze({
        available,
        reason: available ? ("none" as const) : ("no_cursor" as const),
      });

    it("follows the workspace's own hint, which holds the cursor and the plan", () => {
      expect(offered({ findMore: hint(true) })).toBe(true);
      expect(offered({ findMore: hint(false) })).toBe(false);
    });

    it("does not second-guess the hint from why the run stopped", () => {
      // A run that stopped at its dollar cap may still have variants left, and
      // a continuation is a run with a cap of its own.
      expect(offered({ findMore: hint(true), stopReason: "credit_cap" })).toBe(
        true,
      );
      // One that stopped at its target may have none.
      expect(
        offered({ findMore: hint(false), stopReason: "target_reached" }),
      ).toBe(false);
    });

    it("reads a Crust run's hint the same way", () => {
      expect(offered({ findMore: hint(true), source: "crust_search" })).toBe(
        true,
      );
    });
  });

  it("reads a cancelled newest run as stopped", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        latestRun: latestRunSnapshot({ status: "cancelled" }),
        turns: [
          systemTurn(entryOne, runId, [
            { code: "searching", detailCount: null },
          ]),
        ],
      }),
      roleId,
    );
    expect(view.turns[0]?.runStatus?.outcome).toBe("stopped");
  });

  it("reads a run requested after the newest run, and no longer active, as stopped", () => {
    // Only a stopped run leaves the snapshot's newest-run slot, so a run whose
    // first entry came after the newest run was requested was stopped.
    const view = toSourcingWorkspaceView(
      snapshot({
        latestRun: latestRunSnapshot({ id: laterRunId }),
        turns: [
          systemTurn(
            entryOne,
            runId,
            [{ code: "searching", detailCount: null }],
            new Date("2026-10-02T01:00:00.000Z"),
          ),
        ],
      }),
      roleId,
    );
    expect(view.turns[0]?.runStatus).toMatchObject({
      outcome: "stopped",
      run: null,
      stoppable: false,
    });
  });

  it("reads a run that is the only one the transcript knows, and not active, as stopped when no other run exists", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        turns: [
          systemTurn(entryOne, runId, [
            { code: "searching", detailCount: null },
          ]),
        ],
      }),
      roleId,
    );
    expect(view.turns[0]?.runStatus?.outcome).toBe("stopped");
  });

  it("reads an older run, judged and complete, as ended while a newer run waits for its first entry", () => {
    // The judged completion writes no terminal entry, so the older run has
    // only its steps. It must not read as stopped because a newer one is
    // queued, nor stay wrong if the newer one then fails.
    const olderEntries = [
      systemTurn(entryOne, runId, [{ code: "judging", detailCount: 3 }]),
    ];
    const queued = toSourcingWorkspaceView(
      snapshot({
        activeRun: Object.freeze({
          ...activeRunIn(strategyId),
          runId: laterRunId,
          status: "queued" as const,
        }),
        latestRun: latestRunSnapshot({
          createdAt: new Date("2026-10-03T00:00:00.000Z"),
          id: laterRunId,
          status: "queued",
        }),
        runActive: true,
        turns: olderEntries,
      }),
      roleId,
    );
    expect(queued.turns[0]?.runStatus?.outcome).toBe("ended");
    expect(queued.pendingRunStatus?.runId).toBe(laterRunId);

    const failed = toSourcingWorkspaceView(
      snapshot({
        latestRun: latestRunSnapshot({
          createdAt: new Date("2026-10-03T00:00:00.000Z"),
          failureCode: "workflow_retries_exhausted",
          id: laterRunId,
          status: "failed",
        }),
        turns: olderEntries,
      }),
      roleId,
    );
    expect(failed.turns[0]?.runStatus?.outcome).toBe("ended");
  });

  it("draws a failed newest run that the worker never wrote an entry for, with what Try again needs", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        latestRun: latestRunSnapshot({
          costMicroUsd: 0,
          failureCode: "workflow_retries_exhausted",
          status: "failed",
        }),
      }),
      roleId,
    );
    expect(view.pendingRunStatus).toEqual({
      outcome: "failed",
      run: expect.objectContaining({
        failureCode: "workflow_retries_exhausted",
        status: "failed",
      }),
      runId,
      steps: [],
      stoppable: false,
    });
  });

  it("draws nothing for a newest run with no entry unless it failed, and nothing for a Crust one", () => {
    const completed = toSourcingWorkspaceView(
      snapshot({ latestRun: latestRunSnapshot({ status: "completed" }) }),
      roleId,
    );
    expect(completed.pendingRunStatus).toBeNull();
    const crust = toSourcingWorkspaceView(
      snapshot({
        latestRun: latestRunSnapshot({
          failureCode: "provider_timeout",
          source: "crust_search",
          status: "failed",
        }),
      }),
      roleId,
    );
    expect(crust.pendingRunStatus).toBeNull();
  });

  it("reads an older run's own terminal entry when the snapshot does not describe it", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        latestRun: latestRunSnapshot({ id: laterRunId }),
        turns: [
          systemTurn(entryOne, runId, [
            { code: "searching", detailCount: null },
            { code: "failed", detailCount: null },
          ]),
        ],
      }),
      roleId,
    );
    expect(view.turns[0]?.runStatus).toMatchObject({
      outcome: "failed",
      run: null,
    });
  });

  it("carries the evaluation job a repair names", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        latestRun: latestRunSnapshot({
          failureCode: "sourcing_scoring_incomplete",
          status: "partially_completed",
        }),
        turns: [
          systemTurn(entryOne, runId, [{ code: "judging", detailCount: 9 }]),
        ],
      }),
      roleId,
      { evaluationJobId: "88888888-8888-4888-8888-888888888888" },
    );
    expect(view.turns[0]?.runStatus?.run?.evaluationJobId).toBe(
      "88888888-8888-4888-8888-888888888888",
    );
  });

  it("offers a placeholder row for the viewed chat's search before the worker has written one", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        activeRun: activeRunIn(strategyId),
        latestRun: latestRunSnapshot({ costMicroUsd: 0, status: "queued" }),
        runActive: true,
      }),
      roleId,
    );
    expect(view.pendingRunStatus).toMatchObject({
      outcome: "in_progress",
      runId,
      steps: [{ code: "searching", inFlight: true }],
      stoppable: true,
    });
  });

  it("offers no placeholder once an entry exists, for another chat's search, or for none", () => {
    expect(
      toSourcingWorkspaceView(
        snapshot({
          activeRun: activeRunIn(strategyId),
          runActive: true,
          turns: [
            systemTurn(entryOne, runId, [
              { code: "searching", detailCount: null },
            ]),
          ],
        }),
        roleId,
      ).pendingRunStatus,
    ).toBeNull();
    expect(
      toSourcingWorkspaceView(
        snapshot({ activeRun: activeRunIn(otherStrategyId), runActive: true }),
        roleId,
      ).pendingRunStatus,
    ).toBeNull();
    expect(
      toSourcingWorkspaceView(snapshot(), roleId).pendingRunStatus,
    ).toBeNull();
  });
});

describe("toSourcingWorkspaceView activation", () => {
  it("is unavailable until the page reads it, then carries what it read", () => {
    const base = toSourcingWorkspaceView(snapshot(), roleId);
    expect(base.activation).toEqual({ status: "unavailable" });
    const view = withSourcingActivation(base, {
      roleLockVersion: "4",
      roleStatus: "draft",
      status: "ready",
      timeZone: null,
    });
    expect(view.activation).toEqual({
      roleLockVersion: "4",
      roleStatus: "draft",
      status: "ready",
      timeZone: null,
    });
    expect(view.roleId).toBe(roleId);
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
      banded: false,
      runId,
      strategyVersionId: versionId,
      turnId: newerStatusTurnId,
    });
    // The run's entries merge onto the last one, which is the turn the cards
    // hang on and the only entry the transcript keeps.
    expect(view.turns.map((turn) => turn.id)).toEqual([newerStatusTurnId]);
    expect(view.turns[0]?.components.at(-1)).toEqual({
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
      banded: false,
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

  it("reads a run whose rows carry bands as banded, so its first read asks for the matches", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        latestRun: latestRunSnapshot({
          resultMatchCount: 3,
          resultNearMissCount: 1,
        }),
      }),
      roleId,
    );
    expect(view.cardsRun?.banded).toBe(true);
  });

  it("shows no cards before any search", () => {
    expect(toSourcingWorkspaceView(snapshot(), roleId).cardsRun).toBeNull();
  });
});

describe("toSourcingWorkspaceView earlier searches (PRO-489)", () => {
  const earlierRunId = "99999999-9999-4999-8999-999999999991";
  const laterRunId = "99999999-9999-4999-8999-999999999992";
  const hostId = "77777777-7777-4777-8777-777777777771";
  const statusTurn = (id: string, forRunId: string) =>
    turnSnapshot({
      components: [
        {
          kind: "run_status",
          runId: forRunId,
          steps: [{ code: "done", detailCount: 2 }],
        },
      ],
      id,
      memberMessage: null,
      turnIntent: "system",
    });
  const earlier = (runId: string, runNumber: number, undecidedCount = 2) => ({
    runId,
    runNumber,
    undecidedCount,
  });

  it("lists the earlier searches oldest first, each on its own newest status turn", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        latestRun: latestRunSnapshot({ runNumber: 3 }),
        turns: [statusTurn(hostId, earlierRunId)],
      }),
      roleId,
      {
        earlierRuns: [earlier(laterRunId, 2), earlier(earlierRunId, 1, 5)],
      },
    );
    expect(view.earlierCards).toEqual([
      { runId: earlierRunId, runNumber: 1, turnId: hostId, undecidedCount: 5 },
      { runId: laterRunId, runNumber: 2, turnId: null, undecidedCount: 2 },
    ]);
  });

  it("never lists the newest run among the earlier ones, which its own cards show", () => {
    const view = toSourcingWorkspaceView(
      snapshot({ latestRun: latestRunSnapshot() }),
      roleId,
      { earlierRuns: [earlier(runId, 1), earlier(earlierRunId, 0)] },
    );
    expect(view.earlierCards.map((run) => run.runId)).toEqual([earlierRunId]);
  });

  it("keeps an earlier search listed while a newer one is queued, running or failed", () => {
    for (const status of ["queued", "running", "failed"] as const) {
      const view = toSourcingWorkspaceView(
        snapshot({
          latestRun: latestRunSnapshot({ runNumber: 2, status }),
        }),
        roleId,
        { earlierRuns: [earlier(earlierRunId, 1)] },
      );
      expect(view.cardsRun).toBeNull();
      expect(view.earlierCards).toHaveLength(1);
    }
  });

  it("lists none when the door listed none", () => {
    expect(toSourcingWorkspaceView(snapshot(), roleId).earlierCards).toEqual(
      [],
    );
  });
});

describe("isSourcingThreadLocked (PRO-491)", () => {
  it("agrees with the view for every case the lock rule names", () => {
    const base = snapshot();
    const cases: readonly SourcingWorkspaceSnapshot[] = [
      snapshot(),
      snapshot({ currentVersion: null, currentVersionId: null }),
      snapshot({
        currentVersion: Object.freeze({
          ...base.currentVersion!,
          spec: checklistV1Spec,
        }),
      }),
      snapshot({
        threads: [
          threadSnapshot(strategyId, 1, { newestRunSource: "crust_search" }),
        ],
      }),
      snapshot({
        threads: [
          threadSnapshot(strategyId, 1, { newestRunSource: "exa_search" }),
        ],
      }),
      snapshot({
        threads: [
          threadSnapshot(strategyId, 1),
          threadSnapshot(otherStrategyId, 2, {
            newestRunSource: "crust_search",
          }),
        ],
      }),
    ];
    for (const entry of cases) {
      expect(isSourcingThreadLocked(entry)).toBe(
        toSourcingWorkspaceView(entry, roleId).locked,
      );
    }
    expect(cases.map(isSourcingThreadLocked)).toEqual([
      false,
      false,
      true,
      true,
      false,
      false,
    ]);
  });
});

describe("LinkedIn imports in the view (PRO-491)", () => {
  const importRunId = "99999999-9999-4999-8999-999999999993";
  const importDisplay = (
    overrides: Partial<LinkedInImportDisplay> = {},
  ): LinkedInImportDisplay => ({
    createdAt: "2026-10-31T10:00:00.000Z",
    failedCount: 0,
    importId: "88888888-8888-4888-8888-888888888881",
    importedByName: null,
    inFlight: false,
    retryUrls: [],
    rowCount: 1,
    rows: [],
    runId: importRunId,
    runNumber: 6,
    scoringIncomplete: false,
    settledCount: 1,
    showsCards: true,
    strategyId,
    summary: {
      alreadyInRoleCount: 0,
      failedCount: 0,
      importedCount: 1,
      suppressedCount: 0,
    },
    ...overrides,
  });

  it("starts with none", () => {
    expect(toSourcingWorkspaceView(snapshot(), roleId).imports).toEqual([]);
  });

  it("keeps the viewed chat's imports, oldest first, and no other chat's", () => {
    const view = toSourcingWorkspaceView(snapshot(), roleId);
    const later = importDisplay({
      createdAt: "2026-10-31T12:00:00.000Z",
      importId: "88888888-8888-4888-8888-888888888882",
      runId: "99999999-9999-4999-8999-999999999994",
    });
    const withImports = withSourcingImports(view, [
      later,
      importDisplay({
        importId: "88888888-8888-4888-8888-888888888883",
        runId: "99999999-9999-4999-8999-999999999995",
        strategyId: otherStrategyId,
      }),
      importDisplay(),
    ]);
    expect(withImports.imports.map((entry) => entry.importId)).toEqual([
      "88888888-8888-4888-8888-888888888881",
      "88888888-8888-4888-8888-888888888882",
    ]);
  });

  it("draws an import's candidates once: its run leaves the earlier searches", () => {
    const view = toSourcingWorkspaceView(snapshot(), roleId, {
      earlierRuns: [
        { runId: importRunId, runNumber: 6, undecidedCount: 1 },
        { runId: laterRunId(), runNumber: 2, undecidedCount: 3 },
      ],
    });
    expect(view.earlierCards).toHaveLength(2);

    const withImports = withSourcingImports(view, [importDisplay()]);

    expect(withImports.earlierCards.map((run) => run.runId)).toEqual([
      laterRunId(),
    ]);
  });

  it("returns the view itself when the chat has no imports", () => {
    const view = toSourcingWorkspaceView(snapshot(), roleId);
    expect(
      withSourcingImports(view, [
        importDisplay({ strategyId: otherStrategyId }),
      ]),
    ).toBe(view);
  });

  function laterRunId() {
    return "99999999-9999-4999-8999-999999999992";
  }

  describe("interleaveSourcingImports", () => {
    const turnAt = (id: string, createdAt: string) =>
      ({ createdAt, id }) as SourcingChatTurnView;

    it("places each import before the first turn created after it", () => {
      const first = importDisplay({
        createdAt: "2026-10-31T10:30:00.000Z",
        importId: "i-1",
      });
      const second = importDisplay({
        createdAt: "2026-10-31T11:30:00.000Z",
        importId: "i-2",
      });
      const items = interleaveSourcingImports(
        [
          turnAt("t-1", "2026-10-31T10:00:00.000Z"),
          turnAt("t-2", "2026-10-31T11:00:00.000Z"),
          turnAt("t-3", "2026-10-31T12:00:00.000Z"),
        ],
        [first, second],
      );
      expect(
        items.map((item) =>
          item.kind === "import" ? item.entry.importId : item.turn.id,
        ),
      ).toEqual(["t-1", "i-1", "t-2", "i-2", "t-3"]);
    });

    it("puts an import newer than every turn last, and one in an empty chat alone", () => {
      const only = importDisplay({ importId: "i-1" });
      expect(
        interleaveSourcingImports(
          [turnAt("t-1", "2026-10-31T09:00:00.000Z")],
          [only],
        ).map((item) => item.kind),
      ).toEqual(["turn", "import"]);
      expect(
        interleaveSourcingImports([], [only]).map((item) => item.kind),
      ).toEqual(["import"]);
    });

    it("is the transcript unchanged with no imports", () => {
      const turns = [turnAt("t-1", "2026-10-31T09:00:00.000Z")];
      expect(interleaveSourcingImports(turns, [])).toEqual([
        { kind: "turn", turn: turns[0] },
      ]);
    });
  });
});
