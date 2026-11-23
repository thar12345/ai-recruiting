// @vitest-environment node
import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  observeLinkedInDelivery,
  type LinkedInDeliveryObservationPorts,
} from "@provena/application";
import { recordingPort } from "../test/recording-port";
import { createObserveLinkedInDelivery } from "./observe-linkedin-delivery";

vi.mock("@provena/application", () => ({
  linkedInDeliveryObservationLimit: 25,
  observeLinkedInDelivery: vi.fn(),
}));
const id = (number: number) =>
  `00000000-0000-4000-8000-${number.toString().padStart(12, "0")}`;
const now = () => new Date("2026-11-23T14:00:00Z");
const timer = {
  name: "inngest/scheduled.timer",
  data: { cron: "*/10 * * * *" },
};
function runtime() {
  return {
    store: recordingPort<LinkedInDeliveryObservationPorts["store"]>(),
    provider: recordingPort<LinkedInDeliveryObservationPorts["provider"]>(),
    workspaceId: "123",
  };
}
const inngest = () =>
  new Inngest({ id: "linkedin-delivery-observation-test", isDev: true });

beforeEach(() => {
  vi.mocked(observeLinkedInDelivery)
    .mockReset()
    .mockResolvedValue({
      outcome: "processed",
      observations: [{ observationId: id(1), outcome: "settled" }],
    } as Awaited<ReturnType<typeof observeLinkedInDelivery>>);
});

describe("LinkedIn delivery observation worker", () => {
  it("pins zero retries, one claimant and a ten-minute cron", () => {
    const fn = createObserveLinkedInDelivery(inngest(), runtime(), { now });
    expect(fn.opts).toMatchObject({
      id: "observe-linkedin-delivery-v1",
      retries: 0,
      concurrency: 1,
      triggers: [{ cron: "*/10 * * * *" }],
    });
    expect(fn.opts.triggers).toHaveLength(1);
  });

  it("runs one bounded private call and returns only ids and codes", async () => {
    const dependencies = runtime();
    const result = await new InngestTestEngine({
      function: createObserveLinkedInDelivery(inngest(), dependencies, { now }),
    }).execute({ events: [timer] });
    expect(result.error).toBeUndefined();
    expect(observeLinkedInDelivery).toHaveBeenCalledExactlyOnceWith(
      dependencies,
      {
        limit: 25,
        claimToken: expect.stringMatching(/^[0-9a-f-]{36}$/u),
        correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      },
      { now, deadline: new Date(now().getTime() + 180_000) },
    );
    expect(result.result).toEqual({
      outcome: "processed",
      observations: [{ observationId: id(1), outcome: "settled" }],
    });
  });

  it("returns disabled without claiming when the gate composition is off", async () => {
    for (const override of [{ provider: null }, { workspaceId: null }]) {
      const dependencies = runtime();
      const result = await new InngestTestEngine({
        function: createObserveLinkedInDelivery(
          inngest(),
          { ...dependencies, ...override },
          { now },
        ),
      }).execute({ events: [timer] });
      expect(result.result).toEqual({ outcome: "disabled", observations: [] });
      expect(dependencies.store.calledMethods()).toEqual([]);
    }
    expect(observeLinkedInDelivery).not.toHaveBeenCalled();
  });

  it("replaces a thrown port error with a content-free code", async () => {
    vi.mocked(observeLinkedInDelivery).mockRejectedValue(
      new Error("https://www.linkedin.com/in/synthetic-candidate/ failed"),
    );
    const result = await new InngestTestEngine({
      function: createObserveLinkedInDelivery(inngest(), runtime(), { now }),
    }).execute({ events: [timer] });
    expect(JSON.stringify(result.error)).toContain(
      "linkedin_delivery_observation_failed",
    );
    expect(JSON.stringify(result.error)).not.toContain("linkedin.com/in");
  });
});
