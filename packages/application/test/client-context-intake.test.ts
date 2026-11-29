import { describe, expect, it, vi } from "vitest";

import {
  acceptClientContextItemPart,
  type AcceptClientContextItemPartInput,
  type ClientContextIntakePort,
  type ContextItemPartResult,
} from "../src/client-context-intake.ts";

const now = new Date("2026-11-29T12:00:00.000Z");
const connectionId = "11111111-1111-4111-8111-111111111111";
const companyId = "22222222-2222-4222-8222-222222222222";
const roleId = "55555555-5555-4555-8555-555555555555";
const correlationId = "33333333-3333-4333-8333-333333333333";

function input(
  overrides: Partial<{
    roleId: string | null;
    content: unknown;
    kind: unknown;
    scope: { connectionId: string; companyId: string };
    correlationId: string;
  }> = {},
): AcceptClientContextItemPartInput {
  return {
    scope: overrides.scope ?? { connectionId, companyId },
    roleId: overrides.roleId === undefined ? roleId : overrides.roleId,
    correlationId: overrides.correlationId ?? correlationId,
    part: {
      kind: overrides.kind ?? "chat_thread",
      sourceGroup: "slack",
      originLabel: "Slack · Hiring",
      title: "Hiring thread",
      partIndex: 1,
      partCount: 1,
      content: overrides.content ?? "Line one\nLine two",
      idempotencyKey: "call-1",
    },
  };
}

function port(result: ContextItemPartResult | Error) {
  const acceptContextItemPart = vi.fn<
    ClientContextIntakePort["acceptContextItemPart"]
  >(() =>
    result instanceof Error ? Promise.reject(result) : Promise.resolve(result),
  );
  return { acceptContextItemPart } satisfies ClientContextIntakePort;
}

describe("acceptClientContextItemPart", () => {
  it("passes a normalized part and the scope to the port, and returns its answer", async () => {
    const answer: ContextItemPartResult = {
      outcome: "accepted",
      itemId: "66666666-6666-4666-8666-666666666666",
      outboxEventId: "77777777-7777-4777-8777-777777777777",
    };
    const fake = port(answer);
    await expect(
      acceptClientContextItemPart(
        fake,
        input({ content: "Line one\r\nLine two" }),
        now,
      ),
    ).resolves.toStrictEqual(answer);
    expect(fake.acceptContextItemPart).toHaveBeenCalledOnce();
    expect(fake.acceptContextItemPart).toHaveBeenCalledWith({
      connectionId,
      companyId,
      roleId,
      kind: "chat_thread",
      sourceGroup: "slack",
      originLabel: "Slack · Hiring",
      title: "Hiring thread",
      sourceUrl: null,
      sourceDatedOn: null,
      itemKey: null,
      partIndex: 1,
      partCount: 1,
      content: "Line one\r\nLine two",
      idempotencyKey: "call-1",
      correlationId,
    });
  });

  it("passes a Company-wide item with no Role", async () => {
    const fake = port({ outcome: "duplicate", itemId: roleId });
    await acceptClientContextItemPart(fake, input({ roleId: null }), now);
    expect(fake.acceptContextItemPart).toHaveBeenCalledWith(
      expect.objectContaining({ roleId: null }),
    );
  });

  it.each([
    ["a bad connection id", input({ scope: { connectionId: "x", companyId } })],
    ["a bad Company id", input({ scope: { connectionId, companyId: "x" } })],
    ["a bad Role id", input({ roleId: "not-a-uuid" })],
    ["a bad correlation id", input({ correlationId: "nope" })],
    ["an unknown kind", input({ kind: "memo" })],
    ["an empty text", input({ content: "   " })],
  ])(
    "answers invalid_request for %s without calling the port",
    async (_name, bad) => {
      const fake = port({ outcome: "not_found" });
      await expect(
        acceptClientContextItemPart(fake, bad, now),
      ).resolves.toStrictEqual({
        outcome: "invalid_request",
      });
      expect(fake.acceptContextItemPart).not.toHaveBeenCalled();
    },
  );

  it("answers too_large for a part over the per-call limit without calling the port", async () => {
    const fake = port({ outcome: "not_found" });
    await expect(
      acceptClientContextItemPart(
        fake,
        input({ content: "a".repeat(100_001) }),
        now,
      ),
    ).resolves.toStrictEqual({ outcome: "too_large" });
    expect(fake.acceptContextItemPart).not.toHaveBeenCalled();
  });

  it.each<ContextItemPartResult>([
    { outcome: "accepted", itemId: roleId, outboxEventId: null },
    { outcome: "received", itemId: roleId, receivedPartCount: 1, partCount: 3 },
    { outcome: "duplicate", itemId: roleId },
    { outcome: "source_not_allowed" },
    { outcome: "too_large" },
    { outcome: "limit_reached" },
    { outcome: "not_found" },
    { outcome: "part_conflict" },
    { outcome: "idempotency_conflict" },
    { outcome: "invalid_request" },
  ])("returns the port's %j answer unchanged", async (answer) => {
    await expect(
      acceptClientContextItemPart(port(answer), input(), now),
    ).resolves.toBe(answer);
  });

  it("lets a port failure propagate as the port threw it", async () => {
    const failure = new Error("fixed database failure");
    await expect(
      acceptClientContextItemPart(port(failure), input(), now),
    ).rejects.toBe(failure);
  });
});
