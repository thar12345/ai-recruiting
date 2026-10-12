import { describe, expect, it } from "vitest";

import { candidatePipelineStates } from "../src/candidate-pipeline.js";
import {
  candidateStageReasonMaxLength,
  candidateStageTargets,
  candidateStageTargetsFrom,
  isCandidateStageTarget,
  validateCandidateStageReason,
} from "../src/candidate-stage.js";

describe("candidate stage targets", () => {
  it("are exactly the three stages and the three final outcomes", () => {
    expect(candidateStageTargets).toEqual([
      "scheduled",
      "interviewing",
      "offer",
      "hired",
      "offer_declined",
      "rejected_by_client",
    ]);
    expect(isCandidateStageTarget("interviewing")).toBe(true);
    expect(isCandidateStageTarget("hired")).toBe(true);
    expect(isCandidateStageTarget("offer_declined")).toBe(true);
    expect(isCandidateStageTarget("rejected_by_client")).toBe(true);
    expect(isCandidateStageTarget("introduced")).toBe(false);
    expect(isCandidateStageTarget("archived")).toBe(false);
  });

  it("list the next stage first and then the outcomes the graph allows", () => {
    expect(candidateStageTargetsFrom("introduced")).toEqual([
      "scheduled",
      "rejected_by_client",
    ]);
    expect(candidateStageTargetsFrom("scheduled")).toEqual([
      "interviewing",
      "rejected_by_client",
    ]);
    expect(candidateStageTargetsFrom("interviewing")).toEqual([
      "offer",
      "rejected_by_client",
    ]);
    expect(candidateStageTargetsFrom("offer")).toEqual([
      "hired",
      "offer_declined",
      "rejected_by_client",
    ]);
  });

  it.each(
    candidatePipelineStates.filter(
      (state) =>
        !["introduced", "scheduled", "interviewing", "offer"].includes(state),
    ),
  )("offers no target from %s", (state) => {
    expect(candidateStageTargetsFrom(state)).toEqual([]);
  });

  it.each(["hired", "offer_declined", "rejected_by_client"] as const)(
    "leaves %s with no successor",
    (state) => {
      expect(candidateStageTargetsFrom(state)).toEqual([]);
    },
  );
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
