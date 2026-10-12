import { describe, expect, it } from "vitest";

import { candidatePipelineStates } from "../src/candidate-pipeline.js";
import {
  candidateStageReasonMaxLength,
  candidateStageTargets,
  isCandidateStageTarget,
  nextCandidateStage,
  validateCandidateStageReason,
} from "../src/candidate-stage.js";

describe("candidate stage targets", () => {
  it("are exactly the three recorded stages", () => {
    expect(candidateStageTargets).toEqual([
      "scheduled",
      "interviewing",
      "offer",
    ]);
    expect(isCandidateStageTarget("interviewing")).toBe(true);
    expect(isCandidateStageTarget("hired")).toBe(false);
    expect(isCandidateStageTarget("introduced")).toBe(false);
  });

  it("advance along the legal graph and stop at offer", () => {
    expect(nextCandidateStage("introduced")).toBe("scheduled");
    expect(nextCandidateStage("scheduled")).toBe("interviewing");
    expect(nextCandidateStage("interviewing")).toBe("offer");
    expect(nextCandidateStage("offer")).toBeNull();
  });

  it.each(
    candidatePipelineStates.filter(
      (state) => !["introduced", "scheduled", "interviewing"].includes(state),
    ),
  )("offers no stage from %s", (state) => {
    expect(nextCandidateStage(state)).toBeNull();
  });
});

describe("candidate stage note", () => {
  it("treats a missing or blank note as none", () => {
    expect(validateCandidateStageReason(null)).toEqual({
      ok: true,
      value: null,
    });
    expect(validateCandidateStageReason(" \n\t ")).toEqual({
      ok: true,
      value: null,
    });
  });

  it("trims and normalizes to NFC", () => {
    expect(validateCandidateStageReason("  Café chat \n")).toEqual({
      ok: true,
      value: "Café chat",
    });
  });

  it("accepts exactly the limit in characters and refuses one more", () => {
    expect(
      validateCandidateStageReason("x".repeat(candidateStageReasonMaxLength)),
    ).toMatchObject({ ok: true });
    expect(
      validateCandidateStageReason("\u{1F600}".repeat(1000)),
    ).toMatchObject({ ok: true });
    expect(
      validateCandidateStageReason(
        "x".repeat(candidateStageReasonMaxLength + 1),
      ),
    ).toEqual({ code: "text_too_long", ok: false });
  });
});
