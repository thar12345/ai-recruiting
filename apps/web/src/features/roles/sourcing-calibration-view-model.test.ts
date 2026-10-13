import { describe, expect, it } from "vitest";

import {
  sourcingCalibrationEmptyState,
  toSourcingCalibrationView,
  type SourcingCalibrationView,
} from "./sourcing-calibration-view-model";

const roleId = "00000000-0000-4000-8000-000000000201";

function view(
  overrides: Partial<SourcingCalibrationView> = {},
): SourcingCalibrationView {
  return {
    expiredCount: 0,
    labellable: true,
    labelledByYouCount: 0,
    remainingCount: 0,
    roleActive: true,
    roleBrainApproved: true,
    sampleCount: 0,
    samples: [],
    ...overrides,
  };
}

const oneSample = {
  criteria: [],
  fullName: "Ada Lovelace",
  headline: null,
  linkedinUrl: null,
  profile: null,
  runNumber: 1,
  sampleId: "00000000-0000-4000-8000-000000000303",
  strategyVersionId: "00000000-0000-4000-8000-000000000304",
} as const;

describe("toSourcingCalibrationView", () => {
  it("carries the profile and criteria and nothing the pipeline decided", () => {
    const result = toSourcingCalibrationView({
      outcome: "loaded",
      queue: {
        expiredCount: 1,
        labellable: true,
        labelledByYouCount: 2,
        remainingCount: 3,
        roleActive: true,
        roleBrainApproved: true,
        roleId,
        runId: null,
        sampleCount: 7,
        suppressedCount: 1,
      },
      samples: [
        {
          criteria: [
            {
              requirementId: "payments",
              role: "requirement",
              strategyCriterionId: "00000000-0000-4000-8000-000000000301",
              text: "has worked on payments",
            },
          ],
          drawnAt: new Date("2026-10-12T09:00:00Z"),
          fullName: "Ada Lovelace",
          headline: "Engineer",
          linkedinUrl: "https://example.test/ada",
          profile: { status: "unsupported_profile" },
          profileSnapshotId: "00000000-0000-4000-8000-000000000302",
          runNumber: 4,
          sampleId: oneSample.sampleId,
          sourcingRunId: "00000000-0000-4000-8000-000000000305",
          strategyVersionId: oneSample.strategyVersionId,
        },
      ],
    });

    expect(result).toEqual({
      expiredCount: 1,
      labellable: true,
      labelledByYouCount: 2,
      remainingCount: 3,
      roleActive: true,
      roleBrainApproved: true,
      sampleCount: 7,
      samples: [
        {
          criteria: [
            {
              strategyCriterionId: "00000000-0000-4000-8000-000000000301",
              text: "has worked on payments",
            },
          ],
          fullName: "Ada Lovelace",
          headline: "Engineer",
          linkedinUrl: "https://example.test/ada",
          profile: null,
          runNumber: 4,
          sampleId: oneSample.sampleId,
          strategyVersionId: oneSample.strategyVersionId,
        },
      ],
    });
    expect(Object.keys(result.samples[0] ?? {}).sort()).toEqual([
      "criteria",
      "fullName",
      "headline",
      "linkedinUrl",
      "profile",
      "runNumber",
      "sampleId",
      "strategyVersionId",
    ]);
  });
});

describe("sourcingCalibrationEmptyState", () => {
  it("draws the list when there is a sample", () => {
    expect(
      sourcingCalibrationEmptyState(
        view({ remainingCount: 1, sampleCount: 1, samples: [oneSample] }),
      ),
    ).toBe("none");
  });

  it("says the Role cannot be labelled before anything else", () => {
    expect(
      sourcingCalibrationEmptyState(
        view({ labellable: false, roleActive: false, sampleCount: 4 }),
      ),
    ).toBe("not_labellable");
  });

  it("says no samples exist yet when the draw has produced none", () => {
    expect(sourcingCalibrationEmptyState(view())).toBe("no_samples");
  });

  it("says every sample is labelled once the Member has labelled the rest", () => {
    expect(
      sourcingCalibrationEmptyState(
        view({ labelledByYouCount: 3, sampleCount: 3 }),
      ),
    ).toBe("all_labelled");
  });

  it("treats redacted or withheld samples as unavailable, not as an error", () => {
    expect(
      sourcingCalibrationEmptyState(view({ expiredCount: 2, sampleCount: 2 })),
    ).toBe("unavailable");
    expect(
      sourcingCalibrationEmptyState(
        view({ expiredCount: 1, labelledByYouCount: 0, sampleCount: 3 }),
      ),
    ).toBe("unavailable");
  });
});
