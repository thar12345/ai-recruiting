import { describe, expect, it, vi } from "vitest";

import type { CandidateTransitionActor } from "@provena/domain";

import {
  transitionCandidate,
  type CandidatePipelinePort,
  type RecordedCandidateTransition,
  type TransitionCandidateCommand,
} from "../src/index.js";

const candidacyId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const member: CandidateTransitionActor = Object.freeze({
  kind: "member",
  memberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
});

const recorded: RecordedCandidateTransition = Object.freeze({
  candidacyId,
  from: "surfaced",
  lockVersion: 1n,
  occurredAt: new Date("2026-08-30T12:00:00.000Z"),
  sequenceNumber: 2n,
  stateEventId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  to: "cpl_approved",
});

function command(
  overrides: Partial<TransitionCandidateCommand> = {},
): TransitionCandidateCommand {
  return Object.freeze({
    actor: member,
    candidacyId,
    causationId: null,
    correlationId: null,
    expectedFrom: "surfaced",
    expectedLockVersion: 0n,
    occurredAt: null,
    reason: null,
    sourceId: null,
    sourceType: "review_action",
    to: "cpl_approved",
    ...overrides,
  });
}

function port(
  result: Awaited<ReturnType<CandidatePipelinePort["recordTransition"]>>,
): CandidatePipelinePort {
  return {
    recordTransition: vi.fn().mockResolvedValue(result),
  };
}

describe("transitionCandidate", () => {
  it("applies a legal move and returns what the log recorded", async () => {
    const pipeline = port({ outcome: "transitioned", transition: recorded });

    await expect(transitionCandidate(pipeline, command())).resolves.toEqual({
      ok: true,
      outcome: "transitioned",
      transition: recorded,
    });
    expect(pipeline.recordTransition).toHaveBeenCalledTimes(1);
  });

  it("reports a replayed source as already applied rather than an error", async () => {
    const pipeline = port({ outcome: "already_applied", transition: recorded });

    await expect(transitionCandidate(pipeline, command())).resolves.toEqual({
      ok: true,
      outcome: "already_applied",
      transition: recorded,
    });
  });

  it("refuses an illegal move without reaching the database", async () => {
    const pipeline = port({ outcome: "transitioned", transition: recorded });

    await expect(
      transitionCandidate(
        pipeline,
        command({ expectedFrom: "surfaced", to: "offer" }),
      ),
    ).resolves.toEqual({
      error: { code: "illegal_candidate_transition", kind: "validation" },
      ok: false,
    });
    expect(pipeline.recordTransition).not.toHaveBeenCalled();
  });

  it("refuses an unreasoned rejection without reaching the database", async () => {
    const pipeline = port({ outcome: "transitioned", transition: recorded });

    await expect(
      transitionCandidate(
        pipeline,
        command({ reason: "  ", to: "cpl_rejected" }),
      ),
    ).resolves.toEqual({
      error: {
        code: "candidate_transition_reason_required",
        kind: "validation",
      },
      ok: false,
    });
    expect(pipeline.recordTransition).not.toHaveBeenCalled();
  });

  it("lets the database decide when the caller knows no current state", async () => {
    const pipeline = port({ outcome: "illegal_transition" });

    await expect(
      transitionCandidate(
        pipeline,
        command({ expectedFrom: null, to: "offer" }),
      ),
    ).resolves.toEqual({
      error: { code: "illegal_candidate_transition", kind: "validation" },
      ok: false,
    });
    expect(pipeline.recordTransition).toHaveBeenCalledTimes(1);
  });

  it("maps every refusal the database can return", async () => {
    const expected = [
      ["conflict", { code: "candidate_version_conflict", kind: "conflict" }],
      ["not_found", { code: "candidate_not_found", kind: "not_found" }],
      [
        "source_conflict",
        { code: "candidate_transition_source_conflict", kind: "conflict" },
      ],
      [
        "illegal_transition",
        { code: "illegal_candidate_transition", kind: "validation" },
      ],
      [
        "reason_required",
        { code: "candidate_transition_reason_required", kind: "validation" },
      ],
      [
        "source_required",
        { code: "candidate_transition_source_required", kind: "validation" },
      ],
    ] as const;

    for (const [outcome, error] of expected) {
      await expect(
        transitionCandidate(port({ outcome }), command({ expectedFrom: null })),
      ).resolves.toEqual({ error, ok: false });
    }
  });
});
