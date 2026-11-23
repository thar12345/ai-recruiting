import type {
  LinkedInInboundReducerStore,
  LinkedInInboundReduction,
} from "@provena/application";

/** Replays queued reductions in order, then reports idle. Dispositions and
 * their per-observation atomicity are proven by pgTAP. */
export class FakeLinkedInInboundReducer implements LinkedInInboundReducerStore {
  readonly correlationIds: string[] = [];
  readonly queue: Exclude<LinkedInInboundReduction, { outcome: "idle" }>[] = [];
  failNext = false;

  async reduceLinkedInInboundObservation(
    command: Readonly<{ correlationId: string }>,
  ): Promise<LinkedInInboundReduction> {
    this.correlationIds.push(command.correlationId);
    if (this.failNext) {
      this.failNext = false;
      throw new Error("linkedin_inbound_reduction_unavailable");
    }
    return this.queue.shift() ?? { outcome: "idle" };
  }
}
