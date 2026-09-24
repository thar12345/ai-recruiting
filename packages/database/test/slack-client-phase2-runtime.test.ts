import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  query: vi.fn(),
  disconnect: vi.fn(async () => undefined),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const url =
  "postgresql://provena_web_login:synthetic@127.0.0.1:55922/postgres?sslmode=disable";
const id = "11111111-1111-4111-8111-111111111111";
const actor = { actorMemberId: id, actorAuthUserId: id };
const action = {
  submissionId: id,
  actionNonce: id,
  channelId: "C0SYNTH",
  teamId: "T0SYNTH",
  userId: "U0SYNTH",
};
const context = {
  providerConnectionId: id,
  channelId: "C0SYNTH",
  threadTs: "100.001",
  actorUserId: null,
};
const sweep = { limit: 25, now: new Date("2026-09-23T12:00:00Z") };

describe("Slack phase2 runtime authority", () => {
  beforeEach(() => vi.clearAllMocks());
  it("keeps ingress and Member reads unavailable to workers and readiness handles", async () => {
    for (const runtime of [
      "worker",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await expect(
        database.authorizeSlackAction(action),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.loadSubmissionClientState({ ...actor, submissionId: id }),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.loadOperatorTasks({ ...actor, limit: 25 }),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.loadMemberSendingFacetsWithClientDecisions({
          ...actor,
          campaignId: id,
          pageMembershipIds: [],
        }),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });
  it("keeps capture and chase work unavailable to web and readiness handles", async () => {
    for (const runtime of [
      "web",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await expect(
        database.loadSlackThreadContext(context),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.loadSubmissionDecisionCard({ submissionId: id }),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.listSlackSubmissionThreads(sweep),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.raisePendingClientChaseTasks(sweep),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });
  it("rejects every phase2 call after its handle closes", async () => {
    const web = createDatabase(url, { runtime: "web" });
    await web.close();
    await expect(web.authorizeSlackAction(action)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    await expect(web.countOpenOperatorTasks(actor)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    const worker = createDatabase(url, { runtime: "worker" });
    await worker.close();
    await expect(worker.loadSlackThreadContext(context)).rejects.toBeInstanceOf(
      RuntimeDatabaseError,
    );
    await expect(
      worker.loadSubmissionDecisionCard({ submissionId: id }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.listSlackSubmissionThreads(sweep),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
