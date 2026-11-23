// @vitest-environment node
import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  processLinkedInDeliverySlots,
  type LinkedInDeliveryProcessorPorts,
} from "@provena/application";
import { recordingPort } from "../test/recording-port";
import { createDeliverLinkedInActions } from "./deliver-linkedin-actions";

vi.mock("@provena/application", () => ({
  linkedInDeliveryMaximumSlotsPerRun: 5,
  processLinkedInDeliverySlots: vi.fn(),
}));
const id = (number: number) =>
  `00000000-0000-4000-8000-${number.toString().padStart(12, "0")}`;
const now = () => new Date("2026-11-23T14:00:00Z");
const timer = { name: "inngest/scheduled.timer", data: { cron: "* * * * *" } };
const digest = "a".repeat(64);
function runtime() {
  return {
    store: recordingPort<LinkedInDeliveryProcessorPorts["store"]>(),
    idempotency: recordingPort<LinkedInDeliveryProcessorPorts["idempotency"]>(),
    provider: recordingPort<LinkedInDeliveryProcessorPorts["provider"]>(),
    workspaceId: "123",
    credentialSha256: digest,
  };
}
const inngest = () =>
  new Inngest({ id: "linkedin-delivery-test", isDev: true });

beforeEach(() => {
  vi.mocked(processLinkedInDeliverySlots)
    .mockReset()
    .mockResolvedValue({
      outcome: "processed",
      slots: [
        { dispatchId: id(1), outcome: "acknowledged" },
        { dispatchId: id(2), outcome: "unknown" },
      ],
    } as Awaited<ReturnType<typeof processLinkedInDeliverySlots>>);
});

describe("LinkedIn delivery worker", () => {
  it("pins zero retries, one claimant, throttle and a cron-only trigger", () => {
    const fn = createDeliverLinkedInActions(inngest(), runtime(), { now });
    expect(fn.opts).toMatchObject({
      id: "deliver-linkedin-actions-v1",
      retries: 0,
      concurrency: 1,
      throttle: { limit: 5, period: "1m" },
      triggers: [{ cron: "* * * * *" }],
    });
    expect(fn.opts.triggers).toHaveLength(1);
  });

  it("runs one bounded private call with at most five slots and returns ids and codes", async () => {
    const dependencies = runtime();
    const result = await new InngestTestEngine({
      function: createDeliverLinkedInActions(inngest(), dependencies, { now }),
    }).execute({ events: [timer] });
    expect(result.error).toBeUndefined();
    expect(processLinkedInDeliverySlots).toHaveBeenCalledExactlyOnceWith(
      {
        store: dependencies.store,
        idempotency: dependencies.idempotency,
        provider: dependencies.provider,
        workspaceId: "123",
        credentialSha256: digest,
      },
      {
        limit: 5,
        claimToken: expect.stringMatching(/^[0-9a-f-]{36}$/u),
        correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      },
      {
        now,
        deadline: new Date(now().getTime() + 180_000),
      },
    );
    expect(result.result).toEqual({
      outcome: "processed",
      slots: [
        { dispatchId: id(1), outcome: "acknowledged" },
        { dispatchId: id(2), outcome: "unknown" },
      ],
    });
    expect(JSON.stringify(result.result)).not.toContain(digest);
    expect(dependencies.provider.calledMethods()).toEqual([]);
  });

  it("returns disabled without claiming when the gate composition is off", async () => {
    for (const override of [
      { provider: null },
      { workspaceId: null },
      { credentialSha256: null },
    ]) {
      const dependencies = runtime();
      const result = await new InngestTestEngine({
        function: createDeliverLinkedInActions(
          inngest(),
          { ...dependencies, ...override },
          { now },
        ),
      }).execute({ events: [timer] });
      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({ outcome: "disabled", slots: [] });
      for (const port of [
        dependencies.store,
        dependencies.idempotency,
        dependencies.provider,
      ])
        expect(port.calledMethods()).toEqual([]);
    }
    expect(processLinkedInDeliverySlots).not.toHaveBeenCalled();
  });

  it("returns refusals as codes", async () => {
    vi.mocked(processLinkedInDeliverySlots).mockResolvedValue({
      outcome: "incomplete",
    } as Awaited<ReturnType<typeof processLinkedInDeliverySlots>>);
    const result = await new InngestTestEngine({
      function: createDeliverLinkedInActions(inngest(), runtime(), { now }),
    }).execute({ events: [timer] });
    expect(result.result).toEqual({ outcome: "incomplete", slots: [] });
  });

  it("replaces a thrown port error with a content-free code", async () => {
    vi.mocked(processLinkedInDeliverySlots).mockRejectedValue(
      new Error("https://www.linkedin.com/in/synthetic-candidate/ failed"),
    );
    const result = await new InngestTestEngine({
      function: createDeliverLinkedInActions(inngest(), runtime(), { now }),
    }).execute({ events: [timer] });
    expect(JSON.stringify(result.error)).toContain(
      "linkedin_delivery_processing_failed",
    );
    expect(JSON.stringify(result.error)).not.toContain("linkedin.com/in");
  });
});
