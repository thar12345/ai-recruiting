import { describe, expect, it, vi } from "vitest";

import {
  createSourcingLabelCalibrationRepository,
  type SourcingLabelCalibrationQueryExecutor,
} from "../src/sourcing-label-calibration-repository.js";

const ids = {
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
  roleId: "33333333-3333-4333-8333-333333333333",
  runId: "44444444-4444-4444-8444-444444444444",
  sampleOne: "55555555-5555-4555-8555-555555555551",
  sampleTwo: "55555555-5555-4555-8555-555555555552",
  strategyVersionId: "66666666-6666-4666-8666-666666666666",
  profileSnapshotId: "77777777-7777-4777-8777-777777777777",
  criterionOne: "cccccccc-cccc-4ccc-8ccc-ccccccccccc1",
  criterionTwo: "cccccccc-cccc-4ccc-8ccc-ccccccccccc2",
  idempotencyKey: "88888888-8888-4888-8888-888888888888",
  correlationId: "99999999-9999-4999-8999-999999999999",
};
const safeError = "The sample labels are unavailable.";
const queueCommand = Object.freeze({
  actorAuthUserId: ids.actorAuthUserId,
  actorMemberId: ids.actorMemberId,
  limit: 5,
  roleId: ids.roleId,
  runId: null,
});
const labelCommand = Object.freeze({
  actorAuthUserId: ids.actorAuthUserId,
  actorMemberId: ids.actorMemberId,
  correlationId: ids.correlationId,
  criterionVerdicts: Object.freeze([
    Object.freeze({
      strategyCriterionId: ids.criterionOne,
      verdict: "met" as const,
    }),
    Object.freeze({
      strategyCriterionId: ids.criterionTwo,
      verdict: "not_enough_evidence" as const,
    }),
  ]),
  idempotencyKey: ids.idempotencyKey,
  note: "Strong fit.",
  overallWouldApprove: true,
  roleId: ids.roleId,
  sampleId: ids.sampleOne,
  strategyVersionId: ids.strategyVersionId,
});

function repository(rows: unknown) {
  const execute = vi
    .fn<SourcingLabelCalibrationQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createSourcingLabelCalibrationRepository(
      execute,
      () => new Error(safeError),
    ),
  };
}

const queueJson = {
  expiredCount: 0,
  labellable: true,
  labelledByYouCount: 1,
  remainingCount: 2,
  roleActive: true,
  roleBrainApproved: true,
  roleId: ids.roleId,
  runId: null,
  sampleCount: 3,
  suppressedCount: 0,
};

const criteria = [
  {
    requirementId: "payments-infra",
    role: "requirement",
    strategyCriterionId: ids.criterionOne,
    text: "has worked on payments infrastructure",
  },
  {
    requirementId: null,
    role: "preference",
    strategyCriterionId: ids.criterionTwo,
    text: "Seems ambitious",
  },
];

function sampleJson(overrides: Record<string, unknown> = {}) {
  return {
    criteria,
    drawnAt: "2026-10-12T09:00:00.5+00:00",
    fullName: "Ada Lovelace",
    headline: "Engineer",
    linkedinUrl: null,
    profile: { currentEmployment: [], fullName: "Ada Lovelace" },
    profileSchemaVersion: 2,
    profileSnapshotId: ids.profileSnapshotId,
    runNumber: 3,
    sampleId: ids.sampleOne,
    sourcingRunId: ids.runId,
    strategyVersionId: ids.strategyVersionId,
    ...overrides,
  };
}

function envelope(
  samples: readonly Record<string, unknown>[] = [
    sampleJson(),
    sampleJson({ sampleId: ids.sampleTwo }),
  ],
  queue: Record<string, unknown> = queueJson,
) {
  return [
    { outcome: "loaded", queueJson: queue, sampleJson: null },
    ...samples.map((sample) => ({
      outcome: "loaded",
      queueJson: null,
      sampleJson: sample,
    })),
  ];
}

describe("createSourcingLabelCalibrationRepository", () => {
  describe("loadSourcingLabelQueue", () => {
    it("maps the counts row and each sample, passing the exact arguments", async () => {
      const { execute, port } = repository(envelope());
      const result = await port.loadSourcingLabelQueue(queueCommand);
      expect(result.outcome).toBe("loaded");
      if (result.outcome !== "loaded") throw new Error("unreachable");
      expect(result.queue).toEqual(queueJson);
      expect(result.samples.map((sample) => sample.sampleId)).toEqual([
        ids.sampleOne,
        ids.sampleTwo,
      ]);
      expect(result.samples[0]).toMatchObject({
        drawnAt: new Date("2026-10-12T09:00:00.500Z"),
        fullName: "Ada Lovelace",
        headline: "Engineer",
        profile: { schemaVersion: 2, status: "loaded" },
        runNumber: 3,
      });
      expect(result.samples[0]?.criteria).toEqual(criteria);
      expect(execute).toHaveBeenCalledOnce();
      const call = execute.mock.calls[0]!;
      expect(call[0].join("?")).toContain("private.load_sourcing_label_queue(");
      expect(call.slice(1)).toEqual([
        ids.actorMemberId,
        ids.actorAuthUserId,
        ids.roleId,
        null,
        5,
      ]);
    });

    it("passes a run id through and expects the queue to echo it", async () => {
      const { execute, port } = repository(
        envelope([], { ...queueJson, runId: ids.runId }),
      );
      const result = await port.loadSourcingLabelQueue({
        ...queueCommand,
        runId: ids.runId,
      });
      expect(result.outcome).toBe("loaded");
      expect(execute.mock.calls[0]?.[4]).toBe(ids.runId);
    });

    it("maps a profile the decoder rejects to unsupported_profile", async () => {
      const { port } = repository(
        envelope([sampleJson({ profile: { redacted: true } })]),
      );
      const result = await port.loadSourcingLabelQueue(queueCommand);
      if (result.outcome !== "loaded") throw new Error("unreachable");
      expect(result.samples[0]?.profile).toEqual({
        status: "unsupported_profile",
      });
    });

    it("reads a version 5 sample's profile, with no headline or photo", async () => {
      const { port } = repository(
        envelope([
          sampleJson({
            headline: null,
            profile: {
              currentCompanyName: "Northwind Synthetic",
              currentEmployment: [
                {
                  companyName: "Northwind Synthetic",
                  endDate: null,
                  startDate: { precision: "month", value: "2025-01" },
                  title: "Senior SDR",
                },
              ],
              currentTitle: "Senior SDR",
              fullName: "Synthetic Person",
              location: "Synthetic City, Nowhere",
              pastEmployment: [],
              schemaVersion: 5,
              schools: [
                {
                  endYear: 2018,
                  name: "Synthetic University",
                  startYear: 2014,
                },
              ],
            },
            profileSchemaVersion: 5,
          }),
        ]),
      );
      const result = await port.loadSourcingLabelQueue(queueCommand);
      if (result.outcome !== "loaded") throw new Error("unreachable");
      const profile = result.samples[0]?.profile;
      expect(profile).toMatchObject({ schemaVersion: 5, status: "loaded" });
      if (profile?.status !== "loaded") throw new Error("unreachable");
      expect(profile.profile).toMatchObject({
        currentTitle: "Senior SDR",
        fullName: "Synthetic Person",
        headline: null,
        photoUrl: null,
      });
      expect(profile.profile.schools).toHaveLength(1);
    });

    it.each([
      ["an unknown schema version", 6, { fullName: "Ada", schemaVersion: 6 }],
      [
        "a version 5 body that names another version",
        5,
        { fullName: "Ada", schemaVersion: 4 },
      ],
    ])("keeps %s unsupported_profile", async (_name, version, profile) => {
      const { port } = repository(
        envelope([sampleJson({ profile, profileSchemaVersion: version })]),
      );
      const result = await port.loadSourcingLabelQueue(queueCommand);
      if (result.outcome !== "loaded") throw new Error("unreachable");
      expect(result.samples[0]?.profile).toEqual({
        status: "unsupported_profile",
      });
    });

    it("returns the queue alone for an empty page", async () => {
      const { port } = repository(
        envelope([], {
          ...queueJson,
          labelledByYouCount: 3,
          remainingCount: 0,
        }),
      );
      const result = await port.loadSourcingLabelQueue(queueCommand);
      if (result.outcome !== "loaded") throw new Error("unreachable");
      expect(result.samples).toEqual([]);
      expect(result.queue.remainingCount).toBe(0);
    });

    it.each([
      "actor_forbidden",
      "role_not_found",
      "run_not_found",
      "invalid_request",
    ] as const)("maps the %s refusal", async (outcome) => {
      const { port } = repository([
        { outcome, queueJson: null, sampleJson: null },
      ]);
      await expect(port.loadSourcingLabelQueue(queueCommand)).resolves.toEqual({
        outcome,
      });
    });

    it.each([
      ["a malformed role id", { roleId: "role" }],
      ["a malformed run id", { runId: "run" }],
      ["a limit of zero", { limit: 0 }],
      ["a limit over the maximum", { limit: 26 }],
      ["a fractional limit", { limit: 1.5 }],
    ])("refuses %s before executing", async (_name, overrides) => {
      const { execute, port } = repository(envelope());
      await expect(
        port.loadSourcingLabelQueue({ ...queueCommand, ...overrides }),
      ).resolves.toEqual({ outcome: "invalid_request" });
      expect(execute).not.toHaveBeenCalled();
    });

    it("throws only the safe error when the database rejects", async () => {
      const execute = vi
        .fn<SourcingLabelCalibrationQueryExecutor>()
        .mockRejectedValue(new Error("password=hunter2"));
      const port = createSourcingLabelCalibrationRepository(
        execute,
        () => new Error(safeError),
      );
      await expect(port.loadSourcingLabelQueue(queueCommand)).rejects.toThrow(
        safeError,
      );
    });

    it.each([
      ["no rows", []],
      ["a non-array result", {}],
      ["a row with a missing key", [{ outcome: "loaded", queueJson }]],
      [
        "a row with an extra key",
        [{ extra: 1, outcome: "loaded", queueJson, sampleJson: null }],
      ],
      [
        "a refusal that carries a queue",
        [{ outcome: "role_not_found", queueJson, sampleJson: null }],
      ],
      [
        "a refusal followed by a sample",
        [
          { outcome: "role_not_found", queueJson: null, sampleJson: null },
          { outcome: "loaded", queueJson: null, sampleJson: sampleJson() },
        ],
      ],
      [
        "an unknown outcome",
        [{ outcome: "maybe", queueJson: null, sampleJson: null }],
      ],
      [
        "a queue row that carries a sample",
        [{ outcome: "loaded", queueJson, sampleJson: sampleJson() }],
      ],
      [
        "a queue with an extra key",
        envelope([], { ...queueJson, band: "match" }),
      ],
      [
        "a queue for another Role",
        envelope([], { ...queueJson, roleId: ids.runId }),
      ],
      [
        "a queue for another run",
        envelope([], { ...queueJson, runId: ids.runId }),
      ],
      [
        "counts that do not add up",
        envelope([], { ...queueJson, remainingCount: 5 }),
      ],
      [
        "a labellable flag that disagrees with its inputs",
        envelope([], { ...queueJson, roleActive: false }),
      ],
      [
        "more samples than remain",
        envelope([sampleJson(), sampleJson({ sampleId: ids.sampleTwo })], {
          ...queueJson,
          labelledByYouCount: 2,
          remainingCount: 1,
        }),
      ],
      [
        "a sample listed while the Role is not labellable",
        envelope([sampleJson()], {
          ...queueJson,
          labellable: false,
          roleBrainApproved: false,
        }),
      ],
      ["a sample repeated", envelope([sampleJson(), sampleJson()])],
      [
        "a sample that names the band",
        envelope([sampleJson({ band: "near_miss" })]),
      ],
      [
        "a sample that names its kind",
        envelope([sampleJson({ sampleKind: "hidden_random" })]),
      ],
      [
        "a sample missing its profile",
        envelope([
          Object.fromEntries(
            Object.entries(sampleJson()).filter(([key]) => key !== "profile"),
          ),
        ]),
      ],
      ["a run number of zero", envelope([sampleJson({ runNumber: 0 })])],
      ["a bad drawn timestamp", envelope([sampleJson({ drawnAt: "today" })])],
      [
        "criteria that are not a list",
        envelope([sampleJson({ criteria: {} })]),
      ],
      [
        "a criterion repeated",
        envelope([sampleJson({ criteria: [criteria[0], criteria[0]] })]),
      ],
      [
        "a criterion with an extra key",
        envelope([
          sampleJson({
            criteria: [{ ...criteria[0], judgeOutcome: "matched" }],
          }),
        ]),
      ],
      [
        "a requirement without its requirement id",
        envelope([
          sampleJson({ criteria: [{ ...criteria[0], requirementId: null }] }),
        ]),
      ],
      [
        "a preference with a requirement id",
        envelope([
          sampleJson({
            criteria: [{ ...criteria[1], requirementId: "payments-infra" }],
          }),
        ]),
      ],
      [
        "more criteria than a strategy carries",
        envelope([
          sampleJson({
            criteria: Array.from({ length: 13 }, (_value, index) => ({
              ...criteria[1],
              strategyCriterionId: `cccccccc-cccc-4ccc-8ccc-${String(index).padStart(12, "0")}`,
            })),
          }),
        ]),
      ],
    ])("throws only the safe error for %s", async (_name, rows) => {
      const { port } = repository(rows);
      await expect(port.loadSourcingLabelQueue(queueCommand)).rejects.toThrow(
        safeError,
      );
    });
  });

  describe("labelSourcingSample", () => {
    const labelled = {
      labelCount: 3,
      labelledAt: new Date("2026-10-12T10:00:00.000Z"),
      outcome: "labelled",
      wasReplayed: false,
    };

    it("binds the verdicts as jsonb and maps the receipt", async () => {
      const { execute, port } = repository([labelled]);
      const result = await port.labelSourcingSample(labelCommand);
      expect(result).toEqual({
        outcome: "labelled",
        receipt: {
          labelCount: 3,
          labelledAt: new Date("2026-10-12T10:00:00.000Z"),
          wasReplayed: false,
        },
      });
      const call = execute.mock.calls[0]!;
      expect(call[0].join("?")).toContain("private.label_sourcing_sample(");
      expect(call.slice(1)).toEqual([
        ids.actorMemberId,
        ids.actorAuthUserId,
        ids.roleId,
        ids.sampleOne,
        ids.strategyVersionId,
        JSON.stringify(labelCommand.criterionVerdicts),
        true,
        "Strong fit.",
        ids.idempotencyKey,
        ids.correlationId,
      ]);
    });

    it("maps a replay", async () => {
      const { port } = repository([{ ...labelled, wasReplayed: true }]);
      const result = await port.labelSourcingSample({
        ...labelCommand,
        note: null,
      });
      expect(result).toMatchObject({
        outcome: "labelled",
        receipt: { wasReplayed: true },
      });
    });

    it.each([
      "actor_forbidden",
      "invalid_request",
      "role_not_found",
      "role_inactive",
      "role_brain_not_approved",
      "sample_not_found",
      "suppressed",
      "profile_redacted",
      "idempotency_conflict",
      "already_labelled",
      "criteria_mismatch",
    ] as const)("maps the %s refusal", async (outcome) => {
      const { port } = repository([
        { labelCount: null, labelledAt: null, outcome, wasReplayed: false },
      ]);
      await expect(port.labelSourcingSample(labelCommand)).resolves.toEqual({
        outcome,
      });
    });

    it.each([
      ["a malformed sample id", { sampleId: "sample" }],
      ["a malformed idempotency key", { idempotencyKey: "key" }],
      [
        "a verdict outside the judge's vocabulary",
        {
          criterionVerdicts: [
            { strategyCriterionId: ids.criterionOne, verdict: "maybe" },
          ],
        },
      ],
      [
        "the same criterion twice",
        {
          criterionVerdicts: [
            { strategyCriterionId: ids.criterionOne, verdict: "met" },
            { strategyCriterionId: ids.criterionOne, verdict: "not" },
          ],
        },
      ],
      ["a blank note", { note: "  " }],
    ])("refuses %s before executing", async (_name, overrides) => {
      const { execute, port } = repository([labelled]);
      await expect(
        port.labelSourcingSample({ ...labelCommand, ...overrides } as never),
      ).resolves.toEqual({ outcome: "invalid_request" });
      expect(execute).not.toHaveBeenCalled();
    });

    it("throws only the safe error when the database rejects", async () => {
      const execute = vi
        .fn<SourcingLabelCalibrationQueryExecutor>()
        .mockRejectedValue(new Error("password=hunter2"));
      const port = createSourcingLabelCalibrationRepository(
        execute,
        () => new Error(safeError),
      );
      await expect(port.labelSourcingSample(labelCommand)).rejects.toThrow(
        safeError,
      );
    });

    it.each([
      ["no rows", []],
      ["two rows", [labelled, labelled]],
      ["an extra key", [{ ...labelled, extra: 1 }]],
      [
        "a labelled outcome without a count",
        [{ ...labelled, labelCount: null }],
      ],
      [
        "a labelled outcome with a text timestamp",
        [{ ...labelled, labelledAt: "2026-10-12T10:00:00Z" }],
      ],
      ["an unknown outcome", [{ ...labelled, outcome: "maybe" }]],
      [
        "a refusal that carries a count",
        [{ ...labelled, outcome: "suppressed" }],
      ],
    ])("throws only the safe error for %s", async (_name, rows) => {
      const { port } = repository(rows);
      await expect(port.labelSourcingSample(labelCommand)).rejects.toThrow(
        safeError,
      );
    });
  });
});
