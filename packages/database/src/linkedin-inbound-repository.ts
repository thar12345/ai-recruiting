import type {
  LinkedInInboundDisposition,
  LinkedInInboundQuarantineReason,
  LinkedInInboundReducerStore,
  LinkedInInboundReduction,
} from "@provena/application";

type Execute = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const dispositions: readonly LinkedInInboundDisposition[] = [
  "attributed",
  "pre_boundary_history",
  "quarantined",
  "outbound_echo",
];
const reasons: readonly LinkedInInboundQuarantineReason[] = [
  "direction_unproven",
  "thread_contested",
  "poll_conflict",
  "evidence_redacted",
  "control_inventory_incomplete",
  "scope_mismatch",
];
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function exact(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("Invalid inbound object.");
  if (Object.keys(value).sort().join("\n") !== [...keys].sort().join("\n"))
    throw new Error("Invalid inbound fields.");
  return value;
}
function uuid(value: unknown): string {
  if (typeof value !== "string" || !uuidPattern.test(value))
    throw new Error("Invalid inbound identifier.");
  return value;
}
function nullableUuid(value: unknown): string | null {
  return value === null ? null : uuid(value);
}
function disposition(value: unknown): LinkedInInboundDisposition {
  const match = dispositions.find((candidate) => candidate === value);
  if (match === undefined) throw new Error("Invalid inbound disposition.");
  return match;
}
function reason(value: unknown): LinkedInInboundQuarantineReason | null {
  if (value === null) return null;
  const match = reasons.find((candidate) => candidate === value);
  if (match === undefined) throw new Error("Invalid inbound reason.");
  return match;
}
function reduction(value: unknown): LinkedInInboundReduction {
  if (!Array.isArray(value) || value.length !== 1)
    throw new Error("Invalid inbound response.");
  const row = exact(value[0], ["result"]).result;
  if (
    isRecord(row) &&
    (row.outcome === "idle" || row.outcome === "invalid_request")
  ) {
    exact(row, ["outcome"]);
    return { outcome: row.outcome };
  }
  const reduced = exact(row, [
    "outcome",
    "observationId",
    "disposition",
    "reasonCode",
    "messageId",
    "conversationId",
    "intentsCreated",
  ]);
  if (reduced.outcome !== "reduced")
    throw new Error("Invalid inbound outcome.");
  const parsedDisposition = disposition(reduced.disposition);
  const reasonCode = reason(reduced.reasonCode);
  // Only quarantine carries a reason; every other disposition is reasonless.
  if ((parsedDisposition === "quarantined") !== (reasonCode !== null))
    throw new Error("Invalid inbound reason pairing.");
  const attributed = parsedDisposition === "attributed";
  const messageId = nullableUuid(reduced.messageId);
  const conversationId = nullableUuid(reduced.conversationId);
  // Only an attributed capture creates a message in a conversation.
  if (
    attributed !== (messageId !== null) ||
    attributed !== (conversationId !== null)
  )
    throw new Error("Invalid inbound capture pairing.");
  const intentsCreated = reduced.intentsCreated;
  if (
    typeof intentsCreated !== "number" ||
    !Number.isSafeInteger(intentsCreated) ||
    intentsCreated < 0 ||
    intentsCreated > 10_000
  )
    throw new Error("Invalid inbound intent count.");
  return {
    outcome: "reduced",
    observationId: uuid(reduced.observationId),
    disposition: parsedDisposition,
    reasonCode,
    messageId,
    conversationId,
    intentsCreated,
  };
}

export function createLinkedInInboundRepository(
  execute: Execute,
  createError: () => Error,
): LinkedInInboundReducerStore {
  return {
    async reduceLinkedInInboundObservation(command) {
      try {
        exact(command, ["correlationId"]);
        const correlationId = uuid(command.correlationId);
        return reduction(
          await execute`select private.reduce_linkedin_inbound_observation(${correlationId}::uuid) as result`,
        );
      } catch {
        throw createError();
      }
    },
  };
}
