// @vitest-environment node

import { describe, expect, it } from "vitest";

import { metricTilesSchema } from "@/features/v2/chat/parts/metric-tiles/schema";
import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";
import {
  costPerApproved,
  percentileDisc,
  summarise,
} from "@/features/v2/metrics/metrics-figures";

import {
  metricTilesProposals,
  metricTilesSample,
  metricTilesTooFewSample,
  metricTilesTurns,
} from "./metric-tiles";

describe("the metric tiles sample data", () => {
  it("parses both samples", () => {
    expect(metricTilesSchema.safeParse(metricTilesSample).success).toBe(true);
    expect(metricTilesSchema.safeParse(metricTilesTooFewSample).success).toBe(
      true,
    );
  });

  it("matches what the Metrics screen reads for Founding Engineer over 90 days", () => {
    const summary = summarise(["fe"], "90");
    const cost = costPerApproved(summary);

    expect(metricTilesSample).toEqual({
      roleId: "fe",
      windowDays: 90,
      approval: { approved: summary.approved, decided: summary.decided },
      reply: { replied: summary.replied, contacted: summary.contacted },
      cost: {
        spentCents: summary.spendCents,
        approvals: cost?.approvals,
      },
      decisionTime: {
        medianSeconds: percentileDisc(summary.dwellSeconds, 0.5),
        p90Seconds: percentileDisc(summary.dwellSeconds, 0.9),
      },
    });
  });

  it("matches what the Metrics screen reads for Product Engineer over 30 days", () => {
    const summary = summarise(["pe"], "30");

    expect(metricTilesTooFewSample).toEqual({
      roleId: "pe",
      windowDays: 30,
      approval: { approved: summary.approved, decided: summary.decided },
      reply: { replied: summary.replied, contacted: summary.contacted },
    });
  });

  it("routes each example and the looser phrasings to its own turn", () => {
    for (const turn of metricTilesTurns) {
      for (const example of turn.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(turn.id);
      }
    }
    expect(matchV2ChatTurn("How's the role doing?")?.id).toBe(
      "metric-tiles.role-health",
    );
    expect(matchV2ChatTurn("Show me the role health")?.id).toBe(
      "metric-tiles.role-health",
    );
    expect(matchV2ChatTurn("How's the Product Engineer role going?")?.id).toBe(
      "metric-tiles.too-few",
    );
  });

  it("sets the pickers to the role each answer describes", () => {
    expect(metricTilesTurns.map(({ focus }) => focus)).toEqual([
      { company: "string", role: "fe" },
      { company: "string", role: "pe" },
    ]);
  });

  it("ships no proposal", () => {
    expect(metricTilesProposals).toEqual([]);
  });
});
