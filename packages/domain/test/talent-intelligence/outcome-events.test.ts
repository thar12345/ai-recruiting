import { describe, expect, it } from "vitest";

import {
  candidatePipelineStates,
  isOutcomeEventShape,
  isOutcomeReasonCode,
  outcomeEventOutcomesByStage,
  outcomeEventShapes,
  outcomeEventSourceKinds,
  outcomeEventStages,
  outcomePipelineStateMapping,
  outcomePipelineStates,
  outcomeProjectionCursorKinds,
  outcomeReasonCodesMaximum,
  outcomeReasonLists,
  outcomeRestampKinds,
  outcomeSkippedPipelineStates,
  selectOutcomeReasonCodes,
} from "../../src/index.js";

describe("outcome event vocabularies", () => {
  it("gives every stage at least one outcome and every shape a known stage", () => {
    for (const stage of outcomeEventStages) {
      expect(outcomeEventOutcomesByStage[stage].length).toBeGreaterThan(0);
    }
    for (const shape of outcomeEventShapes) {
      expect(outcomeEventStages).toContain(shape.stage);
      expect(outcomeEventSourceKinds).toContain(shape.sourceKind);
      expect(outcomeEventOutcomesByStage[shape.stage]).toContain(shape.outcome);
    }
  });

  it("walks the nine sources and the two restamps, each once", () => {
    expect(outcomeProjectionCursorKinds).toEqual([
      ...outcomeEventSourceKinds,
      ...outcomeRestampKinds,
    ]);
    expect(new Set(outcomeProjectionCursorKinds).size).toBe(11);
    for (const kind of outcomeEventSourceKinds) {
      expect(
        outcomeEventShapes.some((shape) => shape.sourceKind === kind),
      ).toBe(true);
    }
  });

  it("maps exactly the ten pipeline states a source row cannot be better named by", () => {
    expect([...outcomePipelineStates].sort()).toEqual(
      [...candidatePipelineStates]
        .filter(
          (state) =>
            !(outcomeSkippedPipelineStates as readonly string[]).includes(
              state,
            ),
        )
        .sort(),
    );
    expect(outcomePipelineStates).toHaveLength(10);
    expect(outcomePipelineStateMapping.published).toEqual({
      outcome: "published",
      stage: "contacted",
    });
    expect(outcomePipelineStateMapping.in_sequence.stage).toBe("contacted");
    for (const state of outcomePipelineStates) {
      const { outcome, stage } = outcomePipelineStateMapping[state];
      if (stage !== "contacted") {
        expect(stage).toBe(outcome);
        expect(stage).toBe(state);
      }
    }
    for (const skipped of outcomeSkippedPipelineStates) {
      expect(candidatePipelineStates).toContain(skipped);
    }
  });

  it("lands both review paths on the same two outcomes with their own lists", () => {
    const reviewOutcomes = (kind: string) =>
      [
        ...new Set(
          outcomeEventShapes
            .filter((shape) => shape.sourceKind === kind)
            .map((shape) => `${shape.stage}/${shape.outcome}`),
        ),
      ].sort();
    expect(reviewOutcomes("chat_review_action")).toEqual([
      "cpl_reviewed/approved",
      "cpl_reviewed/rejected",
    ]);
    expect(reviewOutcomes("autonomous_review_decision")).toEqual(
      reviewOutcomes("chat_review_action"),
    );
    expect(
      isOutcomeEventShape(
        "autonomous_review_decision",
        "cpl_reviewed",
        "approved",
        "autonomous_review_quick_picks",
      ),
    ).toBe(true);
    expect(
      isOutcomeEventShape(
        "chat_review_action",
        "cpl_reviewed",
        "approved",
        "candidate_review_approval",
      ),
    ).toBe(true);
    expect(
      isOutcomeEventShape(
        "chat_review_action",
        "cpl_reviewed",
        "approved",
        "candidate_review_rejection",
      ),
    ).toBe(false);
  });

  it("uses each reason list by exactly the sources that own it", () => {
    const owners = (list: string) =>
      [
        ...new Set(
          outcomeEventShapes
            .filter((shape) =>
              (shape.reasonLists as readonly (string | null)[]).includes(list),
            )
            .map((shape) => shape.sourceKind),
        ),
      ].sort();
    expect(owners("autonomous_review_quick_picks")).toEqual([
      "autonomous_review_decision",
    ]);
    expect(owners("candidate_review_approval")).toEqual(["chat_review_action"]);
    expect(owners("candidate_review_rejection")).toEqual([
      "chat_review_action",
    ]);
    expect(owners("triage_decline_chips")).toEqual(["triage_close_feedback"]);
    expect(owners("triage_not_interested_chips")).toEqual([
      "triage_close_feedback",
    ]);
    expect(owners("slack_client_pass_reasons")).toEqual([
      "submission_decision",
    ]);
    expect(outcomeReasonLists).toHaveLength(6);
  });

  it("refuses a shape no source produces", () => {
    expect(
      isOutcomeEventShape("autonomous_judgement", "judged", "match", null),
    ).toBe(false);
    expect(
      isOutcomeEventShape("chat_run_result", "judged", "match", null),
    ).toBe(true);
    expect(
      isOutcomeEventShape(
        "triage_close_feedback",
        "triage_closed",
        "declined",
        null,
      ),
    ).toBe(false);
    expect(
      isOutcomeEventShape(
        "triage_close_feedback",
        "triage_closed",
        "declined",
        "triage_not_interested_chips",
      ),
    ).toBe(false);
    expect(
      isOutcomeEventShape(
        "submission_decision",
        "client_decided",
        "approved",
        "slack_client_pass_reasons",
      ),
    ).toBe(false);
    expect(
      isOutcomeEventShape("reply_label_event", "replied", "interested", null),
    ).toBe(true);
  });
});

describe("outcome reason codes", () => {
  it("accepts a standard code, a role brain item, a bare uuid and a dotted code", () => {
    expect(isOutcomeReasonCode("too_senior")).toBe(true);
    expect(
      isOutcomeReasonCode("brain:00000000-0000-4000-8000-000000000001"),
    ).toBe(true);
    expect(isOutcomeReasonCode("00000000-0000-4000-8000-000000000001")).toBe(
      true,
    );
    expect(isOutcomeReasonCode("a.b-c:d_e")).toBe(true);
  });

  it("refuses a space, an empty string, a hundred and one characters and a newline", () => {
    expect(isOutcomeReasonCode("too senior")).toBe(false);
    expect(isOutcomeReasonCode("")).toBe(false);
    expect(isOutcomeReasonCode("a".repeat(101))).toBe(false);
    expect(isOutcomeReasonCode("a".repeat(100))).toBe(true);
    expect(isOutcomeReasonCode("too_senior\n")).toBe(false);
    expect(isOutcomeReasonCode("café")).toBe(false);
  });

  it("keeps codes in the source's order and counts every one it drops", () => {
    expect(
      selectOutcomeReasonCodes([
        "too_senior",
        "a sentence",
        null,
        "wrong_domain",
      ]),
    ).toEqual({ codes: ["too_senior", "wrong_domain"], dropped: 2 });
    expect(selectOutcomeReasonCodes([])).toEqual({ codes: [], dropped: 0 });
  });

  it("stops at the maximum and counts the rest as dropped", () => {
    const raw = Array.from({ length: 53 }, (_, index) => `code_${index}`);
    const selected = selectOutcomeReasonCodes(raw);
    expect(selected.codes).toHaveLength(outcomeReasonCodesMaximum);
    expect(selected.codes[0]).toBe("code_0");
    expect(selected.codes.at(-1)).toBe("code_49");
    expect(selected.dropped).toBe(3);
  });
});
