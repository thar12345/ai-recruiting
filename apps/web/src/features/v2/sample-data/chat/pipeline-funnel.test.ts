// @vitest-environment node

import { describe, expect, it } from "vitest";

import { describeRate } from "@/features/v2/metrics/metrics-figures";
import { sampleMetricsSummaries } from "@/features/v2/sample-data/metrics";
import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";

import {
  pipelineFunnelEarlyRoleSample,
  pipelineFunnelProposals,
  pipelineFunnelSample,
  pipelineFunnelTurns,
} from "./pipeline-funnel";

function counts(data: typeof pipelineFunnelSample) {
  return Object.fromEntries(
    data.stages.map(({ stage, count }) => [stage, count]),
  );
}

describe("the pipeline funnel sample data", () => {
  it("shows the counts the Metrics screen shows for 90 days", () => {
    const summary = sampleMetricsSummaries.fe["90"];

    expect(pipelineFunnelSample.windowDays).toBe(90);
    expect(counts(pipelineFunnelSample)).toEqual({
      approved: summary.approved,
      contacted: summary.contacted,
      replied: summary.replied,
      interested: summary.interested,
      withClient: summary.sentToClient,
      interviewing: summary.interviewing,
    });
  });

  it("gives the early role a funnel in which no rate can be shown", () => {
    const data = pipelineFunnelEarlyRoleSample;

    expect(data.roleId).toBe("pe");
    expect(counts(data)).toMatchObject({
      approved: sampleMetricsSummaries.pe["90"].approved,
    });
    data.stages.slice(1).forEach(({ count }, index) => {
      expect(describeRate(count, data.stages[index]?.count ?? 0).kind).toBe(
        "tooFew",
      );
    });
  });

  it("routes every example to its own turn from any focus", () => {
    for (const turn of pipelineFunnelTurns) {
      for (const example of turn.examples) {
        for (const focus of [
          { companyId: "string", roleId: "fe" },
          { companyId: "northwind", roleId: "ae" },
        ] as const) {
          expect(matchV2ChatTurn(example, focus)?.id, example).toBe(turn.id);
        }
      }
    }
  });

  it("opens the Metrics screen on the role it shows", () => {
    expect(pipelineFunnelTurns.map(({ reply }) => reply.openIn)).toEqual([
      [{ screen: "metrics", company: "string", role: "fe" }],
      [{ screen: "metrics", company: "string", role: "pe" }],
    ]);
    expect(pipelineFunnelProposals).toEqual([]);
  });
});
