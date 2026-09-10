import type { OutreachActor } from "./outreach-sending.ts";
import {
  parseMailboxSendingBlock,
  type MailboxSendingHealth,
} from "./sending-mailbox-health.ts";

export type SettingsSendingHealth =
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{
      generatedAt: Date;
      kind: "available";
      mailboxes: readonly (MailboxSendingHealth &
        Readonly<{
          complaintRateThreshold: number;
          roleId: string;
        }>)[];
      operatorAttentionCount: number;
      today:
        | Readonly<{ kind: "unknown" }>
        | Readonly<{
            allowance: number;
            carriedOver: number;
            kind: "measured";
            mailboxCount: number;
            over: boolean;
            released: number;
            sent: number;
          }>;
    }>;

export interface SettingsSendingHealthPort {
  loadSettingsSendingHealth(actor: OutreachActor): Promise<unknown>;
}

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const natural = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const exact = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).sort().join("|") === [...keys].sort().join("|");

export function parseSettingsSendingHealth(
  value: unknown,
): SettingsSendingHealth {
  if (!record(value))
    throw new Error("Invalid Settings sending health result.");
  if (value.outcome === "unavailable" && exact(value, ["outcome"]))
    return Object.freeze({ kind: "unavailable" });
  if (
    value.outcome !== "loaded" ||
    !exact(value, [
      "generatedAt",
      "mailboxes",
      "operatorAttentionCount",
      "outcome",
      "today",
    ]) ||
    !Array.isArray(value.mailboxes) ||
    !natural(value.operatorAttentionCount) ||
    !record(value.today)
  )
    throw new Error("Invalid Settings sending health result.");

  const mailboxes = value.mailboxes.map((mailbox) => {
    if (
      !record(mailbox) ||
      typeof mailbox.roleId !== "string" ||
      !uuid.test(mailbox.roleId)
    )
      throw new Error("Invalid Settings sending health result.");
    if (
      typeof mailbox.complaintRateThreshold !== "number" ||
      !Number.isFinite(mailbox.complaintRateThreshold) ||
      mailbox.complaintRateThreshold < 0 ||
      mailbox.complaintRateThreshold > 1
    )
      throw new Error("Invalid Settings sending health result.");
    const { complaintRateThreshold, roleId, ...health } = mailbox;
    const parsed = parseMailboxSendingBlock({
      outcome: "loaded",
      roleId,
      generatedAt: value.generatedAt,
      mailboxes: [health],
    });
    if (parsed.kind !== "available" || parsed.mailboxes.length !== 1)
      throw new Error("Invalid Settings sending health result.");
    return Object.freeze({
      ...parsed.mailboxes[0]!,
      complaintRateThreshold,
      roleId: roleId.toLowerCase(),
    });
  });

  let today: Extract<SettingsSendingHealth, { kind: "available" }>["today"];
  if (value.today.kind === "unknown" && exact(value.today, ["kind"])) {
    today = Object.freeze({ kind: "unknown" });
  } else if (
    value.today.kind === "measured" &&
    exact(value.today, [
      "allowance",
      "carriedOver",
      "kind",
      "mailboxCount",
      "over",
      "released",
      "sent",
    ]) &&
    natural(value.today.allowance) &&
    natural(value.today.carriedOver) &&
    natural(value.today.mailboxCount) &&
    typeof value.today.over === "boolean" &&
    natural(value.today.released) &&
    natural(value.today.sent)
  ) {
    today = Object.freeze({
      allowance: value.today.allowance,
      carriedOver: value.today.carriedOver,
      kind: "measured",
      mailboxCount: value.today.mailboxCount,
      over: value.today.over,
      released: value.today.released,
      sent: value.today.sent,
    });
  } else throw new Error("Invalid Settings sending health result.");

  const generatedAt = new Date(String(value.generatedAt));
  if (Number.isNaN(generatedAt.getTime()))
    throw new Error("Invalid Settings sending health result.");
  return Object.freeze({
    generatedAt,
    kind: "available",
    mailboxes: Object.freeze(mailboxes),
    operatorAttentionCount: value.operatorAttentionCount,
    today,
  });
}

export async function loadSettingsSendingHealth(
  port: SettingsSendingHealthPort,
  actor: OutreachActor,
): Promise<SettingsSendingHealth> {
  return parseSettingsSendingHealth(
    await port.loadSettingsSendingHealth(actor),
  );
}
