// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  requestRoleBrainGeneration: vi.fn(),
  redirect: vi.fn(),
  revalidatePath: vi.fn(),
  requireActiveMember: vi.fn(),
  scheduleWake: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  requestRoleBrainGeneration: mocks.requestRoleBrainGeneration,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedA2OutboxWake: mocks.scheduleWake,
}));

import { idleRoleBrainGenerationActionState } from "./generation-action-state";
import { requestRoleBrainGenerationAction } from "./generation-actions";

const actor = Object.freeze({
  authUserId: "11111111-1111-4111-8111-111111111111",
  id: "22222222-2222-4222-8222-222222222222",
});
const roleId = "33333333-3333-4333-8333-333333333333";
const transcriptId = "44444444-4444-4444-8444-444444444444";
const idempotencyKey = "55555555-5555-4555-8555-555555555555";
const jobId = "66666666-6666-4666-8666-666666666666";
const outboxEventId = "77777777-7777-4777-8777-777777777777";
const database = Object.freeze({ close: mocks.close });

function form(): FormData {
  const value = new FormData();
  value.set("idempotencyKey", idempotencyKey);
  value.set("roleId", roleId);
  value.set("transcriptId", transcriptId);
  return value;
}

describe("Role Brain generation Server Action", () => {
  beforeEach(() => {
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.requireActiveMember.mockReset().mockResolvedValue(actor);
    mocks.requestRoleBrainGeneration.mockReset().mockResolvedValue({
      generation: {
        jobId,
        outboxEventId,
      },
      ok: true,
    });
    mocks.redirect.mockReset().mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.revalidatePath.mockReset();
    mocks.scheduleWake.mockReset();
  });

  it("commits the request before scheduling the A2-only wake", async () => {
    await expect(
      requestRoleBrainGenerationAction(
        idleRoleBrainGenerationActionState,
        form(),
      ),
    ).resolves.toEqual({ jobId, status: "success" });

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.requestRoleBrainGeneration).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        idempotencyKey,
        roleId,
        transcriptId,
      }),
    );
    expect(mocks.scheduleWake).toHaveBeenCalledWith({
      correlationId: expect.any(String),
      outboxEventId,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/roles/${roleId}`);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("rejects unknown fields without opening a database", async () => {
    const value = form();
    value.set("transcriptText", "sensitive text");
    await expect(
      requestRoleBrainGenerationAction(
        idleRoleBrainGenerationActionState,
        value,
      ),
    ).resolves.toEqual({ code: "conflict", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("does not schedule a wake when the transaction fails", async () => {
    mocks.requestRoleBrainGeneration.mockResolvedValue({
      error: { code: "role_brain_generation_unavailable", kind: "unavailable" },
      ok: false,
    });
    await expect(
      requestRoleBrainGenerationAction(
        idleRoleBrainGenerationActionState,
        form(),
      ),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
  });

  it("does not swallow a forbidden redirect", async () => {
    mocks.requestRoleBrainGeneration.mockResolvedValue({
      error: { code: "role_brain_generation_forbidden", kind: "forbidden" },
      ok: false,
    });
    await expect(
      requestRoleBrainGenerationAction(
        idleRoleBrainGenerationActionState,
        form(),
      ),
    ).rejects.toThrow("redirect:/not-authorized");
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
  });
});
