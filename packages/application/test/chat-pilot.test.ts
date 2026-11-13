import { describe, expect, it, vi } from "vitest";

import { loadChatPilotEnrollment, type ChatPilotPort } from "../src/index.ts";

const actor = {
  actorAuthUserId: "00000000-0000-4000-8000-000000000002",
  actorMemberId: "00000000-0000-4000-8000-000000000001",
};

function port(
  result: Awaited<ReturnType<ChatPilotPort["loadChatPilotEnrollment"]>>,
) {
  const call = vi.fn().mockResolvedValue(result);
  return {
    call,
    port: { loadChatPilotEnrollment: call } satisfies ChatPilotPort,
  };
}

describe("loadChatPilotEnrollment", () => {
  it("returns what the port reads for an enrolled and a not enrolled Member", async () => {
    for (const enrolled of [true, false]) {
      const { call, port: ports } = port({ enrolled, outcome: "loaded" });
      await expect(loadChatPilotEnrollment(ports, actor)).resolves.toEqual({
        enrolled,
        outcome: "loaded",
      });
      expect(call).toHaveBeenCalledWith(actor);
    }
  });

  it("passes a forbidden actor through", async () => {
    const { port: ports } = port({ outcome: "actor_forbidden" });
    await expect(loadChatPilotEnrollment(ports, actor)).resolves.toEqual({
      outcome: "actor_forbidden",
    });
  });

  it("refuses a malformed actor before the port is called", async () => {
    const { call, port: ports } = port({ enrolled: true, outcome: "loaded" });
    for (const patch of [
      { actorMemberId: "nope" },
      { actorAuthUserId: "" },
      { actorMemberId: `${actor.actorMemberId}x` },
    ]) {
      await expect(
        loadChatPilotEnrollment(ports, { ...actor, ...patch }),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    expect(call).not.toHaveBeenCalled();
  });
});
