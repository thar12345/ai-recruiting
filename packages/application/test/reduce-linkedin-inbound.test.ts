import { describe, expect, it, vi } from "vitest";
import type {
  LinkedInInboundReducerStore,
  LinkedInInboundReduction,
} from "../src/linkedin-inbound.ts";
import { reduceLinkedInInboundObservations } from "../src/reduce-linkedin-inbound.ts";

const id = "00000000-0000-4000-8000-000000000001";
const now = () => new Date("2026-11-22T12:00:00Z");
const deadline = new Date("2026-11-22T12:00:30Z");
function store(results: readonly LinkedInInboundReduction[]) {
  const queue = [...results];
  const reducer: LinkedInInboundReducerStore = {
    reduceLinkedInInboundObservation: vi.fn(
      async () => queue.shift() ?? { outcome: "idle" as const },
    ),
  };
  return reducer;
}
const reduced = (
  disposition: Extract<
    LinkedInInboundReduction,
    { outcome: "reduced" }
  >["disposition"],
  reasonCode: Extract<
    LinkedInInboundReduction,
    { outcome: "reduced" }
  >["reasonCode"] = null,
): LinkedInInboundReduction => ({
  outcome: "reduced",
  observationId: id,
  disposition,
  reasonCode,
  messageId: disposition === "attributed" ? id : null,
  conversationId: disposition === "attributed" ? id : null,
  intentsCreated: disposition === "quarantined" ? 2 : 0,
});

describe("bounded LinkedIn inbound reduction", () => {
  it("reduces until idle and counts dispositions by closed code", async () => {
    const reducer = store([
      reduced("attributed"),
      reduced("quarantined", "direction_unproven"),
      reduced("quarantined", "control_inventory_incomplete"),
      reduced("pre_boundary_history"),
      reduced("outbound_echo"),
    ]);
    await expect(
      reduceLinkedInInboundObservations(
        reducer,
        { correlationId: id, limit: 25 },
        { now, deadline },
      ),
    ).resolves.toEqual({
      reduced: 5,
      attributed: 1,
      quarantined: 2,
      preBoundaryHistory: 1,
      outboundEcho: 1,
      controlInventoryIncomplete: 1,
      intentsCreated: 4,
      invalidRequests: 0,
    });
    expect(reducer.reduceLinkedInInboundObservation).toHaveBeenCalledTimes(6);
    expect(reducer.reduceLinkedInInboundObservation).toHaveBeenCalledWith({
      correlationId: id,
    });
  });
  it("stops at the call limit", async () => {
    const reducer = store(
      Array.from({ length: 5 }, () => reduced("outbound_echo")),
    );
    const counts = await reduceLinkedInInboundObservations(
      reducer,
      { correlationId: id, limit: 3 },
      { now, deadline },
    );
    expect(counts.reduced).toBe(3);
    expect(reducer.reduceLinkedInInboundObservation).toHaveBeenCalledTimes(3);
  });
  it("stops at the deadline before the next transaction", async () => {
    let clock = now().getTime();
    const reducer: LinkedInInboundReducerStore = {
      reduceLinkedInInboundObservation: vi.fn(async () => {
        clock += 20_000;
        return reduced("outbound_echo");
      }),
    };
    const counts = await reduceLinkedInInboundObservations(
      reducer,
      { correlationId: id, limit: 25 },
      { now: () => new Date(clock), deadline },
    );
    expect(counts.reduced).toBe(2);
  });
  it("stops on a refused door instead of spinning", async () => {
    const reducer = store([
      reduced("outbound_echo"),
      { outcome: "invalid_request" },
      reduced("outbound_echo"),
    ]);
    const counts = await reduceLinkedInInboundObservations(
      reducer,
      { correlationId: id, limit: 25 },
      { now, deadline },
    );
    expect(counts).toMatchObject({ reduced: 1, invalidRequests: 1 });
    expect(reducer.reduceLinkedInInboundObservation).toHaveBeenCalledTimes(2);
  });
  it("propagates a store failure to the caller's step", async () => {
    const reducer: LinkedInInboundReducerStore = {
      reduceLinkedInInboundObservation: vi
        .fn()
        .mockRejectedValue(new Error("unavailable")),
    };
    await expect(
      reduceLinkedInInboundObservations(
        reducer,
        { correlationId: id, limit: 25 },
        { now, deadline },
      ),
    ).rejects.toThrow("unavailable");
  });
});
