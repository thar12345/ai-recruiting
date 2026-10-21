import type { SendingFactHandler } from "./observation-router.ts";

export interface SendingStopEchoStore {
  readonly recordStopEcho: (
    request: Readonly<{
      observationId: string;
      correlationId: string;
    }>,
  ) => Promise<
    | "matched_open_control"
    | "stale_control"
    | "unrequested"
    | "not_found"
    | "observation_mismatch"
  >;
}

/** A provider stop echo records history; it cannot confirm a control or change an enrollment. */
export function createStopEchoHandler(
  store: SendingStopEchoStore,
): SendingFactHandler {
  return Object.freeze<SendingFactHandler>({
    factKind: "stop_echo",
    unresolvedFactKind: null,
    async applyMatched(context) {
      const outcome = await store.recordStopEcho({
        observationId: context.observationId,
        correlationId: context.correlationId,
      });
      if (outcome === "not_found" || outcome === "observation_mismatch") {
        return {
          outcome: "rejected",
          errorCode: "stop_echo_observation_mismatch",
          permanent: true,
        };
      }
      return { outcome: "applied" };
    },
  });
}
