import type {
  ProviderCallContext,
  ProviderCallOutcome,
} from "./outreach-ports.ts";
import type { ProviderCampaignSerialization } from "./sending/serialize-campaign.ts";

/** An accepted wire response is evidence, never permission to send or retry. */
export type SendingCampaignResult<T> =
  | Readonly<{ outcome: "accepted"; value: T }>
  | (Extract<ProviderCallOutcome, { outcome: "rejected" }> &
      Readonly<{ retryAfterMs?: number | null }>)
  | Exclude<ProviderCallOutcome, { outcome: "accepted" | "rejected" }>
  | Readonly<{
      /** The adapter proved that it did not enter the provider transport. */
      outcome: "not_dispatched";
      reasonCode: string;
    }>;

export type SendingDispatchBoundary = () => Promise<
  | Readonly<{ outcome: "marked" }>
  | Readonly<{ outcome: "not_started"; reasonCode: string }>
>;

export type SendingPageRequest = Readonly<{
  cursor: string | null;
  limit: number;
  /** Durable traversal history supplied by the owner; no adapter memory. */
  previousCursors: readonly string[];
}>;
export type SendingPage<T> = Readonly<{
  items: readonly T[];
  nextCursor: string | null;
  /** Endpoint exhaustion only; does not certify the provider's history coverage. */
  pagination: "more" | "exhausted";
}>;
export type SendingCampaignDay = Readonly<{
  policyDay: string;
  timezone: string;
  from: string;
  to: string;
  /** Total first emails + follow-ups, including already spent. Never headroom. */
  totalDailyLimit: number;
}>;
/** Keep existing small-day payloads stable while larger days can use their full allowance. */
export function campaignNewLeadCeiling(totalDailyLimit: number): number {
  return Math.max(30, totalDailyLimit);
}

export type SendingCampaignSnapshot = Readonly<{
  id: string;
  name: string;
  status: "draft" | "active" | "paused" | "completed" | "unknown";
  rawStatus: number;
  mailboxEmails: readonly string[] | null;
  dailyLimit: number | null;
  dailyMaxLeads: number | null;
  /** Absent/unknown is not proof of finite non-evergreen behavior. */
  evergreen?: boolean | null;
  day: SendingCampaignDay | null;
  stopOnReply: boolean | null;
  openTracking: boolean | null;
  linkTracking: boolean | null;
  unsubscribeHeader: boolean | null;
  /** Exact provider copy retained for the owner to compare with its frozen payload. */
  sequences: ProviderCampaignSerialization["sequences"] | null;
}>;
export type SendingLeadInput = Readonly<{
  enrollmentId: string;
  email: string;
  firstName: string;
  lastName: string | null;
}>;
export type SendingLeadSnapshot = Readonly<{
  id: string;
  campaignId: string | null;
  email: string | null;
  enrollmentId: string | null;
  rawStatus: number;
  status:
    "active" | "paused" | "completed" | "bounced" | "unsubscribed" | "unknown";
  replyCount: number;
  interestStatus: number | null;
  lastStep: Readonly<{ id: string; source: string; executedAt: string }> | null;
}>;
export type SendingLeadAddReceipt = Readonly<{
  requested: number;
  uploaded: number;
  skipped: number;
  /** Optional provider receipts do not establish enrollment ownership. */
  created: readonly Readonly<{ id: string; email: string; index: number }>[];
}>;
export type SendingWebhookInput = Readonly<{
  campaignId: string | null;
  targetUrl: string;
  bearerSecret: string;
}>;
export type SendingWebhookSnapshot = Readonly<{
  id: string;
  campaignId: string | null;
  targetUrl: string;
  eventType: "all_events" | "unknown";
  lifecycle: "active" | "disabled" | "unknown";
  rawStatus: number | null;
  /** Provider responses never return the configured secret through this port. */
}>;
export type SendingWebhookDelivery = Readonly<{
  id: string;
  createdAt: string;
  success: boolean;
  statusCode: number | null;
  retryCount: number;
  willRetry: boolean;
  retryGroupId: string | null;
  nextRetryAt: string | null;
}>;
export type SendingMailPageRequest = SendingPageRequest &
  Readonly<{
    campaignId: string;
    mailboxEmail: string;
    createdFrom: string;
    createdThrough: string;
  }>;
export type SendingMailObservation = Readonly<{
  id: string;
  externalMessageId: string;
  externalConversationId: string | null;
  campaignId: string | null;
  leadId: string | null;
  leadEmail: string | null;
  mailboxEmail: string;
  direction: "inbound" | "outbound";
  createdAt: string;
  occurredAt: string;
  fromEmail: string | null;
  toEmails: readonly string[];
  subject: string;
  bodyText: string | null;
  bodyHtml: string | null;
  providerStep: string | null;
  rawType: number | null;
  /** Null links are valid observations for future provisional matching. */
}>;
export type SendingMailPageResult = SendingCampaignResult<
  SendingPage<SendingMailObservation>
>;

/** Disconnected adapter contract. Future callers must own durable intent, effects,
 * exact claims, current-day authorization, shared endpoint budgets and readback. */
export interface SendingCampaignPort {
  readonly provider: "instantly";
  createCampaign(
    input: Readonly<{
      name: string;
      mailboxEmail: string;
      copy: ProviderCampaignSerialization;
      day: SendingCampaignDay;
    }>,
    context: ProviderCallContext,
  ): Promise<SendingCampaignResult<SendingCampaignSnapshot>>;
  /** Owner must confirm inactivity and retain its exact control/effect claim. */
  updateCampaignSequence(
    input: Readonly<{
      campaignId: string;
      copy: ProviderCampaignSerialization;
    }>,
    context: ProviderCallContext,
  ): Promise<SendingCampaignResult<SendingCampaignSnapshot>>;
  /** Configuration never grants day authorization. Compare every readback operand
   * with the frozen current policy day before a separately owned activation. */
  configureCampaignDay(
    input: Readonly<{ campaignId: string; day: SendingCampaignDay }>,
    context: ProviderCallContext,
  ): Promise<SendingCampaignResult<SendingCampaignSnapshot>>;
  /** Only the future owner can establish lifecycle/review/hold, current-generation,
   * in-window and physical-provider-proof operands. This adapter cannot do so. */
  activateCampaign(
    campaignId: string,
    context: ProviderCallContext,
  ): Promise<SendingCampaignResult<SendingCampaignSnapshot>>;
  pauseCampaign(
    campaignId: string,
    context: ProviderCallContext,
  ): Promise<SendingCampaignResult<SendingCampaignSnapshot>>;
  readCampaign(
    campaignId: string,
    context: ProviderCallContext,
  ): Promise<SendingCampaignResult<SendingCampaignSnapshot>>;
  listCampaigns(
    request: SendingPageRequest & Readonly<{ name: string }>,
    context: ProviderCallContext,
  ): Promise<SendingCampaignResult<SendingPage<SendingCampaignSnapshot>>>;
  /** Unfiltered owned-campaign inventory; scope owner must exhaust every page. */
  listCampaignLeads?(
    request: SendingPageRequest & Readonly<{ campaignId: string }>,
    context: ProviderCallContext,
  ): Promise<SendingCampaignResult<SendingPage<SendingLeadSnapshot>>>;
  listCampaignSubsequences?(
    request: SendingPageRequest & Readonly<{ campaignId: string }>,
    context: ProviderCallContext,
  ): Promise<
    SendingCampaignResult<
      SendingPage<Readonly<{ id: string; parentCampaignId: string }>>
    >
  >;
  addLeads(
    input: Readonly<{ campaignId: string; leads: readonly SendingLeadInput[] }>,
    context: ProviderCallContext,
    /** Called after local validation and immediately before the provider SDK. */
    dispatchBoundary: SendingDispatchBoundary,
  ): Promise<SendingCampaignResult<SendingLeadAddReceipt>>;
  listLeads(
    request: SendingPageRequest &
      Readonly<{ campaignId: string; emails: readonly string[] }>,
    context: ProviderCallContext,
  ): Promise<SendingCampaignResult<SendingPage<SendingLeadSnapshot>>>;
  stopLead(
    input: Readonly<{ campaignId: string; email: string }>,
    context: ProviderCallContext,
  ): Promise<SendingCampaignResult<Readonly<{ acknowledged: true }>>>;
  resumeLead(
    input: Readonly<{ campaignId: string; email: string }>,
    context: ProviderCallContext,
  ): Promise<SendingCampaignResult<Readonly<{ acknowledged: true }>>>;
  createWebhook(
    input: SendingWebhookInput,
    context: ProviderCallContext,
  ): Promise<SendingCampaignResult<SendingWebhookSnapshot>>;
  updateWebhook(
    input: SendingWebhookInput & Readonly<{ id: string }>,
    context: ProviderCallContext,
  ): Promise<SendingCampaignResult<SendingWebhookSnapshot>>;
  resumeWebhook(
    id: string,
    context: ProviderCallContext,
  ): Promise<SendingCampaignResult<SendingWebhookSnapshot>>;
  readWebhook(
    id: string,
    context: ProviderCallContext,
  ): Promise<SendingCampaignResult<SendingWebhookSnapshot>>;
  listWebhooks(
    request: SendingPageRequest & Readonly<{ campaignId: string | null }>,
    context: ProviderCallContext,
  ): Promise<SendingCampaignResult<SendingPage<SendingWebhookSnapshot>>>;
  listWebhookDeliveries(
    request: SendingPageRequest &
      Readonly<{ targetUrl: string; fromDay: string; throughDay: string }>,
    context: ProviderCallContext,
  ): Promise<SendingCampaignResult<SendingPage<SendingWebhookDelivery>>>;
  fetchInboundPage(
    request: SendingMailPageRequest,
    context: ProviderCallContext,
  ): Promise<SendingMailPageResult>;
  fetchOutboundPage(
    request: SendingMailPageRequest,
    context: ProviderCallContext,
  ): Promise<SendingMailPageResult>;
}

export type SendingCampaignMethod = Exclude<
  keyof SendingCampaignPort,
  "provider"
>;
