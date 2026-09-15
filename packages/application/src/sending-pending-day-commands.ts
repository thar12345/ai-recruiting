import {
  outboxEventEnvelopeSchema,
  type OutboxEventEnvelope,
} from "@provena/contracts";

export type PendingSendingDayCommand = Readonly<{
  transitionKind: "launch" | "join" | "pause" | "resume" | "resume_sends";
  envelope: OutboxEventEnvelope;
}>;

export interface PendingSendingDayCommandsStore {
  listPendingSendingDayCommands(
    limit: number,
  ): Promise<readonly PendingSendingDayCommand[]>;
}

/** Validate persisted intent without creating a replacement event or authority. */
export function parsePendingSendingDayCommand(
  value: unknown,
): PendingSendingDayCommand | null {
  if (
    value === null ||
    typeof value !== "object" ||
    !("transitionKind" in value) ||
    !("envelope" in value)
  )
    return null;
  const kind = value.transitionKind;
  if (
    kind !== "launch" &&
    kind !== "join" &&
    kind !== "pause" &&
    kind !== "resume" &&
    kind !== "resume_sends"
  )
    return null;
  const parsed = outboxEventEnvelopeSchema.safeParse(value.envelope);
  if (
    !parsed.success ||
    parsed.data.outboxEventId === null ||
    parsed.data.correlationId === null ||
    parsed.data.roleId === null ||
    parsed.data.companyId === null
  )
    return null;
  return Object.freeze({ transitionKind: kind, envelope: parsed.data });
}
