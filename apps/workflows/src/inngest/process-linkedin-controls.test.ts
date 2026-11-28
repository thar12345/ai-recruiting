// @vitest-environment node
import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  processLinkedInControlExecutions,
  type LinkedInRemoteControlProcessorPorts,
} from "@provena/application";
import { createProcessLinkedInControls } from "./process-linkedin-controls";

vi.mock("@provena/application", () => ({
  linkedInControlMaximumExecutionsPerRun: 10,
  processLinkedInControlExecutions: vi.fn(),
}));
const id = (number: number) =>
  `00000000-0000-4000-8000-${number.toString().padStart(12, "0")}`;
const now = () => new Date("2026-11-22T12:00:00Z");
const timer = { name: "inngest/scheduled.timer", data: { cron: "* * * * *" } };
function ports() {
  const store: LinkedInRemoteControlProcessorPorts["store"] = {
    claimLinkedInControlExecutions: vi.fn(),
    markLinkedInControlDispatching: vi.fn(),
    recordLinkedInControlDraftInactive: vi.fn(),
    recordLinkedInControlResult: vi.fn(),
    loadLinkedInControlSpecification: vi.fn(),
  };
  const provider: LinkedInRemoteControlProcessorPorts["provider"] = {
    stopLead: vi.fn(),
    pauseCampaign: vi.fn(),
    readCampaign: vi.fn(),
    readCampaignLeadPage: vi.fn(),
  };
  return { store, provider, workspaceId: "123" };
}
function inngest() {
  return new Inngest({ id: "linkedin-controls-test", isDev: true });
}

beforeEach(() => {
  vi.mocked(processLinkedInControlExecutions)
    .mockReset()
    .mockResolvedValue({
      outcome: "processed",
      executions: [
        { executionId: id(1), outcome: "observed_paused" },
        { executionId: id(2), outcome: "unknown" },
      ],
    });
});

describe("LinkedIn negative-control worker", () => {
  it("pins zero retries, one claimant, throttle and a cron-only trigger", () => {
    const fn = createProcessLinkedInControls(inngest(), ports(), { now });
    expect(fn.opts).toMatchObject({
      id: "process-linkedin-controls-v1",
      retries: 0,
      concurrency: 1,
      throttle: { limit: 5, period: "1m" },
      triggers: [{ cron: "* * * * *" }],
    });
    expect(fn.opts.triggers).toHaveLength(1);
  });

  it("runs one bounded private application call and returns only ids and codes", async () => {
    const dependencies = ports();
    const result = await new InngestTestEngine({
      function: createProcessLinkedInControls(inngest(), dependencies, { now }),
    }).execute({ events: [timer] });
    expect(result.error).toBeUndefined();
    expect(processLinkedInControlExecutions).toHaveBeenCalledExactlyOnceWith(
      dependencies,
      {
        limit: 10,
        claimToken: expect.stringMatching(/^[0-9a-f-]{36}$/u),
        correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      },
      { now, deadline: new Date(now().getTime() + 180_000) },
    );
    expect(result.result).toEqual({
      outcome: "processed",
      executions: [
        { executionId: id(1), outcome: "observed_paused" },
        { executionId: id(2), outcome: "unknown" },
      ],
    });
    expect(dependencies.provider.stopLead).not.toHaveBeenCalled();
  });

  it("is disabled without the composed provider or trusted workspace", async () => {
    for (const override of [{ provider: null }, { workspaceId: null }]) {
      const dependencies = ports();
      const result = await new InngestTestEngine({
        function: createProcessLinkedInControls(
          inngest(),
          { ...dependencies, ...override },
          { now },
        ),
      }).execute({ events: [timer] });
      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({ outcome: "disabled", executions: [] });
      expect(
        dependencies.store.claimLinkedInControlExecutions,
      ).not.toHaveBeenCalled();
    }
    expect(processLinkedInControlExecutions).not.toHaveBeenCalled();
  });

  it("returns claim refusals as codes", async () => {
    vi.mocked(processLinkedInControlExecutions).mockResolvedValue({
      outcome: "incomplete",
    });
    const result = await new InngestTestEngine({
      function: createProcessLinkedInControls(inngest(), ports(), { now }),
    }).execute({ events: [timer] });
    expect(result.result).toEqual({ outcome: "incomplete", executions: [] });
  });

  it("replaces a thrown port error with a content-free code", async () => {
    vi.mocked(processLinkedInControlExecutions).mockRejectedValue(
      new Error("https://www.linkedin.com/in/synthetic-candidate/ failed"),
    );
    const result = await new InngestTestEngine({
      function: createProcessLinkedInControls(inngest(), ports(), { now }),
    }).execute({ events: [timer] });
    expect(JSON.stringify(result.error)).toContain(
      "linkedin_control_processing_failed",
    );
    expect(JSON.stringify(result.error)).not.toContain("linkedin.com/in");
  });
});
