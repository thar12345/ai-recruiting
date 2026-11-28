import { describe, expect, it, vi } from "vitest";
import { createLinkedInInboundRepository } from "../src/linkedin-inbound-repository.ts";

const id = "00000000-0000-4000-8000-000000000001";
class SyntheticDatabaseError extends Error {}
function setup(result: unknown) {
  const execute = vi.fn<
    (
      query: TemplateStringsArray,
      ...values: readonly unknown[]
    ) => Promise<unknown>
  >(async () => [{ result }]);
  return {
    execute,
    repository: createLinkedInInboundRepository(
      execute,
      () => new SyntheticDatabaseError(),
    ),
  };
}

describe("LinkedIn inbound reducer repository", () => {
  it("calls the single protected reducer door with only the correlation id", async () => {
    const { execute, repository } = setup({ outcome: "idle" });
    await expect(
      repository.reduceLinkedInInboundObservation({ correlationId: id }),
    ).resolves.toEqual({ outcome: "idle" });
    expect(execute.mock.calls[0]?.[0].join("?")).toBe(
      "select private.reduce_linkedin_inbound_observation(?::uuid) as result",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([id]);
  });
  it("parses a refused door", async () => {
    const { repository } = setup({ outcome: "invalid_request" });
    await expect(
      repository.reduceLinkedInInboundObservation({ correlationId: id }),
    ).resolves.toEqual({ outcome: "invalid_request" });
  });
  it.each([
    ["attributed", null, 0],
    ["pre_boundary_history", null, 0],
    ["outbound_echo", null, 0],
    ["quarantined", "direction_unproven", 3],
    ["quarantined", "control_inventory_incomplete", 0],
  ] as const)(
    "parses %s / %s",
    async (disposition, reasonCode, intentsCreated) => {
      const attributed = disposition === "attributed";
      const result = {
        outcome: "reduced",
        observationId: id,
        disposition,
        reasonCode,
        messageId: attributed ? id : null,
        conversationId: attributed ? id : null,
        intentsCreated,
      };
      const { repository } = setup(result);
      await expect(
        repository.reduceLinkedInInboundObservation({ correlationId: id }),
      ).resolves.toEqual(result);
    },
  );
  it.each([
    ["unknown outcome", { outcome: "busy" }],
    ["idle with extra fields", { outcome: "idle", observationId: id }],
    [
      "unknown disposition",
      {
        outcome: "reduced",
        observationId: id,
        disposition: "ignored",
        reasonCode: null,
        messageId: null,
        conversationId: null,
        intentsCreated: 0,
      },
    ],
    [
      "quarantine without reason",
      {
        outcome: "reduced",
        observationId: id,
        disposition: "quarantined",
        reasonCode: null,
        messageId: null,
        conversationId: null,
        intentsCreated: 0,
      },
    ],
    [
      "attribution with a reason",
      {
        outcome: "reduced",
        observationId: id,
        disposition: "attributed",
        reasonCode: "direction_unproven",
        messageId: id,
        conversationId: id,
        intentsCreated: 0,
      },
    ],
    [
      "unknown reason",
      {
        outcome: "reduced",
        observationId: id,
        disposition: "quarantined",
        reasonCode: "display_name",
        messageId: null,
        conversationId: null,
        intentsCreated: 0,
      },
    ],
    [
      "leaked body",
      {
        outcome: "reduced",
        observationId: id,
        disposition: "attributed",
        reasonCode: null,
        messageId: id,
        conversationId: id,
        intentsCreated: 0,
        body: "private",
      },
    ],
    [
      "invalid identifier",
      {
        outcome: "reduced",
        observationId: "observation",
        disposition: "attributed",
        reasonCode: null,
        messageId: null,
        conversationId: null,
        intentsCreated: 0,
      },
    ],
    [
      "attribution without its message",
      {
        outcome: "reduced",
        observationId: id,
        disposition: "attributed",
        reasonCode: null,
        messageId: null,
        conversationId: id,
        intentsCreated: 0,
      },
    ],
    [
      "quarantine carrying a message",
      {
        outcome: "reduced",
        observationId: id,
        disposition: "quarantined",
        reasonCode: "poll_conflict",
        messageId: id,
        conversationId: id,
        intentsCreated: 1,
      },
    ],
    [
      "negative intent count",
      {
        outcome: "reduced",
        observationId: id,
        disposition: "quarantined",
        reasonCode: "poll_conflict",
        messageId: null,
        conversationId: null,
        intentsCreated: -1,
      },
    ],
  ])("fails closed on %s", async (_name, result) => {
    const { repository } = setup(result);
    await expect(
      repository.reduceLinkedInInboundObservation({ correlationId: id }),
    ).rejects.toBeInstanceOf(SyntheticDatabaseError);
  });
  it("refuses malformed commands before SQL", async () => {
    const { execute, repository } = setup({ outcome: "idle" });
    await expect(
      repository.reduceLinkedInInboundObservation({ correlationId: "nope" }),
    ).rejects.toBeInstanceOf(SyntheticDatabaseError);
    await expect(
      repository.reduceLinkedInInboundObservation({
        correlationId: id,
        limit: 1,
      } as never),
    ).rejects.toBeInstanceOf(SyntheticDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });
  it("hides a database failure behind the opaque error", async () => {
    const execute = vi.fn().mockRejectedValue(new Error("private sql"));
    const repository = createLinkedInInboundRepository(
      execute,
      () => new SyntheticDatabaseError(),
    );
    await expect(
      repository.reduceLinkedInInboundObservation({ correlationId: id }),
    ).rejects.toBeInstanceOf(SyntheticDatabaseError);
  });
});
