import { describe, expect, it, vi } from "vitest";

import { acknowledgeReplyHandoff } from "../src/index.ts";

const messageId = "9f8e7d6c-5b4a-4392-8172-635445362718";
const now = new Date("2026-09-09T12:00:00.000Z");

describe("acknowledgeReplyHandoff", () => {
  it("defers generation authority to the durable database evidence", async () => {
    const acknowledge = vi.fn().mockResolvedValue("accepted");
    await expect(
      acknowledgeReplyHandoff(
        { store: { acknowledge } },
        {
          dispatchGeneration: 2,
          messageId,
          now,
          observed: { currentGeneration: 5, state: "pending" },
        },
      ),
    ).resolves.toEqual({ outcome: "accepted" });
    expect(acknowledge).toHaveBeenCalledWith({
      dispatchGeneration: 2,
      messageId,
      now,
    });
  });

  it("does not ask the database to re-accept an observed accepted handoff", async () => {
    const acknowledge = vi.fn();
    await expect(
      acknowledgeReplyHandoff(
        { store: { acknowledge } },
        {
          dispatchGeneration: 3,
          messageId,
          now,
          observed: { currentGeneration: 3, state: "accepted" },
        },
      ),
    ).resolves.toEqual({
      outcome: "refused",
      reasonCode: "reply_handoff_already_accepted",
    });
    expect(acknowledge).not.toHaveBeenCalled();
  });

  it.each([
    ["already_accepted", "reply_handoff_already_accepted"],
    ["stale_generation", "reply_handoff_generation_stale"],
    ["not_found", "reply_handoff_not_found"],
  ] as const)(
    "maps %s without inventing acceptance",
    async (outcome, reasonCode) => {
      await expect(
        acknowledgeReplyHandoff(
          { store: { acknowledge: vi.fn().mockResolvedValue(outcome) } },
          { dispatchGeneration: 1, messageId, now, observed: null },
        ),
      ).resolves.toEqual({ outcome: "refused", reasonCode });
    },
  );
});
