import {
  replyClassificationStates,
  isCampaignMembershipStatus,
  projectCampaignMemberBucket,
  type ReplyClassificationState,
} from "@provena/domain";
import type {
  CampaignMemberSendingFacetRead,
  CampaignMemberSendingSummaryRow,
  CampaignMembersFacetQuery,
} from "./campaign-members.ts";
import {
  parseSubmissionDeliveryStatus,
  type SubmissionDeliveryStatus,
  type SubmissionDeliveryHoldReason,
} from "./slack-submission-web.ts";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const knownEnrollmentStates = Object.freeze([
  "pending",
  "active",
  "stopping",
  "paused",
  "completed_no_response",
  "replied",
  "bounced",
  "suppressed",
  "stopped",
  "failed",
] as const);
const knownHoldCauses = Object.freeze([
  "suppression",
  "manual",
  "archive",
  "mailbox_unusable",
  "mailbox_health",
  "replied_on_other_role",
  "reply_ownership_ambiguous",
] as const);

type KnownEnrollmentState = (typeof knownEnrollmentStates)[number];
type KnownHoldCause = (typeof knownHoldCauses)[number];
type KnownOrUnknown<T extends string> =
  | Readonly<{ kind: "known"; value: T }>
  | Readonly<{ kind: "unknown"; raw: string }>;

export type SendingMemberHold = Readonly<{
  reviewPending?: boolean;
  holdId: string;
  cause: KnownOrUnknown<KnownHoldCause>;
  appliedAt: string;
}>;
export type SendingMemberControl = Readonly<{
  transitionId: string;
  kind: KnownOrUnknown<"stop" | "resume">;
  cause: KnownOrUnknown<KnownHoldCause | "reply">;
  state: KnownOrUnknown<
    "pending" | "running" | "ambiguous" | "done" | "failed" | "superseded"
  >;
  failureCode: string | null;
  createdAt: string;
  settledAt: string | null;
  actorDisplayName: string | null;
}>;
export type SendingMemberReply = Readonly<{
  messageId: string;
  matchStatus: KnownOrUnknown<"matched" | "unmatched" | "manually_matched">;
  triageStatus: KnownOrUnknown<"unread" | "open" | "handled" | "manual">;
  handoffState: KnownOrUnknown<"pending" | "accepted" | "failed"> | null;
  classificationState?: KnownOrUnknown<ReplyClassificationState>;
  receivedAt: string;
}>;
/**
 * How Triage closed the enrollment's thread. Every stored outcome crosses; the
 * row decides which ones it describes.
 */
export type SendingMemberTriageOutcome = Readonly<{
  outcome: KnownOrUnknown<
    "submitted" | "declined" | "not_interested" | "dismissed"
  >;
  handledAt: string;
  reasonSummary: string | null;
  reasonSource: KnownOrUnknown<"chip" | "brain_item" | "text"> | null;
}>;
export type SendingMemberEnrollment = Readonly<{
  enrollmentId: string;
  state: KnownOrUnknown<KnownEnrollmentState>;
  createdAt: string;
  sendingInboxId: string | null;
  mailboxEmail: string | null;
  senderFirstName: string | null;
  senderLastName: string | null;
  candidateFirstName: string | null;
  campaignPaused: boolean;
  mailboxReleasable: boolean;
  stepPosition: number | null;
  stepCount: number | null;
  repliedOnOtherRoleTitle: string | null;
  reassignedFromEnrollmentId: string | null;
  successorEnrollmentId: string | null;
  activeHolds: readonly SendingMemberHold[];
  latestControl: SendingMemberControl | null;
  pendingAttribution: boolean;
  identityConflict: boolean;
  reply: SendingMemberReply | null;
  triageOutcome: SendingMemberTriageOutcome | null;
}>;
export type SendingMemberClientDelivery = Readonly<{
  submissionId: string;
  conversationId: string | null;
  status: SubmissionDeliveryStatus;
  holdReason: SubmissionDeliveryHoldReason | null;
  errorCode: string | null;
  companyName: string;
  postRequestedAt: string;
  postedAt: string | null;
  withdrawnAt: string | null;
}>;
export type SendingMemberFacetRow = CampaignMemberSendingSummaryRow &
  Readonly<{
    anyMailboxReleasable: boolean;
    campaignPaused: boolean;
    candidateFirstName: string | null;
    enrollment: SendingMemberEnrollment | null;
    /** Absent only on an older caller's schema-v1 projection. */
    clientDelivery?: SendingMemberClientDelivery | null;
  }>;
export type SendingMemberFacets = CampaignMemberSendingFacetRead &
  Readonly<{
    schemaVersion: 1 | 2;
    companyId: string;
    roleId: string;
    campaignId: string;
    observedAt: string;
    pageMembershipIds: readonly string[];
    members: readonly SendingMemberFacetRow[];
    summary: Readonly<{
      unmatchedReplyCount: number | null;
      pendingAttributionCount: number;
      pendingHandoffCount: number;
      identityConflictCount: number;
      notSendingReason: "all_mailboxes_halted" | "provider_disconnected" | null;
    }>;
  }>;
export type SendingMemberFacetsQuery = CampaignMembersFacetQuery &
  Readonly<{ pageMembershipIds: readonly string[] }>;
export type RoleContactCountsQuery = Readonly<{
  actorMemberId: string;
  actorAuthUserId: string;
  roleId: string;
}>;
export type RoleContactCounts = Readonly<{
  roleId: string;
  contactedCount: number;
  inSequenceCount: number;
}>;
export interface RoleContactCountsPort {
  loadRoleContactCounts(
    query: RoleContactCountsQuery,
  ): Promise<RoleContactCounts | null>;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}
function exact(value: Record<string, unknown>, keys: readonly string[]) {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}
function uuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}
function timestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}
function natural(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function nullable<T>(
  value: unknown,
  parse: (value: unknown) => T | null,
): T | null {
  return value === null ? null : parse(value);
}
function nullableUuid(value: unknown): string | null {
  return value === null ? null : uuid(value) ? value : null;
}
function enumValue<T extends string>(
  value: unknown,
  known: readonly T[],
): KnownOrUnknown<T> | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 100)
    return null;
  return known.some((item) => item === value)
    ? { kind: "known", value: value as T }
    : { kind: "unknown", raw: value };
}

export function parseSendingMemberFacetsQuery(
  input: unknown,
): SendingMemberFacetsQuery | null {
  const item = record(input);
  if (
    item === null ||
    !exact(item, [
      "actorMemberId",
      "actorAuthUserId",
      "campaignId",
      "pageMembershipIds",
    ]) ||
    !uuid(item.actorMemberId) ||
    !uuid(item.actorAuthUserId) ||
    !uuid(item.campaignId) ||
    !Array.isArray(item.pageMembershipIds) ||
    item.pageMembershipIds.length > 100 ||
    !item.pageMembershipIds.every(uuid) ||
    new Set(item.pageMembershipIds).size !== item.pageMembershipIds.length
  )
    return null;
  return Object.freeze({
    actorMemberId: item.actorMemberId,
    actorAuthUserId: item.actorAuthUserId,
    campaignId: item.campaignId,
    pageMembershipIds: Object.freeze([...item.pageMembershipIds]),
  });
}

export function parseRoleContactCountsQuery(
  input: unknown,
): RoleContactCountsQuery | null {
  const item = record(input);
  if (
    item === null ||
    !exact(item, ["actorMemberId", "actorAuthUserId", "roleId"]) ||
    !uuid(item.actorMemberId) ||
    !uuid(item.actorAuthUserId) ||
    !uuid(item.roleId)
  )
    return null;
  return Object.freeze({
    actorMemberId: item.actorMemberId,
    actorAuthUserId: item.actorAuthUserId,
    roleId: item.roleId,
  });
}

export function parseRoleContactCounts(
  value: unknown,
  query: RoleContactCountsQuery,
): RoleContactCounts | null {
  const item = record(value);
  return item !== null &&
    exact(item, ["outcome", "roleId", "contactedCount", "inSequenceCount"]) &&
    item.outcome === "loaded" &&
    item.roleId === query.roleId &&
    natural(item.contactedCount) &&
    natural(item.inSequenceCount)
    ? Object.freeze({
        roleId: query.roleId,
        contactedCount: item.contactedCount,
        inSequenceCount: item.inSequenceCount,
      })
    : null;
}

function parseHold(value: unknown): SendingMemberHold | null {
  const item = record(value);
  if (
    item === null ||
    !exact(item, [
      "holdId",
      "cause",
      "appliedAt",
      ...(Object.hasOwn(item, "reviewPending") ? ["reviewPending"] : []),
    ]) ||
    (Object.hasOwn(item, "reviewPending") &&
      (item.cause !== "reply_ownership_ambiguous" ||
        typeof item.reviewPending !== "boolean")) ||
    !uuid(item.holdId) ||
    !timestamp(item.appliedAt)
  )
    return null;
  const cause = enumValue(item.cause, knownHoldCauses);
  return cause === null
    ? null
    : Object.freeze({
        holdId: item.holdId,
        cause,
        appliedAt: item.appliedAt,
        ...(typeof item.reviewPending === "boolean"
          ? { reviewPending: item.reviewPending }
          : {}),
      });
}
function parseControl(value: unknown): SendingMemberControl | null {
  const item = record(value);
  if (
    item === null ||
    !exact(item, [
      "transitionId",
      "kind",
      "cause",
      "state",
      "failureCode",
      "createdAt",
      "settledAt",
      "actorDisplayName",
    ]) ||
    !uuid(item.transitionId) ||
    !timestamp(item.createdAt) ||
    (item.settledAt !== null && !timestamp(item.settledAt)) ||
    (item.actorDisplayName !== null &&
      (typeof item.actorDisplayName !== "string" ||
        item.actorDisplayName.length === 0)) ||
    (item.failureCode !== null &&
      (typeof item.failureCode !== "string" || item.failureCode.length > 64))
  )
    return null;
  const kind = enumValue(item.kind, ["stop", "resume"] as const);
  const cause = enumValue(item.cause, [...knownHoldCauses, "reply"] as const);
  const state = enumValue(item.state, [
    "pending",
    "running",
    "ambiguous",
    "done",
    "failed",
    "superseded",
  ] as const);
  return kind === null || cause === null || state === null
    ? null
    : Object.freeze({
        transitionId: item.transitionId,
        kind,
        cause,
        state,
        failureCode: item.failureCode as string | null,
        createdAt: item.createdAt,
        settledAt: item.settledAt as string | null,
        actorDisplayName: item.actorDisplayName as string | null,
      });
}
function parseReply(value: unknown): SendingMemberReply | null {
  const item = record(value);
  if (
    item === null ||
    !exact(item, [
      "messageId",
      "matchStatus",
      "triageStatus",
      "receivedAt",
      "handoffState",
      ...(Object.hasOwn(item, "classificationState")
        ? ["classificationState"]
        : []),
    ]) ||
    !uuid(item.messageId) ||
    !timestamp(item.receivedAt)
  )
    return null;
  const matchStatus = enumValue(item.matchStatus, [
    "matched",
    "unmatched",
    "manually_matched",
  ] as const);
  const triageStatus = enumValue(item.triageStatus, [
    "unread",
    "open",
    "handled",
    "manual",
  ] as const);
  const handoffState = nullable(item.handoffState, (state) =>
    enumValue(state, ["pending", "accepted", "failed"] as const),
  );
  const classificationState = Object.hasOwn(item, "classificationState")
    ? enumValue(item.classificationState, replyClassificationStates)
    : undefined;
  return matchStatus === null ||
    triageStatus === null ||
    (item.handoffState !== null && handoffState === null) ||
    classificationState === null
    ? null
    : Object.freeze({
        messageId: item.messageId,
        matchStatus,
        triageStatus,
        handoffState,
        ...(classificationState === undefined ? {} : { classificationState }),
        receivedAt: item.receivedAt,
      });
}
function parseTriageOutcome(value: unknown): SendingMemberTriageOutcome | null {
  const item = record(value);
  if (
    item === null ||
    !exact(item, ["outcome", "handledAt", "reasonSummary", "reasonSource"]) ||
    !timestamp(item.handledAt) ||
    (item.reasonSummary !== null &&
      (typeof item.reasonSummary !== "string" ||
        item.reasonSummary.length === 0)) ||
    (item.reasonSummary === null) !== (item.reasonSource === null)
  )
    return null;
  const outcome = enumValue(item.outcome, [
    "submitted",
    "declined",
    "not_interested",
    "dismissed",
  ] as const);
  const reasonSource = nullable(item.reasonSource, (source) =>
    enumValue(source, ["chip", "brain_item", "text"] as const),
  );
  return outcome === null ||
    (item.reasonSource !== null && reasonSource === null)
    ? null
    : Object.freeze({
        outcome,
        handledAt: item.handledAt,
        reasonSummary: item.reasonSummary as string | null,
        reasonSource,
      });
}
function parseEnrollment(value: unknown): SendingMemberEnrollment | null {
  const item = record(value);
  if (
    item === null ||
    !exact(item, [
      "enrollmentId",
      "state",
      "createdAt",
      "sendingInboxId",
      "mailboxEmail",
      "senderFirstName",
      "senderLastName",
      "candidateFirstName",
      "campaignPaused",
      "mailboxReleasable",
      "stepPosition",
      "stepCount",
      "repliedOnOtherRoleTitle",
      "reassignedFromEnrollmentId",
      "successorEnrollmentId",
      "activeHolds",
      "latestControl",
      "pendingAttribution",
      "identityConflict",
      "reply",
      "triageOutcome",
    ]) ||
    !uuid(item.enrollmentId) ||
    !timestamp(item.createdAt) ||
    (item.sendingInboxId !== null && !uuid(item.sendingInboxId)) ||
    (item.reassignedFromEnrollmentId !== null &&
      !uuid(item.reassignedFromEnrollmentId)) ||
    (item.successorEnrollmentId !== null &&
      !uuid(item.successorEnrollmentId)) ||
    ![
      item.mailboxEmail,
      item.senderFirstName,
      item.senderLastName,
      item.candidateFirstName,
      item.repliedOnOtherRoleTitle,
    ].every(
      (text) => text === null || (typeof text === "string" && text.length > 0),
    ) ||
    !Array.isArray(item.activeHolds) ||
    typeof item.pendingAttribution !== "boolean" ||
    typeof item.identityConflict !== "boolean" ||
    typeof item.campaignPaused !== "boolean" ||
    typeof item.mailboxReleasable !== "boolean" ||
    (item.stepPosition !== null && !natural(item.stepPosition)) ||
    (item.stepCount !== null && !natural(item.stepCount))
  )
    return null;
  const state = enumValue(item.state, knownEnrollmentStates);
  const holds = item.activeHolds.map(parseHold);
  const latestControl = nullable(item.latestControl, parseControl);
  const reply = nullable(item.reply, parseReply);
  const triageOutcome = nullable(item.triageOutcome, parseTriageOutcome);
  if (
    state === null ||
    holds.some((hold) => hold === null) ||
    (item.latestControl !== null && latestControl === null) ||
    (item.reply !== null && reply === null) ||
    (item.triageOutcome !== null && triageOutcome === null)
  )
    return null;
  return Object.freeze({
    enrollmentId: item.enrollmentId,
    state,
    createdAt: item.createdAt,
    sendingInboxId: nullableUuid(item.sendingInboxId),
    mailboxEmail: item.mailboxEmail as string | null,
    senderFirstName: item.senderFirstName as string | null,
    senderLastName: item.senderLastName as string | null,
    candidateFirstName: item.candidateFirstName as string | null,
    campaignPaused: item.campaignPaused,
    mailboxReleasable: item.mailboxReleasable,
    stepPosition: item.stepPosition as number | null,
    stepCount: item.stepCount as number | null,
    repliedOnOtherRoleTitle: item.repliedOnOtherRoleTitle as string | null,
    reassignedFromEnrollmentId: nullableUuid(item.reassignedFromEnrollmentId),
    successorEnrollmentId: nullableUuid(item.successorEnrollmentId),
    activeHolds: Object.freeze(holds as SendingMemberHold[]),
    latestControl,
    pendingAttribution: item.pendingAttribution,
    identityConflict: item.identityConflict,
    reply,
    triageOutcome,
  });
}

function parseClientDelivery(
  value: unknown,
): SendingMemberClientDelivery | null {
  const row = record(value);
  if (
    row === null ||
    !exact(row, [
      "submissionId",
      "conversationId",
      "status",
      "holdReason",
      "errorCode",
      "companyName",
      "postRequestedAt",
      "postedAt",
      "withdrawnAt",
    ]) ||
    !uuid(row.submissionId) ||
    (row.conversationId !== null && !uuid(row.conversationId)) ||
    typeof row.companyName !== "string" ||
    row.companyName.trim() === "" ||
    row.companyName.length > 400 ||
    !timestamp(row.postRequestedAt) ||
    (row.postedAt !== null && !timestamp(row.postedAt)) ||
    (row.withdrawnAt !== null && !timestamp(row.withdrawnAt)) ||
    (row.errorCode !== null &&
      (typeof row.errorCode !== "string" ||
        !/^[a-z][a-z0-9_]{0,63}$/u.test(row.errorCode))) ||
    (row.holdReason !== null &&
      row.holdReason !== "no_channel" &&
      row.holdReason !== "channel_unhealthy" &&
      row.holdReason !== "gate_off")
  )
    return null;
  const status = parseSubmissionDeliveryStatus(row.status);
  return status === null
    ? null
    : Object.freeze({
        submissionId: row.submissionId,
        conversationId: row.conversationId,
        status,
        holdReason: row.holdReason,
        errorCode: row.errorCode,
        companyName: row.companyName,
        postRequestedAt: row.postRequestedAt,
        postedAt: row.postedAt,
        withdrawnAt: row.withdrawnAt,
      });
}

function parseSummaryMember(
  value: unknown,
): CampaignMemberSendingSummaryRow | null {
  const row = record(value);
  if (
    row === null ||
    !exact(row, ["membershipId", "baseStatus", "summary"]) ||
    !uuid(row.membershipId) ||
    !isCampaignMembershipStatus(row.baseStatus)
  )
    return null;
  if (
    row.summary !== null &&
    projectCampaignMemberBucket({
      member: { status: row.baseStatus, blockedReason: null },
      campaignStatus: "launched",
      enrichment: null,
      sending: row.summary,
    }).refinement !== "available"
  )
    return null;
  return Object.freeze({
    membershipId: row.membershipId,
    baseStatus: row.baseStatus,
    summary: row.summary as CampaignMemberSendingSummaryRow["summary"],
  });
}

export function parseSendingMemberFacets(
  value: unknown,
  query: SendingMemberFacetsQuery,
): SendingMemberFacets | null {
  const item = record(value);
  if (
    item === null ||
    !exact(item, [
      "outcome",
      "schemaVersion",
      "companyId",
      "roleId",
      "campaignId",
      "observedAt",
      "pageMembershipIds",
      "members",
      ...(Object.hasOwn(item, "summaryMembers") ? ["summaryMembers"] : []),
      "summary",
    ]) ||
    item.outcome !== "loaded" ||
    (item.schemaVersion !== 1 && item.schemaVersion !== 2) ||
    !uuid(item.companyId) ||
    !uuid(item.roleId) ||
    item.campaignId !== query.campaignId ||
    !timestamp(item.observedAt) ||
    !Array.isArray(item.pageMembershipIds) ||
    item.pageMembershipIds.length !== query.pageMembershipIds.length ||
    !item.pageMembershipIds.every(
      (id, index) => id === query.pageMembershipIds[index],
    ) ||
    !Array.isArray(item.members)
  )
    return null;
  if (
    Object.hasOwn(item, "summaryMembers") &&
    !Array.isArray(item.summaryMembers)
  )
    return null;
  const summaryMembers: CampaignMemberSendingSummaryRow[] = [];
  for (const raw of Array.isArray(item.summaryMembers)
    ? item.summaryMembers
    : []) {
    const member = parseSummaryMember(raw);
    if (member === null) return null;
    summaryMembers.push(member);
  }
  const summaries = new Map(
    summaryMembers.map((member) => [member.membershipId, member]),
  );
  if (summaries.size !== summaryMembers.length) return null;
  const members: SendingMemberFacetRow[] = [];
  for (const raw of item.members) {
    const row = record(raw);
    if (
      row === null ||
      !exact(row, [
        "membershipId",
        "baseStatus",
        "campaignPaused",
        "candidateFirstName",
        "anyMailboxReleasable",
        "summary",
        "enrollment",
        ...(item.schemaVersion === 2 ? ["clientDelivery"] : []),
      ]) ||
      !uuid(row.membershipId) ||
      typeof row.campaignPaused !== "boolean" ||
      typeof row.anyMailboxReleasable !== "boolean" ||
      (row.candidateFirstName !== null &&
        (typeof row.candidateFirstName !== "string" ||
          row.candidateFirstName.length === 0)) ||
      ![
        "pending_enrichment",
        "email_eligible",
        "linkedin_only",
        "blocked",
        "enrolled",
        "completed",
      ].includes(String(row.baseStatus))
    )
      return null;
    let summary: CampaignMemberSendingSummaryRow["summary"] = null;
    if (row.summary !== null) {
      const projection = record(row.summary);
      if (
        projection === null ||
        !exact(projection, ["baseStatus", "bucket"]) ||
        projection.baseStatus !== row.baseStatus ||
        !["email_eligible", "enrolled", "completed"].includes(
          String(projection.baseStatus),
        ) ||
        ![
          "queued",
          "in_sequence",
          "replied",
          "no_response",
          "stopped",
        ].includes(String(projection.bucket))
      )
        return null;
      summary = projection as CampaignMemberSendingSummaryRow["summary"];
    }
    const fullSummary = summaries.get(row.membershipId);
    if (
      Object.hasOwn(item, "summaryMembers") &&
      (fullSummary === undefined ||
        fullSummary.baseStatus !== row.baseStatus ||
        fullSummary.summary?.bucket !== summary?.bucket)
    )
      return null;
    const enrollment = nullable(row.enrollment, parseEnrollment);
    if (row.enrollment !== null && enrollment === null) return null;
    const clientDelivery =
      item.schemaVersion === 1 || row.clientDelivery === null
        ? null
        : parseClientDelivery(row.clientDelivery);
    if (
      item.schemaVersion === 2 &&
      row.clientDelivery !== null &&
      clientDelivery === null
    )
      return null;
    members.push(
      Object.freeze({
        membershipId: row.membershipId,
        baseStatus: row.baseStatus as SendingMemberFacetRow["baseStatus"],
        campaignPaused: row.campaignPaused,
        candidateFirstName: row.candidateFirstName as string | null,
        anyMailboxReleasable: row.anyMailboxReleasable,
        summary,
        enrollment,
        clientDelivery,
      }),
    );
  }
  if (
    new Set(members.map((member) => member.membershipId)).size !==
    members.length
  )
    return null;
  const summary = record(item.summary);
  if (
    summary === null ||
    !exact(summary, [
      "unmatchedReplyCount",
      "pendingAttributionCount",
      "pendingHandoffCount",
      "identityConflictCount",
      "notSendingReason",
    ]) ||
    (summary.unmatchedReplyCount !== null &&
      !natural(summary.unmatchedReplyCount)) ||
    !natural(summary.pendingAttributionCount) ||
    !natural(summary.pendingHandoffCount) ||
    !natural(summary.identityConflictCount) ||
    ![null, "all_mailboxes_halted", "provider_disconnected"].includes(
      summary.notSendingReason as string | null,
    )
  )
    return null;
  return Object.freeze({
    schemaVersion: item.schemaVersion,
    companyId: item.companyId,
    roleId: item.roleId,
    campaignId: query.campaignId,
    observedAt: item.observedAt,
    pageMembershipIds: Object.freeze([...query.pageMembershipIds]),
    members: Object.freeze(members),
    ...(Object.hasOwn(item, "summaryMembers")
      ? { summaryMembers: Object.freeze(summaryMembers) }
      : {}),
    summary: Object.freeze({
      unmatchedReplyCount: summary.unmatchedReplyCount as number | null,
      pendingAttributionCount: summary.pendingAttributionCount,
      pendingHandoffCount: summary.pendingHandoffCount,
      identityConflictCount: summary.identityConflictCount,
      notSendingReason: summary.notSendingReason as
        "all_mailboxes_halted" | "provider_disconnected" | null,
    }),
  });
}
