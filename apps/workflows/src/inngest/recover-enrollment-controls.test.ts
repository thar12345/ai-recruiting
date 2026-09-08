// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type {
  EnrollmentControlStore,
  SendingCampaignPort,
} from "@provena/application";
import { createRecoverEnrollmentControls } from "./recover-enrollment-controls";

const id = (suffix: string) =>
  `47000000-0000-4000-8000-${suffix.padStart(12, "0")}`;

function database(): EnrollmentControlStore {
  return {
    claimEnrollmentControl: vi.fn().mockResolvedValue({ outcome: "not_found" }),
    listEnrollmentControlOperatorAttention: vi.fn().mockResolvedValue([]),
    listEnrollmentControlRecovery: vi.fn().mockResolvedValue([]),
    markEnrollmentControlDispatched: vi.fn(),
    recordEnrollmentControlFailure: vi.fn(),
    releaseEnrollmentControlClaim: vi.fn(),
    settleEnrollmentControl: vi.fn(),
  };
}

describe("recover-enrollment-controls-v1", () => {
  it("registers the checked one-minute recovery trigger", () => {
    const fn = createRecoverEnrollmentControls(
      new Inngest({ id: "recover-enrollment-controls-test", isDev: true }),
      database(),
      null,
    );
    expect(fn.opts).toMatchObject({
      concurrency: 1,
      id: "recover-enrollment-controls-v1",
      retries: 2,
      triggers: [{ cron: "* * * * *" }],
    });
  });

  it("processes recoverable work and preserves operator-required Stops", async () => {
    const target = database();
    vi.mocked(target.listEnrollmentControlRecovery).mockResolvedValue([
      { recoveryKind: "process", transitionId: id("1") },
    ]);
    vi.mocked(target.listEnrollmentControlOperatorAttention).mockResolvedValue(
      Array.from({ length: 25 }, (_, index) => ({
        transitionId: id(String(index + 100)),
      })),
    );
    const fn = createRecoverEnrollmentControls(
      new Inngest({ id: "recover-enrollment-controls-test", isDev: true }),
      target,
      {} as SendingCampaignPort,
      { now: () => new Date("2026-09-08T14:00:00Z"), uuid: () => id("3") },
    );
    const result = await new InngestTestEngine({ function: fn }).execute();
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      candidateCount: 1,
      operatorRequired: 25,
      processed: 0,
    });
    expect(target.claimEnrollmentControl).toHaveBeenCalledTimes(1);
    expect(target.listEnrollmentControlRecovery).toHaveBeenCalledWith(25);
    expect(target.listEnrollmentControlOperatorAttention).toHaveBeenCalledWith(
      25,
    );
  });
});
