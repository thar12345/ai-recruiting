import type { OutreachActor } from "./outreach-sending.ts";

export type MailboxRateWindow =
  | Readonly<{ kind: "unknown" }>
  | Readonly<{
      bounceRate: number;
      bounced: number;
      kind: "measured";
      sent: number;
    }>;

export type MailboxToday =
  | Readonly<{ kind: "unknown" }>
  | Readonly<{
      allowance: number;
      carriedOver: number;
      kind: "measured";
      over: boolean;
      policyDay: string;
      rampDay: number;
      released: number;
      sent: number;
    }>;

export type MailboxSendingHealth = Readonly<{
  allTime: MailboxRateWindow;
  bounceRateThreshold: number;
  complaints: Readonly<{
    kind: "unavailable";
    reason: "capability_unavailable";
  }>;
  email: string;
  halt:
    | Readonly<{ kind: "none" }>
    | Readonly<{
        haltedAt: Date;
        kind: "halted";
        rate: number;
        reason: "bounce_rate" | "complaint_rate";
        windowSent: number;
      }>;
  minimumWindowSends: number;
  sendingInboxId: string;
  sevenDay: MailboxRateWindow;
  today: MailboxToday;
  waitingCandidateCount: number;
}>;

export type MailboxSendingBlock =
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{
      generatedAt: Date;
      kind: "available";
      mailboxes: readonly MailboxSendingHealth[];
      roleId: string;
    }>;

export interface MailboxSendingHealthPort {
  loadMailboxSendingBlock(
    actor: OutreachActor,
    roleId: string,
  ): Promise<unknown>;
}

export type MailboxHealthEvaluationOutcome = Readonly<{
  outcome:
    | "already_halted"
    | "evidence_unavailable"
    | "halted"
    | "healthy"
    | "not_found"
    | "provider_campaign_unavailable";
  sendingInboxId: string;
}>;

export interface MailboxHealthEvaluationPort {
  listMailboxHealthEvaluationCandidates(
    limit: number,
  ): Promise<readonly string[]>;
  evaluateMailboxHealth(
    sendingInboxId: string,
    now: Date,
  ): Promise<MailboxHealthEvaluationOutcome>;
}

export async function evaluateMailboxHealthBatch(
  port: MailboxHealthEvaluationPort,
  now: Date,
  limit = 100,
): Promise<readonly MailboxHealthEvaluationOutcome[]> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) return [];
  const ids = await port.listMailboxHealthEvaluationCandidates(limit);
  const outcomes: MailboxHealthEvaluationOutcome[] = [];
  for (const sendingInboxId of ids) {
    if (!uuid.test(sendingInboxId)) continue;
    outcomes.push(await port.evaluateMailboxHealth(sendingInboxId, now));
  }
  return Object.freeze(outcomes);
}

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const day = /^\d{4}-\d{2}-\d{2}$/u;
const integer = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const exact = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).sort().join("|") === [...keys].sort().join("|");
function finiteRate(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1
  );
}
function parseDate(value: unknown): Date {
  const parsed = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(parsed.getTime()))
    throw new Error("Invalid mailbox health result.");
  return parsed;
}
function parseWindow(value: unknown): MailboxRateWindow {
  if (!record(value)) throw new Error("Invalid mailbox health result.");
  if (value.kind === "unknown" && exact(value, ["kind"]))
    return Object.freeze({ kind: "unknown" });
  if (
    !exact(value, ["bounceRate", "bounced", "kind", "sent"]) ||
    value.kind !== "measured" ||
    !finiteRate(value.bounceRate) ||
    !integer(value.bounced) ||
    !integer(value.sent) ||
    value.bounced > value.sent
  )
    throw new Error("Invalid mailbox health result.");
  return Object.freeze({
    bounceRate: value.bounceRate,
    bounced: value.bounced,
    kind: "measured",
    sent: value.sent,
  });
}
function parseToday(value: unknown): MailboxToday {
  if (!record(value)) throw new Error("Invalid mailbox health result.");
  if (value.kind === "unknown" && exact(value, ["kind"]))
    return Object.freeze({ kind: "unknown" });
  if (
    !exact(value, [
      "allowance",
      "carriedOver",
      "kind",
      "over",
      "policyDay",
      "rampDay",
      "released",
      "sent",
    ]) ||
    value.kind !== "measured" ||
    !integer(value.allowance) ||
    !integer(value.carriedOver) ||
    typeof value.over !== "boolean" ||
    typeof value.policyDay !== "string" ||
    !day.test(value.policyDay) ||
    !integer(value.rampDay) ||
    value.rampDay < 1 ||
    !integer(value.released) ||
    !integer(value.sent)
  )
    throw new Error("Invalid mailbox health result.");
  return Object.freeze({
    allowance: value.allowance,
    carriedOver: value.carriedOver,
    kind: "measured",
    over: value.over,
    policyDay: value.policyDay,
    rampDay: value.rampDay,
    released: value.released,
    sent: value.sent,
  });
}

export function parseMailboxSendingBlock(value: unknown): MailboxSendingBlock {
  if (!record(value)) throw new Error("Invalid mailbox health result.");
  if (value.outcome === "unavailable" && exact(value, ["outcome"])) {
    return Object.freeze({ kind: "unavailable" });
  }
  if (
    value.outcome !== "loaded" ||
    !exact(value, ["generatedAt", "mailboxes", "outcome", "roleId"]) ||
    typeof value.roleId !== "string" ||
    !uuid.test(value.roleId) ||
    !Array.isArray(value.mailboxes)
  )
    throw new Error("Invalid mailbox health result.");
  const mailboxes = value.mailboxes.map((item): MailboxSendingHealth => {
    if (
      !record(item) ||
      !exact(item, [
        "allTime",
        "bounceRateThreshold",
        "complaints",
        "email",
        "halt",
        "minimumWindowSends",
        "sendingInboxId",
        "sevenDay",
        "today",
        "waitingCandidateCount",
      ]) ||
      typeof item.email !== "string" ||
      item.email.length === 0 ||
      typeof item.sendingInboxId !== "string" ||
      !uuid.test(item.sendingInboxId) ||
      !finiteRate(item.bounceRateThreshold) ||
      !integer(item.minimumWindowSends) ||
      !integer(item.waitingCandidateCount) ||
      !record(item.complaints) ||
      !exact(item.complaints, ["kind", "reason"]) ||
      item.complaints.kind !== "unavailable" ||
      item.complaints.reason !== "capability_unavailable" ||
      !record(item.halt)
    ) {
      throw new Error("Invalid mailbox health result.");
    }
    let halt: MailboxSendingHealth["halt"];
    if (item.halt.kind === "none" && exact(item.halt, ["kind"]))
      halt = Object.freeze({ kind: "none" });
    else if (
      item.halt.kind === "halted" &&
      exact(item.halt, ["haltedAt", "kind", "rate", "reason", "windowSent"]) &&
      (item.halt.reason === "bounce_rate" ||
        item.halt.reason === "complaint_rate") &&
      finiteRate(item.halt.rate) &&
      integer(item.halt.windowSent)
    ) {
      halt = Object.freeze({
        haltedAt: parseDate(item.halt.haltedAt),
        kind: "halted",
        rate: item.halt.rate,
        reason: item.halt.reason,
        windowSent: item.halt.windowSent,
      });
    } else throw new Error("Invalid mailbox health result.");
    return Object.freeze({
      allTime: parseWindow(item.allTime),
      bounceRateThreshold: item.bounceRateThreshold,
      complaints: Object.freeze({
        kind: "unavailable",
        reason: "capability_unavailable",
      }),
      email: item.email,
      halt,
      minimumWindowSends: item.minimumWindowSends,
      sendingInboxId: item.sendingInboxId.toLowerCase(),
      sevenDay: parseWindow(item.sevenDay),
      today: parseToday(item.today),
      waitingCandidateCount: item.waitingCandidateCount,
    });
  });
  return Object.freeze({
    generatedAt: parseDate(value.generatedAt),
    kind: "available",
    mailboxes: Object.freeze(mailboxes),
    roleId: value.roleId.toLowerCase(),
  });
}

export async function loadMailboxSendingBlock(
  port: MailboxSendingHealthPort,
  actor: OutreachActor,
  roleId: string,
): Promise<MailboxSendingBlock> {
  if (!uuid.test(roleId)) return Object.freeze({ kind: "unavailable" });
  return parseMailboxSendingBlock(
    await port.loadMailboxSendingBlock(actor, roleId),
  );
}
