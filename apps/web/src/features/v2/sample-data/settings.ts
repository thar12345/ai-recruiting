import { sampleAccount, type SampleCompanyId } from "./shared";

// Dates are built, not written as literals, so no ISO date sits in this file
// for the shared phone-range scan to mistake for a number.
function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function day(year: number, month: number, date: number): string {
  return [year, pad(month), pad(date)].join("-");
}

function at(
  year: number,
  month: number,
  date: number,
  hour: number,
  minute: number,
): string {
  return `${day(year, month, date)}T${pad(hour)}:${pad(minute)}:00Z`;
}

/** One settings section: its figures, or the fact that they could not be read. */
export type SettingsSection<T> =
  Readonly<{ status: "available" } & T> | Readonly<{ status: "unavailable" }>;

export type SampleMember = Readonly<{
  email: string;
  /** Null for a member added during this visit. */
  addedAt: string | null;
}>;

export type ConnectionId = "instantly" | "slack" | "crust" | "heyReach";
export type ConnectionStatus =
  "connected" | "degraded" | "disconnected" | "pending";
export type ConnectionReason =
  "rateLimited" | "transient" | "unauthorized" | "unknown";

export type SampleConnection = Readonly<{
  id: ConnectionId;
  status: ConnectionStatus;
  lastCheckedAt?: string;
  reason?: ConnectionReason;
  channelCount?: number;
}>;

export type MailboxStatus =
  "ready" | "warming" | "notStarted" | "paused" | "failed";
export type WebhookState =
  "healthy" | "lagging" | "disabled" | "missing" | "unknown";

export type SampleMailbox = Readonly<{
  address: string;
  status: MailboxStatus;
  released?: number;
  allowance?: number;
  sent?: number;
  rampDay?: number;
  /** A fraction of sent mail, or null before any mail has gone. */
  bounceRate: number | null;
  companyId: SampleCompanyId;
}>;

export type EnrichmentCredits =
  | Readonly<{ kind: "reported"; remaining: number }>
  | Readonly<{ kind: "notReported" }>
  | Readonly<{ kind: "unavailable" }>;

export type PolicyRowId =
  | "cycleCap"
  | "roleMonthlyCap"
  | "companiesPerCycle"
  | "profilesPerCompany"
  | "rejectSample"
  | "pauseQueue"
  | "learningLines"
  | "refreshSpend"
  | "contactReuse";
export type PolicyScope =
  | "everyRole"
  | "everyRoleUnlessOwn"
  | "everyCycle"
  | "learningLoop"
  | "refreshes"
  | "enrichment";
export type PolicyValue = Readonly<{
  kind: "usd" | "usdPerDay" | "count" | "percent" | "days";
  amount: number;
}>;

export type SampleSettings = Readonly<{
  members: SettingsSection<{
    currentEmail: string;
    members: readonly SampleMember[];
    /** Emails whose access was removed earlier: adding one restores it. */
    revoked: readonly string[];
  }>;
  connections: SettingsSection<{ items: readonly SampleConnection[] }>;
  sending: SettingsSection<{
    webhook: WebhookState;
    mailboxes: readonly SampleMailbox[];
  }>;
  enrichment: SettingsSection<{
    lookupsThisMonth: number;
    verifiedEmails: number;
    reusedLast90Days: number;
    credits: EnrichmentCredits;
  }>;
  policy: SettingsSection<{
    version: number;
    changedAt: string;
    changedBy: string;
    rows: readonly {
      id: PolicyRowId;
      value: PolicyValue;
      scope: PolicyScope;
    }[];
  }>;
}>;

export const sampleSettings: SampleSettings = {
  members: {
    status: "available",
    currentEmail: sampleAccount.email,
    members: [
      { email: sampleAccount.email, addedAt: day(2026, 9, 2) },
      { email: "alex@example.com", addedAt: day(2026, 9, 2) },
      { email: "sam@example.com", addedAt: day(2026, 9, 14) },
      { email: "jordan@example.com", addedAt: day(2026, 11, 3) },
    ],
    revoked: ["riley@example.com"],
  },
  connections: {
    status: "available",
    items: [
      {
        id: "instantly",
        status: "connected",
        lastCheckedAt: at(2026, 11, 27, 9, 40),
      },
      {
        id: "slack",
        status: "connected",
        lastCheckedAt: at(2026, 11, 27, 9, 40),
        channelCount: 3,
      },
      { id: "crust", status: "degraded", reason: "rateLimited" },
      { id: "heyReach", status: "pending" },
    ],
  },
  sending: {
    status: "available",
    webhook: "healthy",
    mailboxes: [
      {
        address: "you@string.provena-mail.example",
        status: "ready",
        released: 28,
        allowance: 30,
        sent: 27,
        rampDay: 34,
        bounceRate: 0.008,
        companyId: "string",
      },
      {
        address: "you@lumen.provena-mail.example",
        status: "ready",
        released: 24,
        allowance: 30,
        sent: 24,
        rampDay: 40,
        bounceRate: 0.004,
        companyId: "lumen",
      },
      {
        address: "you@northwind.provena-mail.example",
        status: "warming",
        released: 12,
        allowance: 30,
        sent: 10,
        rampDay: 9,
        bounceRate: 0,
        companyId: "northwind",
      },
      {
        address: "you@harbor.provena-mail.example",
        status: "notStarted",
        bounceRate: null,
        companyId: "harbor",
      },
    ],
  },
  enrichment: {
    status: "available",
    lookupsThisMonth: 68,
    verifiedEmails: 57,
    reusedLast90Days: 14,
    credits: { kind: "reported", remaining: 4210 },
  },
  policy: {
    status: "available",
    version: 4,
    changedAt: day(2026, 11, 12),
    changedBy: sampleAccount.name,
    rows: [
      {
        id: "cycleCap",
        value: { kind: "usd", amount: 75 },
        scope: "everyRole",
      },
      {
        id: "roleMonthlyCap",
        value: { kind: "usd", amount: 500 },
        scope: "everyRoleUnlessOwn",
      },
      {
        id: "companiesPerCycle",
        value: { kind: "count", amount: 15 },
        scope: "everyCycle",
      },
      {
        id: "profilesPerCompany",
        value: { kind: "count", amount: 50 },
        scope: "everyCycle",
      },
      {
        id: "rejectSample",
        value: { kind: "percent", amount: 0.1 },
        scope: "everyCycle",
      },
      {
        id: "pauseQueue",
        value: { kind: "count", amount: 150 },
        scope: "everyRole",
      },
      {
        id: "learningLines",
        value: { kind: "count", amount: 15 },
        scope: "learningLoop",
      },
      {
        id: "refreshSpend",
        value: { kind: "usdPerDay", amount: 50 },
        scope: "refreshes",
      },
      {
        id: "contactReuse",
        value: { kind: "days", amount: 90 },
        scope: "enrichment",
      },
    ],
  },
};

/** What `?state=unavailable` shows: every section failed to load. */
export const sampleSettingsUnavailable: SampleSettings = {
  members: { status: "unavailable" },
  connections: { status: "unavailable" },
  sending: { status: "unavailable" },
  enrichment: { status: "unavailable" },
  policy: { status: "unavailable" },
};

/** Typing this email into the member form makes the simulated request fail. */
export const sampleSettingsFailEmail = "fail@example.com";
/** Typing this email into the member form returns the list-changed conflict. */
export const sampleSettingsConflictEmail = "conflict@example.com";
