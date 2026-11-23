import type {
  LinkedInInboundReducerStore,
  LinkedInInboundReduction,
} from "./linkedin-inbound.ts";

export type LinkedInInboundReductionCounts = Readonly<{
  reduced: number;
  attributed: number;
  quarantined: number;
  preBoundaryHistory: number;
  outboundEcho: number;
  controlInventoryIncomplete: number;
  intentsCreated: number;
  invalidRequests: number;
}>;

/** Reduces pending observations one transaction at a time until the queue is
 * idle, refused, the limit is reached or the deadline passes. A throwing store call
 * propagates: the caller's step owns the opaque failure. */
export async function reduceLinkedInInboundObservations(
  store: LinkedInInboundReducerStore,
  command: Readonly<{ correlationId: string; limit: number }>,
  dependencies: Readonly<{ now: () => Date; deadline: Date }>,
): Promise<LinkedInInboundReductionCounts> {
  const counts = {
    reduced: 0,
    attributed: 0,
    quarantined: 0,
    preBoundaryHistory: 0,
    outboundEcho: 0,
    controlInventoryIncomplete: 0,
    intentsCreated: 0,
    invalidRequests: 0,
  };
  for (let index = 0; index < command.limit; index++) {
    if (dependencies.now().getTime() >= dependencies.deadline.getTime()) break;
    const result: LinkedInInboundReduction =
      await store.reduceLinkedInInboundObservation({
        correlationId: command.correlationId,
      });
    if (result.outcome !== "reduced") {
      // A refused door is a contract fault, not a pending observation; stop
      // rather than spin on it.
      if (result.outcome === "invalid_request") counts.invalidRequests++;
      break;
    }
    counts.reduced++;
    if (result.disposition === "attributed") counts.attributed++;
    if (result.disposition === "quarantined") counts.quarantined++;
    if (result.disposition === "pre_boundary_history")
      counts.preBoundaryHistory++;
    if (result.disposition === "outbound_echo") counts.outboundEcho++;
    if (result.reasonCode === "control_inventory_incomplete")
      counts.controlInventoryIncomplete++;
    counts.intentsCreated += result.intentsCreated;
  }
  return counts;
}
