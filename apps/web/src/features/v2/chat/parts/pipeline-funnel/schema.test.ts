// @vitest-environment node

import { describe, expect, it } from "vitest";

import { pipelineFunnelSample } from "@/features/v2/sample-data/chat/pipeline-funnel";

import { resolveV2ChatPart } from "../validate";

function resolve(data: unknown) {
  return resolveV2ChatPart({ kind: "pipeline-funnel", data }).status;
}

describe("the pipeline funnel payload", () => {
  it("accepts the sample", () => {
    expect(resolve(pipelineFunnelSample)).toBe("ok");
  });

  it.each([
    [
      "stages out of order",
      {
        stages: [
          { stage: "contacted", count: 3 },
          { stage: "approved", count: 4 },
        ],
      },
    ],
    [
      "a repeated stage",
      {
        stages: [
          { stage: "approved", count: 4 },
          { stage: "approved", count: 4 },
        ],
      },
    ],
    ["an unknown stage", { stages: [{ stage: "hired", count: 1 }] }],
    ["a window the Metrics screen has no figures for", { windowDays: 60 }],
    ["no stages", { stages: [] }],
    ["a negative count", { stages: [{ stage: "approved", count: -1 }] }],
  ])("shows the unsupported card for %s", (_name, change) => {
    expect(resolve({ ...pipelineFunnelSample, ...change })).toBe("unsupported");
  });
});
