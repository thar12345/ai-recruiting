// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ readChatPilot: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/features/chat/chat-pilot.server", () => ({
  readChatPilot: mocks.readChatPilot,
}));

import {
  oldSourcingWriteRefusal,
  refusesOldSourcingWrite,
} from "./old-sourcing-write-guard";

const member = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};

describe("refusesOldSourcingWrite", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it.each([
    ["not_enrolled", false],
    ["enrolled", true],
    ["unavailable", true],
  ] as const)("reads %s as refuse=%s", async (read, refuses) => {
    mocks.readChatPilot.mockResolvedValue(read);
    await expect(refusesOldSourcingWrite(member)).resolves.toBe(refuses);
    expect(mocks.readChatPilot).toHaveBeenCalledExactlyOnceWith(member);
  });

  it("refuses with the error every old action state carries", () => {
    expect(oldSourcingWriteRefusal).toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(Object.isFrozen(oldSourcingWriteRefusal)).toBe(true);
  });
});
