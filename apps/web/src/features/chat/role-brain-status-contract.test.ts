import { describe, expect, it } from "vitest";

import {
  roleBrainExtractionProgress,
  roleBrainFailureMessageKey,
  roleBrainStatusResponseSchema,
  type RoleBrainStatusResponse,
} from "./role-brain-status-contract";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const transcriptId = id(1);

function status(
  overrides: Partial<RoleBrainStatusResponse> = {},
): RoleBrainStatusResponse {
  return {
    approval: "none",
    currentVersionNumber: null,
    diff: null,
    generation: null,
    itemCount: 0,
    ...overrides,
  };
}

const job = (
  state: NonNullable<RoleBrainStatusResponse["generation"]>["status"],
  overrides: Record<string, unknown> = {},
) => ({
  errorCode: null,
  jobId: id(2),
  status: state,
  transcriptId,
  ...overrides,
});

const changeSet = (
  state: NonNullable<RoleBrainStatusResponse["diff"]>["status"],
  overrides: Record<string, unknown> = {},
) => ({
  changeSetId: id(3),
  errorCode: null,
  proposalCount: 4,
  status: state,
  transcriptId,
  ...overrides,
});

describe("the Role Brain status response", () => {
  it("accepts tokens and counts and refuses any other field", () => {
    expect(roleBrainStatusResponseSchema.safeParse(status()).success).toBe(
      true,
    );
    expect(
      roleBrainStatusResponseSchema.safeParse({ ...status(), text: "x" })
        .success,
    ).toBe(false);
    expect(
      roleBrainStatusResponseSchema.safeParse(
        status({ generation: job("failed", { errorCode: "Free text!" }) }),
      ).success,
    ).toBe(false);
  });
});

describe("roleBrainExtractionProgress", () => {
  const generation = { kind: "generation", transcriptId } as const;
  const refinement = { kind: "refinement", transcriptId } as const;

  it("waits while no job is visible yet", () => {
    expect(roleBrainExtractionProgress(status(), generation)).toEqual({
      phase: "extracting",
    });
    expect(roleBrainExtractionProgress(status(), refinement)).toEqual({
      phase: "extracting",
    });
  });

  it.each(["pending", "processing"] as const)(
    "is extracting while the first job is %s",
    (state) => {
      expect(
        roleBrainExtractionProgress(
          status({ generation: job(state) }),
          generation,
        ),
      ).toEqual({ phase: "extracting" });
    },
  );

  it("is done with the item count once the first job succeeded", () => {
    expect(
      roleBrainExtractionProgress(
        status({ generation: job("succeeded"), itemCount: 7 }),
        generation,
      ),
    ).toEqual({ itemCount: 7, phase: "done" });
  });

  it.each(["failed", "dead_lettered", "cancelled"] as const)(
    "is failed, with the code, when the first job is %s",
    (state) => {
      expect(
        roleBrainExtractionProgress(
          status({
            generation: job(state, { errorCode: "provider_timeout" }),
          }),
          generation,
        ),
      ).toEqual({ errorCode: "provider_timeout", phase: "failed" });
    },
  );

  it("treats a job for another transcript as superseded", () => {
    expect(
      roleBrainExtractionProgress(
        status({ generation: job("succeeded", { transcriptId: id(9) }) }),
        generation,
      ),
    ).toEqual({ phase: "superseded" });
  });

  it.each(["pending", "processing"] as const)(
    "is extracting while the comparison is %s",
    (state) => {
      expect(
        roleBrainExtractionProgress(
          status({ diff: changeSet(state) }),
          refinement,
        ),
      ).toEqual({ phase: "extracting" });
    },
  );

  it.each(["reviewable", "applied"] as const)(
    "is done with the change count when the comparison is %s",
    (state) => {
      expect(
        roleBrainExtractionProgress(
          status({ diff: changeSet(state) }),
          refinement,
        ),
      ).toEqual({ changeCount: 4, phase: "done_refinement" });
    },
  );

  it.each(["failed", "dead_lettered"] as const)(
    "is failed when the comparison is %s",
    (state) => {
      expect(
        roleBrainExtractionProgress(
          status({
            diff: changeSet(state, { errorCode: "provider_rate_limited" }),
          }),
          refinement,
        ),
      ).toEqual({ errorCode: "provider_rate_limited", phase: "failed" });
    },
  );

  it("treats a stale comparison and another transcript's comparison as superseded", () => {
    expect(
      roleBrainExtractionProgress(
        status({ diff: changeSet("stale") }),
        refinement,
      ),
    ).toEqual({ phase: "superseded" });
    expect(
      roleBrainExtractionProgress(
        status({ diff: changeSet("reviewable", { transcriptId: id(9) }) }),
        refinement,
      ),
    ).toEqual({ phase: "superseded" });
  });

  it("reads the comparison for a refinement and the first job for a generation, never the other", () => {
    const both = status({
      diff: changeSet("failed"),
      generation: job("succeeded"),
      itemCount: 2,
    });

    expect(roleBrainExtractionProgress(both, generation).phase).toBe("done");
    expect(roleBrainExtractionProgress(both, refinement).phase).toBe("failed");
  });
});

describe("roleBrainFailureMessageKey", () => {
  it.each([
    ["generation", "provider_unavailable", "generation.errors.unavailable"],
    ["generation", "provider_timeout", "generation.errors.timeout"],
    [
      "generation",
      "role_brain_output_invalid",
      "generation.errors.invalidOutput",
    ],
    ["generation", "stale_superseded", "generation.errors.superseded"],
    ["generation", "claim_lease_expired", "generation.errors.expired"],
    ["refinement", "claim_lease_expired", "diff.providerErrors.provider"],
    ["generation", null, "generation.errors.provider"],
    ["generation", "something_new", "generation.errors.provider"],
    ["refinement", "provider_rate_limited", "diff.providerErrors.rateLimited"],
    ["refinement", "provider_timeout", "diff.providerErrors.provider"],
    ["refinement", null, "diff.providerErrors.provider"],
  ] as const)("words %s failure %s as %s", (kind, code, key) => {
    expect(roleBrainFailureMessageKey(kind, code)).toBe(key);
  });
});
