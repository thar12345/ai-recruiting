// @vitest-environment node
import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  prepareLinkedInStage,
  type HeyReachCampaignPort,
  type LinkedInStagePreparationPort,
  type ProviderIdempotencyPort,
} from "@provena/application";
import { linkedInStagePrepareRequestedEventName } from "@provena/contracts";
import { createPrepareLinkedInStage } from "./prepare-linkedin-stage";

vi.mock("@provena/application", () => ({ prepareLinkedInStage: vi.fn() }));
const id = (number: number) =>
  `00000000-0000-4000-8000-${number.toString().padStart(12, "0")}`;
const now = () => new Date("2026-11-22T12:00:00Z");
const timer = { name: "inngest/scheduled.timer", data: { cron: "* * * * *" } };
const event = {
  name: linkedInStagePrepareRequestedEventName,
  data: {
    candidacyId: null,
    causationId: null,
    companyId: id(1),
    correlationId: id(2),
    outboxEventId: id(3),
    recordId: id(4),
    roleId: id(5),
    schemaVersion: 1,
    stageId: id(4),
  },
};
function ports() {
  const repository: LinkedInStagePreparationPort = {
    loadLinkedInStagePreparations:
      vi.fn<LinkedInStagePreparationPort["loadLinkedInStagePreparations"]>(),
    listPendingLinkedInStageRequests: vi
      .fn<LinkedInStagePreparationPort["listPendingLinkedInStageRequests"]>()
      .mockResolvedValue([id(5)]),
    requestLinkedInStagePreparation:
      vi.fn<LinkedInStagePreparationPort["requestLinkedInStagePreparation"]>(),
    requestLinkedInStageForEnrollment:
      vi.fn<
        LinkedInStagePreparationPort["requestLinkedInStageForEnrollment"]
      >(),
    claimLinkedInStagePreparation:
      vi.fn<LinkedInStagePreparationPort["claimLinkedInStagePreparation"]>(),
    authorizeLinkedInStageEffect:
      vi.fn<LinkedInStagePreparationPort["authorizeLinkedInStageEffect"]>(),
    recordLinkedInStageEffect:
      vi.fn<LinkedInStagePreparationPort["recordLinkedInStageEffect"]>(),
    settleLinkedInStagePreparation:
      vi.fn<LinkedInStagePreparationPort["settleLinkedInStagePreparation"]>(),
    recoverLinkedInStagePreparations: vi
      .fn<LinkedInStagePreparationPort["recoverLinkedInStagePreparations"]>()
      .mockResolvedValue([{ stageId: id(4), companyId: id(1), roleId: id(5) }]),
  };
  const idempotency: ProviderIdempotencyPort = {
    claim: vi.fn<ProviderIdempotencyPort["claim"]>(),
    complete: vi.fn<ProviderIdempotencyPort["complete"]>(),
    fail: vi.fn<ProviderIdempotencyPort["fail"]>(),
    release: vi.fn<ProviderIdempotencyPort["release"]>(),
    markAmbiguous: vi.fn<ProviderIdempotencyPort["markAmbiguous"]>(),
  };
  const provider: HeyReachCampaignPort = {
    createEmptyList: vi.fn<HeyReachCampaignPort["createEmptyList"]>(),
    createDraft: vi.fn<HeyReachCampaignPort["createDraft"]>(),
    findCreatedDraft: vi.fn<HeyReachCampaignPort["findCreatedDraft"]>(),
    inspectDraft: vi.fn<HeyReachCampaignPort["inspectDraft"]>(),
    writeSequence: vi.fn<HeyReachCampaignPort["writeSequence"]>(),
    writeSettings: vi.fn<HeyReachCampaignPort["writeSettings"]>(),
    writeSchedule: vi.fn<HeyReachCampaignPort["writeSchedule"]>(),
  };
  return { repository, idempotency, provider, workspaceId: "123" };
}
function inngest() {
  return new Inngest({ id: "linkedin-stage-test", isDev: true });
}

beforeEach(() => {
  vi.mocked(prepareLinkedInStage)
    .mockReset()
    .mockImplementation(async (_ports, command) => ({
      stageId: command.stageId,
      outcome: "prepared",
    }));
});

describe("inactive LinkedIn stage preparation worker", () => {
  it("pins zero retries, global concurrency, throttle and recovery cron", () => {
    const fn = createPrepareLinkedInStage(inngest(), ports(), { now });
    expect(fn.opts).toMatchObject({
      id: "prepare-linkedin-stage-v1",
      retries: 0,
      concurrency: 1,
      throttle: { limit: 5, period: "1m" },
      triggers: [
        { event: linkedInStagePrepareRequestedEventName },
        { cron: "* * * * *" },
      ],
    });
  });

  it("targets only the requested stage with one bounded private application call", async () => {
    const dependencies = ports();
    const result = await new InngestTestEngine({
      function: createPrepareLinkedInStage(inngest(), dependencies, { now }),
    }).execute({ events: [event] });
    expect(result.error).toBeUndefined();
    expect(
      dependencies.repository.recoverLinkedInStagePreparations,
    ).not.toHaveBeenCalled();
    expect(prepareLinkedInStage).toHaveBeenCalledExactlyOnceWith(
      dependencies,
      { stageId: id(4), correlationId: id(2) },
      { now, deadline: new Date(now().getTime() + 180_000) },
    );
    expect(result.result).toEqual({
      outcome: "processed",
      stages: [{ stageId: id(4), outcome: "prepared" }],
    });
    expect(dependencies.provider.createDraft).not.toHaveBeenCalled();
  });

  it("recovers at most two stages within a shared run deadline", async () => {
    const dependencies = ports();
    vi.mocked(
      dependencies.repository.recoverLinkedInStagePreparations,
    ).mockResolvedValue(
      [4, 6, 7].map((number) => ({
        stageId: id(number),
        companyId: id(1),
        roleId: id(5),
      })),
    );
    const result = await new InngestTestEngine({
      function: createPrepareLinkedInStage(inngest(), dependencies, { now }),
    }).execute({ events: [timer] });
    expect(result.error).toBeUndefined();
    expect(
      dependencies.repository.recoverLinkedInStagePreparations,
    ).toHaveBeenCalledExactlyOnceWith({ limit: 2 });
    expect(prepareLinkedInStage).toHaveBeenCalledTimes(2);
    expect(
      vi
        .mocked(prepareLinkedInStage)
        .mock.calls.map((call) => call[2]?.deadline),
    ).toEqual([
      new Date(now().getTime() + 180_000),
      new Date(now().getTime() + 180_000),
    ]);
  });

  it("leaves queued stages untouched when provider or trusted workspace is unavailable", async () => {
    for (const override of [{ provider: null }, { workspaceId: null }]) {
      const dependencies = ports();
      const result = await new InngestTestEngine({
        function: createPrepareLinkedInStage(
          inngest(),
          { ...dependencies, ...override },
          { now },
        ),
      }).execute({ events: [timer] });
      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({ outcome: "disabled", stages: [] });
      expect(
        dependencies.repository.recoverLinkedInStagePreparations,
      ).not.toHaveBeenCalled();
    }
    expect(prepareLinkedInStage).not.toHaveBeenCalled();
  });

  it("leaves busy or unknown work to durable recovery without an HTTP retry", async () => {
    vi.mocked(prepareLinkedInStage).mockResolvedValue({
      stageId: id(4),
      outcome: "retry",
    });
    const result = await new InngestTestEngine({
      function: createPrepareLinkedInStage(inngest(), ports(), { now }),
    }).execute({ events: [event] });
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      outcome: "processed",
      stages: [{ stageId: id(4), outcome: "retry" }],
    });
    expect(prepareLinkedInStage).toHaveBeenCalledTimes(1);
  });

  it("does not begin another stage after the shared deadline", async () => {
    const dependencies = ports();
    const clock = vi
      .fn<() => Date>()
      .mockReturnValueOnce(now())
      .mockReturnValue(new Date(now().getTime() + 180_000));
    const result = await new InngestTestEngine({
      function: createPrepareLinkedInStage(inngest(), dependencies, {
        now: clock,
      }),
    }).execute({ events: [timer] });
    expect(result.error).toBeUndefined();
    expect(prepareLinkedInStage).not.toHaveBeenCalled();
  });

  it("keeps private application errors out of persisted failure output", async () => {
    vi.mocked(prepareLinkedInStage).mockRejectedValue(
      new Error("reviewed secret-copy synthetic@example.test"),
    );
    const result = await new InngestTestEngine({
      function: createPrepareLinkedInStage(inngest(), ports(), { now }),
    }).execute({ events: [event] });
    expect(result.error).toMatchObject({
      message: "linkedin_stage_preparation_failed",
    });
    expect(JSON.stringify(result.error)).not.toContain(
      "synthetic@example.test",
    );
  });
});
