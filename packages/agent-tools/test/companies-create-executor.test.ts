import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CreateCompanyResult } from "@provena/application";

import { companiesCreateExecutor } from "../src/confirmation/companies-create-executor.ts";
import type {
  ProposalExecutorContext,
  ProposalExecutorPorts,
} from "../src/confirmation/index.ts";
import { ids } from "./support.ts";

const proposalId = "00000000-0000-4000-8000-0000000000c1";
const correlationId = "00000000-0000-4000-8000-0000000000c4";
const payload = {
  name: "Warp Synthetic",
  primaryDomain: "warp-synthetic.test",
  trainingUse: "denied",
} as const;

const create = vi.fn<ProposalExecutorPorts["createCompany"]>();
const ports = Object.freeze({
  createCompany: create,
}) as unknown as ProposalExecutorPorts;
const context: ProposalExecutorContext = {
  actor: { actorAuthUserId: ids.authUserId, actorMemberId: ids.memberId },
  clock: { now: () => new Date("2026-11-16T12:00:00.000Z") },
  correlationId,
  idempotencyKey: proposalId,
  ports,
  proposal: {
    conversationId: "00000000-0000-4000-8000-0000000000c5",
    toolCallId: "00000000-0000-4000-8000-0000000000c6",
    turnId: "00000000-0000-4000-8000-0000000000c7",
  },
};

const door = {
  companyId: "00000000-0000-4000-8000-0000000000d1",
  companySlug: "warp-synthetic",
  jobId: "00000000-0000-4000-8000-0000000000d2",
  outboxEventId: "00000000-0000-4000-8000-0000000000d3",
} as const;
const refused = (outcome: string) => ({ outcome }) as CreateCompanyResult;

const failed = (outcomeCode: string) => ({
  outcomeCode,
  result: null,
  status: "failed",
});

beforeEach(() => {
  create.mockReset();
});

describe("the companies_create executor", () => {
  it("declares the tool's name, version and no gate", () => {
    expect(companiesCreateExecutor).toMatchObject({
      gates: [],
      name: "companies_create",
      version: 1,
    });
  });

  it("refuses a payload that is not exactly what the tool writes", async () => {
    for (const bad of [
      { ...payload, extra: true },
      { ...payload, name: "" },
      { ...payload, name: undefined },
      { ...payload, primaryDomain: "x" },
      { ...payload, trainingUse: "unknown" },
      { name: payload.name, primaryDomain: null },
      {},
      null,
    ]) {
      expect(await companiesCreateExecutor.execute(context, bad)).toEqual(
        failed("payload_invalid"),
      );
    }
    expect(create).not.toHaveBeenCalled();
  });

  it("creates the Company through the door under the proposal id and wakes the worker", async () => {
    create.mockResolvedValue({
      ...door,
      outcome: "created",
      replayed: false,
    });

    expect(await companiesCreateExecutor.execute(context, payload)).toEqual({
      outboxEventId: door.outboxEventId,
      outcomeCode: "company_created",
      result: {
        companyId: door.companyId,
        companySlug: door.companySlug,
        replayed: false,
      },
      status: "executed",
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      actorAuthUserId: ids.authUserId,
      actorMemberId: ids.memberId,
      correlationId,
      idempotencyKey: proposalId,
      name: "Warp Synthetic",
      primaryDomain: "warp-synthetic.test",
      trainingUse: "denied",
    });
  });

  it("passes a Company with no domain to the door as none", async () => {
    create.mockResolvedValue({ ...door, outcome: "created", replayed: false });

    await companiesCreateExecutor.execute(context, {
      ...payload,
      primaryDomain: null,
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ primaryDomain: null }),
    );
  });

  it("reports a replay as executed with the same Company, so a second click or a takeover creates nothing", async () => {
    create.mockResolvedValue({ ...door, outcome: "replayed", replayed: true });

    expect(await companiesCreateExecutor.execute(context, payload)).toEqual({
      outboxEventId: door.outboxEventId,
      outcomeCode: "company_created",
      result: {
        companyId: door.companyId,
        companySlug: door.companySlug,
        replayed: true,
      },
      status: "executed",
    });
  });

  it.each([
    ["actor_forbidden", "actor_forbidden"],
    ["company_already_exists", "company_already_exists"],
    ["company_inactive", "company_inactive"],
    ["idempotency_conflict", "idempotency_conflict"],
    ["invalid_request", "payload_invalid"],
  ])("settles the door's %s as a failure named %s", async (outcome, code) => {
    create.mockResolvedValue(refused(outcome));

    expect(await companiesCreateExecutor.execute(context, payload)).toEqual(
      failed(code),
    );
  });

  it("lets a door that cannot answer throw, so the proposal stays held", async () => {
    create.mockRejectedValue(new Error("database down"));

    await expect(
      companiesCreateExecutor.execute(context, payload),
    ).rejects.toThrow("database down");
  });
});
