import { describe, expect, it, vi } from "vitest";

import type { TransitionCandidateCommand } from "@provena/application";

import {
  createCandidatePipelineRepository,
  type CandidatePipelineQueryExecutor,
} from "../src/candidate-pipeline-repository.js";

const candidacyId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const memberId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const stateEventId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const sourceId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const safeDatabaseError = "The runtime database is unavailable.";
const occurredAt = new Date("2026-08-30T12:00:00.000Z");

function command(
  overrides: Partial<TransitionCandidateCommand> = {},
): TransitionCandidateCommand {
  return Object.freeze<TransitionCandidateCommand>({
    actor: { kind: "member", memberId },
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

const successRow = Object.freeze({
  candidacyId,
  fromState: "surfaced",
  lockVersion: 1n,
  occurredAt,
  outcome: "transitioned",
  sequenceNumber: 2n,
  stateEventId,
  toState: "cpl_approved",
});

const refusalRow = Object.freeze({
  candidacyId: null,
  fromState: null,
  lockVersion: null,
  occurredAt: null,
  outcome: "conflict",
  sequenceNumber: null,
  stateEventId: null,
  toState: null,
});

function repository(execute: CandidatePipelineQueryExecutor) {
  return createCandidatePipelineRepository(
    execute,
    () => new Error(safeDatabaseError),
  );
}

function executorReturning(rows: unknown): CandidatePipelineQueryExecutor {
  return vi.fn().mockResolvedValue(rows);
}

describe("candidate pipeline repository", () => {
  it("maps a successful transition", async () => {
    await expect(
      repository(executorReturning([successRow])).recordTransition(command()),
    ).resolves.toEqual({
      outcome: "transitioned",
      transition: {
        candidacyId,
        from: "surfaced",
        lockVersion: 1n,
        occurredAt,
        sequenceNumber: 2n,
        stateEventId,
        to: "cpl_approved",
      },
    });
  });

  it("accepts an integer sequence and lock version from the driver", async () => {
    const result = await repository(
      executorReturning([{ ...successRow, lockVersion: 1, sequenceNumber: 2 }]),
    ).recordTransition(command());

    expect(result).toEqual({
      outcome: "transitioned",
      transition: expect.objectContaining({
        lockVersion: 1n,
        sequenceNumber: 2n,
      }),
    });
  });

  it("passes every refusal through without inventing a transition", async () => {
    for (const outcome of [
      "conflict",
      "illegal_transition",
      "not_found",
      "reason_required",
      "source_conflict",
      "source_required",
    ]) {
      await expect(
        repository(
          executorReturning([{ ...refusalRow, outcome }]),
        ).recordTransition(command()),
      ).resolves.toEqual({ outcome });
    }
  });

  it("spreads each actor kind into its own exclusive column", async () => {
    const cases = [
      [{ kind: "member", memberId } as const, 3],
      [{ kind: "person", personId: memberId } as const, 4],
      [{ externalActorId: memberId, kind: "external_user" } as const, 5],
      [{ kind: "provider", providerConnectionId: memberId } as const, 6],
    ] as const;

    for (const [actor, populatedIndex] of cases) {
      const execute = executorReturning([successRow]);
      await repository(execute).recordTransition(command({ actor }));

      // Values start at the candidacy id; indexes 3..6 are the four actor
      // columns the event log check constraint keeps mutually exclusive.
      const values = vi.mocked(execute).mock.calls[0]?.slice(1) ?? [];
      expect(values[2]).toBe(actor.kind);
      for (let index = 3; index <= 6; index += 1) {
        expect(values[index]).toBe(index === populatedIndex ? memberId : null);
      }
    }
  });

  it("sends a system actor with no actor identifier at all", async () => {
    const execute = executorReturning([successRow]);
    await repository(execute).recordTransition(
      command({ actor: { kind: "system" } }),
    );

    const values = vi.mocked(execute).mock.calls[0]?.slice(1) ?? [];
    expect(values[2]).toBe("system");
    expect(values.slice(3, 7)).toEqual([null, null, null, null]);
  });

  it("lowercases the identifiers it forwards", async () => {
    const execute = executorReturning([successRow]);
    await repository(execute).recordTransition(
      command({
        candidacyId: candidacyId.toUpperCase(),
        correlationId: sourceId.toUpperCase(),
        sourceId: sourceId.toUpperCase(),
      }),
    );

    const values = vi.mocked(execute).mock.calls[0]?.slice(1) ?? [];
    expect(values[0]).toBe(candidacyId);
    expect(values[8]).toBe(sourceId);
    expect(values[12]).toBe(sourceId);
  });

  it.each([
    ["a malformed candidacy id", { candidacyId: "not-a-uuid" }],
    ["a malformed source id", { sourceId: "not-a-uuid" }],
    ["a malformed correlation id", { correlationId: "not-a-uuid" }],
    ["a malformed causation id", { causationId: "not-a-uuid" }],
    ["a malformed actor id", { actor: { kind: "member", memberId: "x" } }],
    ["a blank source type", { sourceType: "   " }],
    ["an over-long source type", { sourceType: "a".repeat(101) }],
    ["a negative lock version", { expectedLockVersion: -1n }],
    ["an invalid timestamp", { occurredAt: new Date(Number.NaN) }],
  ])("refuses to send %s", async (_label, overrides) => {
    const execute = executorReturning([successRow]);

    await expect(
      repository(execute).recordTransition(
        command(overrides as Partial<TransitionCandidateCommand>),
      ),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["no rows", []],
    ["more than one row", [successRow, successRow]],
    ["an unknown outcome", [{ ...refusalRow, outcome: "surprise" }]],
    ["a missing column", [{ ...successRow, occurredAt: undefined }]],
    [
      "a state the contract does not define",
      [{ ...successRow, toState: "hired" }],
    ],
    [
      "a state other than the one commanded",
      [{ ...successRow, toState: "published" }],
    ],
    [
      "another candidacy's transition",
      [{ ...successRow, candidacyId: memberId }],
    ],
    ["a sequence number below one", [{ ...successRow, sequenceNumber: 0n }]],
    ["a negative lock version", [{ ...successRow, lockVersion: -1n }]],
  ])("refuses to believe a result with %s", async (_label, rows) => {
    await expect(
      repository(executorReturning(rows)).recordTransition(command()),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("hides the underlying failure when the query throws", async () => {
    const execute = vi
      .fn()
      .mockRejectedValue(new Error("connection to 10.0.0.1 refused"));

    await expect(
      repository(execute).recordTransition(command()),
    ).rejects.toThrow(safeDatabaseError);
  });
});
