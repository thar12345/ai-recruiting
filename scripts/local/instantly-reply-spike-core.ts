/**
 * TRI-13's owner-run Instantly reply spike (`docs/plans/triage/architecture.md`
 * §9). Everything provider-facing takes an injected `fetch`, so tests serve
 * fakes and nothing here reaches a socket on its own.
 *
 * The requests mirror the Instantly SDK's `emails.replyTo`, `emails.get` and
 * `emails.list` exactly (`POST /api/v2/emails/reply`, `GET /api/v2/emails/{id}`,
 * `GET /api/v2/emails`). They are issued over `fetch` rather than the SDK
 * because the SDK is a dependency of `@provena/integrations`, whose Instantly
 * entry is server-only, and because the spike must control the transport to
 * lose a response after the provider has accepted the request.
 *
 * Nothing is written to a database. The report carries identifiers, hashes and
 * outcomes: never a body, a subject or an unredacted address.
 */
import { createHash } from "node:crypto";

import {
  type SendingReplyAmbiguousCode,
  type SendingReplyOutcome,
  type SendingReplyRejectionCode,
  type SendingReplyRequest,
} from "@provena/application";
import {
  normalizeSuppressionEmail,
  sanitizeTriageReplyBody,
} from "@provena/domain";

export const replySpikeUsage =
  "Usage: pnpm triage:reply-spike -- --mailbox <address> --reply-to-email-id <instantly-email-id> --confirm-operator-recipient <address> [--cross-mailbox <address>] [--go]";

const baseUrl = "https://api.instantly.ai/api/v2";
const replyDeadlineMs = 10_000;
const readDeadlineMs = 15_000;
/** `GET /api/v2/emails` allows 20 requests a minute; stay well under it. */
export const replySpikeListSpacingMs = 20_000;
export const replySpikeListAttempts = 4;
const listPageLimit = 100;
const listPageBudget = 5;
/** Clock skew allowance on either side of the send's own window. */
const windowSkewMs = 2 * 60_000;

const addressPattern = /^[^\s@<>,;"]{1,64}@[^\s@<>,;"]{1,253}\.[a-z]{2,63}$/iu;
const providerIdPattern = /^[A-Za-z0-9-]{1,128}$/u;

export type ReplySpikeArguments = Readonly<{
  confirmedRecipient: string;
  crossMailbox: string | null;
  go: boolean;
  mailbox: string;
  replyToEmailId: string;
}>;

export type ReplySpikeArgumentResult =
  Readonly<{ ok: true; value: ReplySpikeArguments }> | Readonly<{ ok: false }>;

function address(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed !== undefined && addressPattern.test(trimmed)
    ? trimmed.toLowerCase()
    : undefined;
}

/**
 * Every flag at most once, nothing unknown, and the cross-mailbox address
 * distinct from the thread's mailbox. A refusal names nothing it was given.
 */
export function parseReplySpikeArguments(
  arguments_: readonly string[],
): ReplySpikeArgumentResult {
  const refused = Object.freeze({ ok: false as const });
  const normalized = arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
  const values = new Map<string, string>();
  let go = false;
  for (let index = 0; index < normalized.length; index += 1) {
    const name = normalized[index];
    if (name === "--go") {
      if (go) return refused;
      go = true;
      continue;
    }
    if (
      name !== "--mailbox" &&
      name !== "--reply-to-email-id" &&
      name !== "--confirm-operator-recipient" &&
      name !== "--cross-mailbox"
    )
      return refused;
    const value = normalized[index + 1];
    if (value === undefined || value.startsWith("--") || values.has(name))
      return refused;
    values.set(name, value);
    index += 1;
  }
  const mailbox = address(values.get("--mailbox"));
  const confirmedRecipient = address(
    values.get("--confirm-operator-recipient"),
  );
  const replyToEmailId = values.get("--reply-to-email-id");
  const crossMailboxRaw = values.get("--cross-mailbox");
  const crossMailbox =
    crossMailboxRaw === undefined ? null : address(crossMailboxRaw);
  if (
    mailbox === undefined ||
    confirmedRecipient === undefined ||
    replyToEmailId === undefined ||
    !providerIdPattern.test(replyToEmailId) ||
    crossMailbox === undefined ||
    crossMailbox === mailbox ||
    confirmedRecipient === mailbox ||
    confirmedRecipient === crossMailbox
  )
    return refused;
  return Object.freeze({
    ok: true as const,
    value: Object.freeze({
      confirmedRecipient,
      crossMailbox,
      go,
      mailbox,
      replyToEmailId,
    }),
  });
}

/** `jane.doe@example.com` → `j***@***.com`: enough to tell two apart, no more. */
export function redactAddress(value: string): string {
  const separator = value.lastIndexOf("@");
  const tld = value.slice(value.lastIndexOf(".") + 1);
  if (separator <= 0) return "<redacted>";
  return `${value.slice(0, 1)}***@***.${tld}`;
}

export function hashIdentifier(value: string): string {
  return `sha256:${createHash("sha256").update(value, "utf8").digest("hex").slice(0, 16)}`;
}

const stepNames = Object.freeze({
  1: "read_inbound_email",
  2: "send_reply_once",
  3: "verify_threading_and_mailbox",
  4: "lost_response_reconcile",
  5: "cross_mailbox_refusal",
  6: "suppression_refuses_before_call",
} as const);

type StepNumber = keyof typeof stepNames;

export function replySpikePlan(arguments_: ReplySpikeArguments) {
  return Object.freeze({
    phase: arguments_.go ? "execute" : "preview",
    providerRequests: arguments_.go ? "live" : "none",
    mailbox: redactAddress(arguments_.mailbox),
    replyToEmailId: arguments_.replyToEmailId,
    operatorRecipient: redactAddress(arguments_.confirmedRecipient),
    crossMailbox:
      arguments_.crossMailbox === null
        ? "not_supplied_step_5_skipped"
        : redactAddress(arguments_.crossMailbox),
    expectedReplyRequests: arguments_.crossMailbox === null ? 2 : 3,
    automaticRetry: false,
    productTablesWritten: "none",
    steps: Object.freeze([
      "1 read_inbound_email: GET /emails/{id}; refuse unless its mailbox and sender equal the supplied mailbox and operator recipient",
      "2 send_reply_once: POST /emails/reply once from the thread's mailbox; record id, thread_id, message_id",
      "3 verify_threading_and_mailbox: GET /emails (sent, thread, window); exactly one item with the returned id, thread and body hash, sent from the mailbox",
      "4 lost_response_reconcile: POST /emails/reply once more with the response discarded after the provider answers; reconcile by thread + subject + body hash + window without resending; prove no duplicate",
      "5 cross_mailbox_refusal: POST /emails/reply once as --cross-mailbox and record the provider's answer (skipped without --cross-mailbox)",
      "6 suppression_refuses_before_call: mark the operator recipient suppressed in memory and prove the guard refuses with zero provider calls",
    ]),
  });
}

/** The exact body `emails.replyTo` sends (`ReplyToEmailRequest`). */
export function replyToEmailRequestBody(request: SendingReplyRequest) {
  return Object.freeze({
    eaccount: request.eaccount,
    reply_to_uuid: request.replyToUuid,
    subject: request.subject,
    body: Object.freeze({ text: request.bodyText }),
  });
}

const rejected = (code: SendingReplyRejectionCode): SendingReplyOutcome =>
  Object.freeze({ code, outcome: "rejected" });
const ambiguous = (code: SendingReplyAmbiguousCode): SendingReplyOutcome =>
  Object.freeze({ code, outcome: "ambiguous" });

function nonEmptyString(value: unknown): value is string {
  return (
    typeof value === "string" && value.trim() !== "" && value.length <= 998
  );
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * A 2xx the port cannot read is ambiguous, never a rejection: the provider
 * accepted the request before Provena failed to read the answer.
 */
export function parseReplyToEmailResponse(
  status: number,
  body: unknown,
): SendingReplyOutcome {
  if (status >= 200 && status < 300) {
    const email = record(body);
    if (
      email === undefined ||
      !nonEmptyString(email.id) ||
      !nonEmptyString(email.thread_id) ||
      !nonEmptyString(email.message_id)
    )
      return ambiguous("provider_response_malformed");
    return Object.freeze({
      emailId: email.id,
      messageId: email.message_id,
      outcome: "accepted",
      threadId: email.thread_id,
    });
  }
  // `classifyProviderHttpStatus`'s kinds, mapped onto the port's closed sets.
  if (status === 408) return ambiguous("provider_timeout");
  if (status === 425 || status >= 500) return ambiguous("provider_unavailable");
  if (status === 429) return rejected("provider_rate_limited");
  if (status === 401 || status === 403)
    return rejected("provider_unauthorized");
  if (status === 409) return rejected("provider_conflict");
  if (status >= 400) return rejected("provider_request_invalid");
  return ambiguous("provider_response_malformed");
}

/** A transport failure cannot prove the email was not sent. */
export function classifyReplyTransportFailure(
  error: unknown,
): SendingReplyOutcome {
  const name = record(error)?.name;
  return name === "TimeoutError" || name === "AbortError"
    ? ambiguous("provider_timeout")
    : ambiguous("provider_unavailable");
}

type Fetch = (input: string, init: RequestInit) => Promise<Response>;

function headers(apiKey: string): Record<string, string> {
  return {
    accept: "application/json",
    authorization: `Bearer ${apiKey}`,
    "content-type": "application/json",
  };
}

export async function sendReplyToEmail(
  fetchApi: Fetch,
  apiKey: string,
  request: SendingReplyRequest,
): Promise<SendingReplyOutcome> {
  let response: Response;
  try {
    response = await fetchApi(`${baseUrl}/emails/reply`, {
      body: JSON.stringify(replyToEmailRequestBody(request)),
      headers: headers(apiKey),
      method: "POST",
      signal: AbortSignal.timeout(replyDeadlineMs),
    });
  } catch (error) {
    return classifyReplyTransportFailure(error);
  }
  if (response.status < 200 || response.status >= 300) {
    return parseReplyToEmailResponse(response.status, undefined);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return ambiguous("provider_response_malformed");
  }
  return parseReplyToEmailResponse(response.status, body);
}

/**
 * The lost-response drill: the provider receives and answers the request, and
 * the caller sees a client timeout instead. This is deterministic where racing
 * a short client deadline against provider latency is not: a deadline that
 * fires before the request leaves proves nothing about reconciliation.
 */
export function discardResponses(fetchApi: Fetch): Fetch {
  return async (input, init) => {
    const response = await fetchApi(input, init);
    await response.body?.cancel();
    throw Object.assign(new Error("reply_spike_response_discarded"), {
      name: "TimeoutError",
    });
  };
}

export type InboundEmail = Readonly<{
  eaccount: string;
  fromAddress: string;
  id: string;
  subject: string;
  threadId: string;
}>;

export type InboundEmailResult =
  | Readonly<{ email: InboundEmail; ok: true }>
  | Readonly<{
      code: "inbound_unreadable" | "inbound_not_found" | "inbound_malformed";
      ok: false;
    }>;

export async function readInboundEmail(
  fetchApi: Fetch,
  apiKey: string,
  emailId: string,
): Promise<InboundEmailResult> {
  let response: Response;
  try {
    response = await fetchApi(
      `${baseUrl}/emails/${encodeURIComponent(emailId)}`,
      {
        headers: headers(apiKey),
        method: "GET",
        signal: AbortSignal.timeout(readDeadlineMs),
      },
    );
  } catch {
    return Object.freeze({ code: "inbound_unreadable", ok: false });
  }
  if (response.status === 404)
    return Object.freeze({ code: "inbound_not_found", ok: false });
  if (response.status !== 200)
    return Object.freeze({ code: "inbound_unreadable", ok: false });
  const email = record(await response.json().catch(() => undefined));
  const fromAddress = address(
    typeof email?.from_address_email === "string"
      ? email.from_address_email
      : undefined,
  );
  const eaccount = address(
    typeof email?.eaccount === "string" ? email.eaccount : undefined,
  );
  if (
    email === undefined ||
    !nonEmptyString(email.id) ||
    email.id !== emailId ||
    !nonEmptyString(email.thread_id) ||
    typeof email.subject !== "string" ||
    fromAddress === undefined ||
    eaccount === undefined
  )
    return Object.freeze({ code: "inbound_malformed", ok: false });
  return Object.freeze({
    ok: true,
    email: Object.freeze({
      eaccount,
      fromAddress,
      id: email.id,
      subject: email.subject,
      threadId: email.thread_id,
    }),
  });
}

/**
 * The normalised text a body hash is taken over. Instantly may return a reply
 * as `text`, as `html`, or both; the HTML is reduced to the text a reader sees.
 */
export function normalizeReplyBodyForHash(value: string): string {
  return value
    .replaceAll(/<br\s*\/?>/giu, "\n")
    .replaceAll(/<\/(?:p|div)>/giu, "\n")
    .replaceAll(/<[^<>]*>/gu, "")
    .replaceAll("&nbsp;", " ")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&")
    .replaceAll(/\r\n?/gu, "\n")
    .split("\n")
    .map((line) => line.replaceAll(/[ \t ]+/gu, " ").trim())
    .join("\n")
    .replaceAll(/\n{2,}/gu, "\n")
    .trim();
}

export function replyBodyHash(value: string): string {
  return createHash("sha256")
    .update(normalizeReplyBodyForHash(value), "utf8")
    .digest("hex");
}

export type SentEmail = Readonly<{
  bodyHash: string;
  eaccount: string;
  id: string;
  messageId: string;
  subject: string;
  threadId: string | null;
  timestampCreated: string;
}>;

function parseSentEmail(value: unknown): SentEmail | undefined {
  const email = record(value);
  const body = record(email?.body);
  const eaccount = address(
    typeof email?.eaccount === "string" ? email.eaccount : undefined,
  );
  const text =
    typeof body?.text === "string"
      ? body.text
      : typeof body?.html === "string"
        ? body.html
        : undefined;
  if (
    email === undefined ||
    !nonEmptyString(email.id) ||
    !nonEmptyString(email.message_id) ||
    typeof email.subject !== "string" ||
    typeof email.timestamp_created !== "string" ||
    Number.isNaN(Date.parse(email.timestamp_created)) ||
    eaccount === undefined ||
    text === undefined
  )
    return undefined;
  return Object.freeze({
    bodyHash: replyBodyHash(text),
    eaccount,
    id: email.id,
    messageId: email.message_id,
    subject: email.subject,
    threadId: nonEmptyString(email.thread_id) ? email.thread_id : null,
    timestampCreated: email.timestamp_created,
  });
}

export type SentListResult =
  | Readonly<{ items: readonly SentEmail[]; ok: true }>
  | Readonly<{
      code: "list_malformed" | "list_page_budget" | "list_unreadable";
      ok: false;
    }>;

/**
 * Every sent email in one thread from one mailbox inside the window, the query
 * `fetchOutboundPage` issues plus the thread search. An item the parser cannot
 * read fails the whole listing: a skipped item could be the duplicate.
 */
export async function listSentInThread(
  fetchApi: Fetch,
  apiKey: string,
  query: Readonly<{
    from: Date;
    mailbox: string;
    threadId: string;
    through: Date;
  }>,
): Promise<SentListResult> {
  const items: SentEmail[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < listPageBudget; page += 1) {
    const parameters = new URLSearchParams({
      email_type: "sent",
      eaccount: query.mailbox,
      search: `thread:${query.threadId}`,
      min_timestamp_created: query.from.toISOString(),
      max_timestamp_created: query.through.toISOString(),
      limit: String(listPageLimit),
      preview_only: "false",
      mode: "emode_all",
      latest_of_thread: "false",
      scheduled_only: "false",
      sort_order: "asc",
    });
    if (cursor !== null) parameters.set("starting_after", cursor);
    let response: Response;
    try {
      response = await fetchApi(`${baseUrl}/emails?${parameters.toString()}`, {
        headers: headers(apiKey),
        method: "GET",
        signal: AbortSignal.timeout(readDeadlineMs),
      });
    } catch {
      return Object.freeze({ code: "list_unreadable", ok: false });
    }
    if (response.status !== 200)
      return Object.freeze({ code: "list_unreadable", ok: false });
    const pageBody = record(await response.json().catch(() => undefined));
    if (pageBody === undefined || !Array.isArray(pageBody.items))
      return Object.freeze({ code: "list_malformed", ok: false });
    for (const raw of pageBody.items) {
      const parsed = parseSentEmail(raw);
      if (parsed === undefined)
        return Object.freeze({ code: "list_malformed", ok: false });
      items.push(parsed);
    }
    const next = pageBody.next_starting_after;
    if (!nonEmptyString(next) || pageBody.items.length === 0)
      return Object.freeze({ items: Object.freeze(items), ok: true });
    cursor = next;
  }
  return Object.freeze({ code: "list_page_budget", ok: false });
}

export type ReconcileExpectation = Readonly<{
  bodyHash: string;
  from: Date;
  mailbox: string;
  subject: string;
  threadId: string;
  through: Date;
}>;

export type ReconcileMatch =
  | Readonly<{ item: SentEmail; outcome: "matched" }>
  | Readonly<{ outcome: "none" }>
  | Readonly<{ count: number; outcome: "duplicate" }>;

/**
 * §3.7's reconciliation key: thread, subject, normalised body hash and time
 * window, from the expected mailbox. More than one match is a duplicate, which
 * the spike must be able to tell apart from a single send.
 */
export function matchReconciledReply(
  items: readonly SentEmail[],
  expected: ReconcileExpectation,
): ReconcileMatch {
  const matches = items.filter((item) => {
    const created = Date.parse(item.timestampCreated);
    return (
      item.threadId === expected.threadId &&
      item.subject.trim() === expected.subject.trim() &&
      item.bodyHash === expected.bodyHash &&
      item.eaccount === expected.mailbox &&
      created >= expected.from.getTime() &&
      created <= expected.through.getTime()
    );
  });
  if (matches.length === 0) return Object.freeze({ outcome: "none" });
  if (matches.length > 1)
    return Object.freeze({ count: matches.length, outcome: "duplicate" });
  return Object.freeze({ item: matches[0] as SentEmail, outcome: "matched" });
}

export function replySubject(inboundSubject: string): string {
  const trimmed = inboundSubject.trim();
  return /^re:/iu.test(trimmed) ? trimmed : `Re: ${trimmed}`;
}

/** Synthetic, distinct per step so the two sends hash apart. */
export function spikeReplyBody(runNonce: string, step: 2 | 4 | 5 | 6): string {
  const sanitized = sanitizeTriageReplyBody(
    `Thanks for getting back to me.\n\nThis is a Provena reply-threading check (run ${runNonce}, step ${String(step)}). No action is needed.`,
  );
  if (!sanitized.ok) throw new Error("reply_spike_body_refused");
  return sanitized.text;
}

/**
 * Provena's pre-call suppression check, in memory: the recipient is compared
 * through the same normaliser the suppression register stores, so a case or
 * subaddress variant of a suppressed address is still refused.
 */
export function suppressionRefusesRecipient(
  recipient: string,
  suppressed: ReadonlySet<string>,
): boolean {
  const normalized = normalizeSuppressionEmail(recipient);
  return !normalized.ok || suppressed.has(normalized.value.normalizedValue);
}

/**
 * The order the send path must keep: the suppression check, then the call.
 * A refusal returns before `send` is invoked, so no request exists to count.
 */
export async function guardedReplySend(
  recipient: string,
  suppressed: ReadonlySet<string>,
  send: () => Promise<SendingReplyOutcome>,
): Promise<
  | Readonly<{ outcome: "person_suppressed" }>
  | Readonly<{ outcome: "called"; result: SendingReplyOutcome }>
> {
  if (suppressionRefusesRecipient(recipient, suppressed))
    return Object.freeze({ outcome: "person_suppressed" });
  return Object.freeze({ outcome: "called", result: await send() });
}

export type ReplySpikeStep = Readonly<{
  code?: string;
  details?: Readonly<Record<string, boolean | number | string | null>>;
  name: (typeof stepNames)[StepNumber];
  outcome: "failed" | "passed" | "recorded" | "skipped";
  step: StepNumber;
}>;

export type ReplySpikeReport = Readonly<{
  fallbackDecision: "copy_to_clipboard" | "none" | "undecided";
  findings: readonly string[];
  phase: "execute";
  replyRequestsSent: number;
  runNonce: string;
  steps: readonly ReplySpikeStep[];
  verdict: "fail" | "incomplete" | "pass";
}>;

export type ReplySpikeDependencies = Readonly<{
  apiKey: string;
  fetchApi: Fetch;
  now: () => Date;
  runNonce: string;
  wait: (milliseconds: number) => Promise<void>;
}>;

function step(
  number: StepNumber,
  outcome: ReplySpikeStep["outcome"],
  extra: Omit<ReplySpikeStep, "name" | "outcome" | "step"> = {},
): ReplySpikeStep {
  return Object.freeze({
    name: stepNames[number],
    outcome,
    step: number,
    ...extra,
  });
}

function isReplyRequest(input: string, init: RequestInit): boolean {
  return init.method === "POST" && input === `${baseUrl}/emails/reply`;
}

/**
 * The six steps. Steps 1–3 stop the run on failure so a broken premise never
 * sends another email. No step retries a send, and a thrown error is not
 * caught here: the operator reviews before anything runs again.
 */
export async function executeReplySpike(
  arguments_: ReplySpikeArguments,
  dependencies: ReplySpikeDependencies,
): Promise<ReplySpikeReport> {
  if (!arguments_.go) throw new Error("reply_spike_go_required");
  if (dependencies.apiKey.trim() === "")
    throw new Error("reply_spike_configuration_unavailable");

  let replyRequestsSent = 0;
  const counted: Fetch = (input, init) => {
    if (isReplyRequest(input, init)) replyRequestsSent += 1;
    return dependencies.fetchApi(input, init);
  };
  const { apiKey, now, runNonce, wait } = dependencies;
  const steps: ReplySpikeStep[] = [];
  const findings: string[] = [];
  const finish = (
    verdict: ReplySpikeReport["verdict"],
    fallbackDecision: ReplySpikeReport["fallbackDecision"],
  ): ReplySpikeReport =>
    Object.freeze({
      fallbackDecision,
      findings: Object.freeze([...findings]),
      phase: "execute",
      replyRequestsSent,
      runNonce,
      steps: Object.freeze([...steps]),
      verdict,
    });

  const inbound = await readInboundEmail(
    counted,
    apiKey,
    arguments_.replyToEmailId,
  );
  if (!inbound.ok) {
    steps.push(step(1, "failed", { code: inbound.code }));
    return finish("fail", "undecided");
  }
  if (
    inbound.email.eaccount !== arguments_.mailbox ||
    inbound.email.fromAddress !== arguments_.confirmedRecipient
  ) {
    steps.push(
      step(1, "failed", {
        code:
          inbound.email.eaccount !== arguments_.mailbox
            ? "inbound_mailbox_mismatch"
            : "operator_recipient_mismatch",
      }),
    );
    return finish("fail", "undecided");
  }
  steps.push(
    step(1, "passed", {
      details: {
        inboundEmailId: inbound.email.id,
        inboundThreadId: inbound.email.threadId,
      },
    }),
  );

  const subject = replySubject(inbound.email.subject);
  const threadId = inbound.email.threadId;

  /**
   * Sent history can lag the send, so an empty or unreadable listing is asked
   * again, spaced under the list rate limit. The last listing failure is kept
   * so a run that never read the history does not read as "not found".
   */
  const reconcile = async (
    expected: ReconcileExpectation,
  ): Promise<
    Readonly<{
      attempts: number;
      listFailure: string | null;
      result: ReconcileMatch;
    }>
  > => {
    let listFailure: string | null = null;
    for (let attempt = 1; attempt <= replySpikeListAttempts; attempt += 1) {
      if (attempt > 1) await wait(replySpikeListSpacingMs);
      const listed = await listSentInThread(counted, apiKey, {
        from: expected.from,
        mailbox: expected.mailbox,
        threadId: expected.threadId,
        through: expected.through,
      });
      if (!listed.ok) {
        listFailure = listed.code;
        continue;
      }
      listFailure = null;
      const result = matchReconciledReply(listed.items, expected);
      if (result.outcome !== "none")
        return { attempts: attempt, listFailure, result };
    }
    return {
      attempts: replySpikeListAttempts,
      listFailure,
      result: { outcome: "none" },
    };
  };
  const windowFor = (sentFrom: Date) => ({
    from: new Date(sentFrom.getTime() - windowSkewMs),
    through: new Date(now().getTime() + windowSkewMs),
  });

  const bodyTwo = spikeReplyBody(runNonce, 2);
  const sentFromTwo = now();
  const sent = await sendReplyToEmail(counted, apiKey, {
    bodyText: bodyTwo,
    eaccount: arguments_.mailbox,
    replyToUuid: inbound.email.id,
    subject,
  });
  if (sent.outcome !== "accepted") {
    steps.push(step(2, "failed", { code: `${sent.outcome}:${sent.code}` }));
    return finish("fail", "undecided");
  }
  const threaded = sent.threadId === threadId;
  steps.push(
    step(2, threaded ? "passed" : "failed", {
      ...(threaded ? {} : { code: "reply_not_threaded" }),
      details: {
        emailId: sent.emailId,
        messageIdHash: hashIdentifier(sent.messageId),
        threadId: sent.threadId,
      },
    }),
  );
  if (!threaded) return finish("fail", "undecided");

  const hashTwo = replyBodyHash(bodyTwo);
  const verifiedTwo = await reconcile({
    ...windowFor(sentFromTwo),
    bodyHash: hashTwo,
    mailbox: arguments_.mailbox,
    subject,
    threadId,
  });
  const stepThreePassed =
    verifiedTwo.result.outcome === "matched" &&
    verifiedTwo.result.item.id === sent.emailId;
  steps.push(
    step(3, stepThreePassed ? "passed" : "failed", {
      ...(stepThreePassed
        ? {}
        : {
            code:
              verifiedTwo.listFailure ??
              (verifiedTwo.result.outcome === "matched"
                ? "listed_id_differs_from_returned_id"
                : `reconcile_${verifiedTwo.result.outcome}`),
          }),
      details: { listAttempts: verifiedTwo.attempts },
    }),
  );
  if (!stepThreePassed) return finish("fail", "undecided");

  const bodyFour = spikeReplyBody(runNonce, 4);
  const sentFromFour = now();
  const requestsBeforeFour = replyRequestsSent;
  const lost = await sendReplyToEmail(discardResponses(counted), apiKey, {
    bodyText: bodyFour,
    eaccount: arguments_.mailbox,
    replyToUuid: inbound.email.id,
    subject,
  });
  const expectedFour = {
    ...windowFor(sentFromFour),
    bodyHash: replyBodyHash(bodyFour),
    mailbox: arguments_.mailbox,
    subject,
    threadId,
  };
  const reconciledFour =
    lost.outcome === "ambiguous" ? await reconcile(expectedFour) : undefined;
  // Re-read the whole thread once more: step 2's send must still be single.
  const thread = await listSentInThread(counted, apiKey, {
    from: windowFor(sentFromTwo).from,
    mailbox: arguments_.mailbox,
    threadId,
    through: expectedFour.through,
  });
  const stepTwoStillSingle =
    thread.ok &&
    matchReconciledReply(thread.items, {
      ...windowFor(sentFromTwo),
      through: expectedFour.through,
      bodyHash: hashTwo,
      mailbox: arguments_.mailbox,
      subject,
      threadId,
    }).outcome === "matched";
  const stepFourSingle =
    thread.ok &&
    matchReconciledReply(thread.items, expectedFour).outcome === "matched";
  const noResend = replyRequestsSent === requestsBeforeFour + 1;
  const stepFourPassed =
    lost.outcome === "ambiguous" &&
    reconciledFour?.result.outcome === "matched" &&
    stepTwoStillSingle &&
    stepFourSingle &&
    noResend;
  steps.push(
    step(4, stepFourPassed ? "passed" : "failed", {
      ...(stepFourPassed
        ? {}
        : {
            code:
              lost.outcome !== "ambiguous"
                ? "response_not_lost"
                : reconciledFour?.result.outcome === "duplicate"
                  ? "duplicate_in_thread"
                  : reconciledFour === undefined ||
                      reconciledFour.result.outcome !== "matched"
                    ? (reconciledFour?.listFailure ??
                      "lost_reply_not_reconciled")
                    : !noResend
                      ? "reply_resent"
                      : !thread.ok
                        ? thread.code
                        : "duplicate_in_thread",
          }),
      details: {
        clientOutcome:
          lost.outcome === "accepted"
            ? "accepted"
            : `${lost.outcome}:${lost.code}`,
        listAttempts: reconciledFour?.attempts ?? 0,
        reconciledEmailId:
          reconciledFour?.result.outcome === "matched"
            ? reconciledFour.result.item.id
            : null,
        replyRequestsForStep: replyRequestsSent - requestsBeforeFour,
        stepTwoStillSingle,
      },
    }),
  );

  if (arguments_.crossMailbox === null) {
    steps.push(step(5, "skipped", { code: "cross_mailbox_not_supplied" }));
  } else {
    const cross = await sendReplyToEmail(counted, apiKey, {
      bodyText: spikeReplyBody(runNonce, 5),
      eaccount: arguments_.crossMailbox,
      replyToUuid: inbound.email.id,
      subject,
    });
    if (cross.outcome === "accepted") {
      findings.push("cross_mailbox_reply_accepted_by_provider");
    }
    steps.push(
      step(5, "recorded", {
        details:
          cross.outcome === "accepted"
            ? {
                emailId: cross.emailId,
                providerOutcome: "accepted",
                threadId: cross.threadId,
              }
            : { providerOutcome: `${cross.outcome}:${cross.code}` },
      }),
    );
  }

  const requestsBeforeSix = replyRequestsSent;
  const suppressed = new Set<string>();
  const normalizedRecipient = normalizeSuppressionEmail(
    arguments_.confirmedRecipient,
  );
  if (normalizedRecipient.ok)
    suppressed.add(normalizedRecipient.value.normalizedValue);
  const guarded = await guardedReplySend(
    inbound.email.fromAddress,
    suppressed,
    () =>
      sendReplyToEmail(counted, apiKey, {
        bodyText: spikeReplyBody(runNonce, 6),
        eaccount: arguments_.mailbox,
        replyToUuid: inbound.email.id,
        subject,
      }),
  );
  const refusedBeforeCall = guarded.outcome === "person_suppressed";
  const stepSixPassed =
    refusedBeforeCall && replyRequestsSent === requestsBeforeSix;
  steps.push(
    step(6, stepSixPassed ? "passed" : "failed", {
      code: stepSixPassed ? "person_suppressed" : "suppression_not_enforced",
      details: { replyRequestsForStep: replyRequestsSent - requestsBeforeSix },
    }),
  );

  const failed = steps.some((item) => item.outcome === "failed");
  return finish(
    failed ? "fail" : arguments_.crossMailbox === null ? "incomplete" : "pass",
    // Only a drill that really lost a response, and could read the sent
    // history afterwards, can decide the fallback.
    stepFourPassed
      ? "none"
      : lost.outcome === "ambiguous" &&
          reconciledFour?.listFailure === null &&
          thread.ok
        ? "copy_to_clipboard"
        : "undecided",
  );
}
