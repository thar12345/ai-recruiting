import { describe, expect, it, vi } from "vitest";

import {
  createRoleBrainGenerationRepository,
  type RoleBrainGenerationQueryExecutor,
} from "../src/role-brain-generation-repository.js";

const ids = {
  actorAuthUserId: "00000000-0000-4000-8000-000000000201",
  actorMemberId: "00000000-0000-4000-8000-000000000101",
  aiRunId: "00000000-0000-4000-8000-000000000901",
  companyId: "00000000-0000-4000-8000-000000000401",
  correlationId: "00000000-0000-4000-8000-000000000801",
  idempotencyKey: "00000000-0000-4000-8000-000000000802",
  jobId: "00000000-0000-4000-8000-000000000803",
  outboxEventId: "00000000-0000-4000-8000-000000000804",
  roleId: "00000000-0000-4000-8000-000000000301",
  transcriptId: "00000000-0000-4000-8000-000000000601",
} as const;

describe("Role Brain generation repository", () => {
  it("maps the protected request without returning content", async () => {
    const execute = vi
      .fn<RoleBrainGenerationQueryExecutor>()
      .mockResolvedValue([
        {
          aiRunId: ids.aiRunId,
          companyId: ids.companyId,
          jobId: ids.jobId,
          outboxEventId: ids.outboxEventId,
          outcome: "created",
          roleId: ids.roleId,
          transcriptId: ids.transcriptId,
          wasReplayed: false,
        },
      ]);
    await expect(
      createRoleBrainGenerationRepository(execute).requestRoleBrainGeneration({
        actorAuthUserId: ids.actorAuthUserId,
        actorMemberId: ids.actorMemberId,
        correlationId: ids.correlationId,
        idempotencyKey: ids.idempotencyKey,
        roleId: ids.roleId,
        transcriptId: ids.transcriptId,
      }),
    ).resolves.toMatchObject({ outcome: "created", jobId: ids.jobId });
  });

  it("dead-letters only through the dedicated worker command", async () => {
    const execute = vi.fn().mockResolvedValue([{ outcome: "dead_lettered" }]);
    const repository = createRoleBrainGenerationRepository(execute);
    await expect(
      repository.deadLetterRoleBrainGeneration(
        "11111111-1111-4111-8111-111111111111",
      ),
    ).resolves.toEqual({ outcome: "dead_lettered" });
    expect(execute).toHaveBeenCalledOnce();
  });
});
