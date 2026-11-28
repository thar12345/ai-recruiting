import {
  describeRate,
  minimumSample,
  type Rate,
} from "@/features/v2/metrics/metrics-figures";

import type { MetricTilesData } from "./schema";

export type MetricTile =
  | Readonly<{ id: "approval" | "reply"; rate: Rate }>
  | Readonly<{ id: "cost"; cents: number; spentCents: number }>
  | Readonly<{ id: "decisionTime"; medianSeconds: number; p90Seconds: number }>;

/**
 * The tiles a payload shows, in order. A rate shows from the Metrics screen's
 * minimum and falls back to its counts below it. The cost and time tiles have
 * no counts to fall back to, so they are left out until their base is large
 * enough, as the Metrics screen holds them back.
 */
export function metricTiles(data: MetricTilesData): readonly MetricTile[] {
  const tiles: MetricTile[] = [
    {
      id: "approval",
      rate: describeRate(data.approval.approved, data.approval.decided),
    },
    {
      id: "reply",
      rate: describeRate(data.reply.replied, data.reply.contacted),
    },
  ];

  if (data.cost !== undefined && data.cost.approvals >= minimumSample) {
    tiles.push({
      id: "cost",
      cents: data.cost.spentCents / data.cost.approvals,
      spentCents: data.cost.spentCents,
    });
  }

  if (
    data.decisionTime !== undefined &&
    data.approval.decided >= minimumSample
  ) {
    tiles.push({ id: "decisionTime", ...data.decisionTime });
  }

  return tiles;
}
