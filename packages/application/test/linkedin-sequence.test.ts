import { describe, expect, it, vi } from "vitest";
import {
  saveLinkedInSequence,
  type LinkedInSequencePort,
  type SaveLinkedInSequenceCommand,
} from "../src/linkedin-sequence.ts";

const actor = {
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
};
const command: SaveLinkedInSequenceCommand = {
  roleId: "33333333-3333-4333-8333-333333333333",
  expectedLockVersion: 2n,
  expectedCurrentVersionId: "44444444-4444-4444-8444-444444444444",
  connectionNote: "Hi {first_name}",
  recruitingMessage: "Would you like to discuss {role_title}?",
  restoredFromVersionId: null,
  idempotencyKey: "55555555-5555-4555-8555-555555555555",
  correlationId: "66666666-6666-4666-8666-666666666666",
};

function port(): LinkedInSequencePort {
  return {
    loadLinkedInSequence: vi.fn<LinkedInSequencePort["loadLinkedInSequence"]>(),
    saveLinkedInSequence: vi
      .fn<LinkedInSequencePort["saveLinkedInSequence"]>()
      .mockResolvedValue({ outcome: "conflict" }),
    reviewLinkedInSequence:
      vi.fn<LinkedInSequencePort["reviewLinkedInSequence"]>(),
  };
}

describe("save LinkedIn sequence", () => {
  it.each([
    { connectionNote: " " },
    { recruitingMessage: "<b>Hello</b>" },
    { connectionNote: "a".repeat(301) },
    { recruitingMessage: "a".repeat(8001) },
    { connectionNote: "Hi {sender_name}" },
    { connectionNote: "Hi {first_name" },
  ])(
    "refuses invalid authored content before persistence %j",
    async (invalid) => {
      const repository = port();
      expect(
        await saveLinkedInSequence(repository, actor, {
          ...command,
          ...invalid,
        }),
      ).toMatchObject({
        outcome: "invalid_request",
        refusals: expect.any(Array),
      });
      expect(repository.saveLinkedInSequence).not.toHaveBeenCalled();
    },
  );

  it("preserves exact reviewed text, scope, concurrency and idempotency inputs", async () => {
    const repository = port();
    expect(await saveLinkedInSequence(repository, actor, command)).toEqual({
      outcome: "conflict",
    });
    expect(repository.saveLinkedInSequence).toHaveBeenCalledExactlyOnceWith(
      actor,
      command,
    );
  });

  it("uses the protected restore path instead of validating unrelated submitted copy", async () => {
    const repository = port();
    const restore = {
      ...command,
      connectionNote: "",
      recruitingMessage: "",
      restoredFromVersionId: command.expectedCurrentVersionId,
    };
    await saveLinkedInSequence(repository, actor, restore);
    expect(repository.saveLinkedInSequence).toHaveBeenCalledExactlyOnceWith(
      actor,
      restore,
    );
  });

  it.each([
    "actor_forbidden",
    "role_not_found",
    "campaign_locked",
    "invalid_request",
    "conflict",
  ] as const)("preserves the protected door refusal %s", async (outcome) => {
    const repository = port();
    vi.mocked(repository.saveLinkedInSequence).mockResolvedValue({ outcome });
    expect(await saveLinkedInSequence(repository, actor, command)).toEqual({
      outcome,
    });
  });

  it("lets infrastructure failure reach the transport without fabricating a saved version", async () => {
    const repository = port();
    vi.mocked(repository.saveLinkedInSequence).mockRejectedValue(
      new Error("unavailable"),
    );
    await expect(
      saveLinkedInSequence(repository, actor, command),
    ).rejects.toThrow("unavailable");
  });
});
