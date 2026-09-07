import type { ContactEnrichmentPort } from "./contact-enrichment-port.ts";
import {
  parseAcknowledgeEnrichmentDeliveryResult,
  parseEnrichmentDeliveryCommand,
  type EnrichmentDeliveryCommand,
  type EnrichmentRecoveryPort,
} from "./enrichment-recovery.ts";
import {
  executeEnrichmentWork,
  type ExecuteEnrichmentWorkResult,
} from "./enrichment-work-executor.ts";
import {
  parseFailUnadmittedEnrichmentWorkResult,
  type EnrichmentWorkPort,
  type FailUnadmittedEnrichmentWorkResult,
} from "./enrichment-work-port.ts";

export type EnrichmentMemberStore = Pick<
  EnrichmentWorkPort,
  | "claimEnrichmentAttempt"
  | "completeEnrichmentAttempt"
  | "failEnrichmentAttempt"
  | "failUnadmittedEnrichmentWork"
> &
  Pick<EnrichmentRecoveryPort, "acknowledgeEnrichmentDelivery">;

/** A fence/profile/paid response is never returned to the workflow history. */
export type EnrichmentMemberOperationResult =
  | Exclude<ExecuteEnrichmentWorkResult, { outcome: "reconciliation_required" }>
  | Readonly<{ outcome: "reconciliation_required" }>;

type ChildDelivery = EnrichmentDeliveryCommand &
  Readonly<{
    target: Extract<EnrichmentDeliveryCommand["target"], { kind: "child" }>;
  }>;
function childDelivery(input: unknown): ChildDelivery | null {
  const command = parseEnrichmentDeliveryCommand(input);
  return command?.target.kind === "child"
    ? { ...command, target: command.target }
    : null;
}
async function acknowledge(
  store: Pick<EnrichmentMemberStore, "acknowledgeEnrichmentDelivery">,
  command: ChildDelivery,
): Promise<"acknowledged" | "stale" | "unavailable"> {
  const result = parseAcknowledgeEnrichmentDeliveryResult(
    await store.acknowledgeEnrichmentDelivery(command),
  );
  if (result === null) return "unavailable";
  return result.outcome === "stale" ? "stale" : "acknowledged";
}

/**
 * One sensitive operation: exact transport association, then durable admission,
 * at most one provider dispatch and atomic settlement. A received child proves
 * delivery even if its parent's acknowledgement was lost. Acknowledgement is
 * not call permission; the admission command rechecks every mutable gate.
 *
 * Unavailable results are content-free. The workflow must throw its fixed error
 * inside step.run so neither driver errors nor cached unavailable results leak
 * into later attempts. Possible paid calls remain owned by M4 recovery.
 */
export async function runEnrichmentMember(
  ports: Readonly<{
    store: EnrichmentMemberStore;
    provider: ContactEnrichmentPort;
  }>,
  input: unknown,
  clock: Readonly<{ now: () => Date }>,
): Promise<EnrichmentMemberOperationResult> {
  const command = childDelivery(input);
  if (command === null) return { outcome: "unavailable" };
  try {
    const delivery = await acknowledge(ports.store, command);
    if (delivery !== "acknowledged") return { outcome: delivery };
    const result = await executeEnrichmentWork(
      { work: ports.store, provider: ports.provider },
      {
        workItemId: command.target.workItemId,
        expectedGeneration: command.target.generation,
        expectedDeliveryOrdinal: command.expectedDeliveryOrdinal,
        expectedClaimToken: null,
        correlationId: command.correlationId,
      },
      clock,
    );
    return result.outcome === "reconciliation_required"
      ? { outcome: "reconciliation_required" }
      : result;
  } catch {
    // Includes uncertain settlement: never guess rollback or settle again here.
    return { outcome: "unavailable" };
  }
}

/**
 * Exhausted transport only. The exact ordinal/intent acknowledgement is checked
 * again before the no-call command; processing/paid owners and newer deliveries
 * cannot be failed by an old callback. Never manufacture an attempt or effect.
 */
export async function failEnrichmentMemberDelivery(
  store: Pick<
    EnrichmentMemberStore,
    "acknowledgeEnrichmentDelivery" | "failUnadmittedEnrichmentWork"
  >,
  input: unknown,
): Promise<FailUnadmittedEnrichmentWorkResult> {
  const command = childDelivery(input);
  if (command === null) return { outcome: "unavailable" };
  try {
    const delivery = await acknowledge(store, command);
    if (delivery !== "acknowledged") return { outcome: delivery };
    return (
      parseFailUnadmittedEnrichmentWorkResult(
        await store.failUnadmittedEnrichmentWork({
          workItemId: command.target.workItemId,
          expectedGeneration: command.target.generation,
          expectedClaimToken: null,
          requestOutboxId: command.target.requestOutboxId,
          expectedDeliveryOrdinal: command.expectedDeliveryOrdinal,
          errorCode: "dispatch_failed",
          correlationId: command.correlationId,
        }),
      ) ?? { outcome: "unavailable" }
    );
  } catch {
    return { outcome: "unavailable" };
  }
}
