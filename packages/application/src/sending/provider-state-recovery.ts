import type { ProviderCallContext } from "../outreach-ports.ts";
import type {
  SendingCampaignPort,
  SendingCampaignSnapshot,
  SendingLeadSnapshot,
} from "../sending-campaign-port.ts";

export type ProviderCampaignRecoveryCandidate = Readonly<{
  providerCampaignId: string;
  providerConnectionId: string;
  providerExternalId: string;
}>;

export type SuppressedLeadRecoveryCandidate = Readonly<{
  leadEmail: string;
  providerCampaignId: string;
  providerConnectionId: string;
  providerExternalId: string;
  sequenceEnrollmentId: string;
}>;

export interface SendingProviderStateRecoveryStore {
  readonly reconcileSequenceCompletions: (limit: number) => Promise<number>;
  readonly listProviderCampaignRecoveryCandidates: (
    limit: number,
  ) => Promise<readonly ProviderCampaignRecoveryCandidate[]>;
  readonly recordProviderCampaignRecovery: (
    input: Readonly<{
      correlationId: string;
      now: Date;
      outcome: "missing" | "observed" | "unavailable";
      providerCampaignId: string;
      providerExternalId: string;
      snapshot: SendingCampaignSnapshot | null;
    }>,
  ) => Promise<
    Readonly<{
      heldEnrollments: number;
      outcome:
        | "deferred"
        | "drift_paused"
        | "missing_held"
        | "not_found"
        | "observed"
        | "stale";
      transitionId: string | null;
    }>
  >;
  readonly listSuppressedLeadRecoveryCandidates: (
    limit: number,
  ) => Promise<readonly SuppressedLeadRecoveryCandidate[]>;
  readonly recordSuppressedLeadRecovery: (
    input: Readonly<{
      correlationId: string;
      now: Date;
      observedState: SendingLeadSnapshot["status"] | "absent" | "unavailable";
      providerCampaignId: string;
      providerLeadId: string | null;
      sequenceEnrollmentId: string;
    }>,
  ) => Promise<
    Readonly<{
      outcome: "deferred" | "observed_safe" | "stale" | "stop_queued";
      transitionId: string | null;
    }>
  >;
}

type RecoveryProvider = Pick<SendingCampaignPort, "listLeads" | "readCampaign">;

export type SendingProviderStateRecoverySummary = Readonly<{
  campaignDrifts: number;
  campaignsExamined: number;
  campaignsMissing: number;
  sequencesCompleted: number;
  leadGroupsExamined: number;
  leadsExamined: number;
  retries: number;
  stopsQueued: number;
}>;

const campaignLimit = 50;
const leadLimit = 200;
const maximumLeadPages = 10;

function context(
  providerConnectionId: string,
  correlationId: string,
  deadline: Date,
  now: Date,
): ProviderCallContext {
  const perCallDeadline = new Date(
    Math.min(deadline.valueOf(), now.valueOf() + 10_000),
  );
  return Object.freeze({
    correlationId,
    deadline: perCallDeadline,
    idempotencyKey: correlationId,
    providerConnectionId,
    reconciliationTag: correlationId,
  });
}

function groupSuppressedLeads(
  candidates: readonly SuppressedLeadRecoveryCandidate[],
) {
  const groups = new Map<
    string,
    { candidates: SuppressedLeadRecoveryCandidate[]; key: string }
  >();
  for (const candidate of candidates) {
    const key = JSON.stringify([
      candidate.providerConnectionId,
      candidate.providerCampaignId,
      candidate.providerExternalId,
    ]);
    const group = groups.get(key) ?? { candidates: [], key };
    group.candidates.push(candidate);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/**
 * Read-only provider discovery followed by narrow durable database commands.
 * A provider failure records no false absence. Definite HTTP 404 is the only
 * read result treated as a missing campaign; every other failure stays retryable.
 */
export async function recoverSendingProviderState(
  ports: Readonly<{
    provider: RecoveryProvider | null;
    store: SendingProviderStateRecoveryStore;
  }>,
  input: Readonly<{
    deadline: Date;
    now: () => Date;
    token: () => string;
  }>,
): Promise<SendingProviderStateRecoverySummary> {
  let campaignDrifts = 0;
  let campaignsExamined = 0;
  let campaignsMissing = 0;
  let leadGroupsExamined = 0;
  let leadsExamined = 0;
  let retries = 0;
  let stopsQueued = 0;
  const sequencesCompleted =
    input.now().valueOf() < input.deadline.valueOf()
      ? await ports.store.reconcileSequenceCompletions(100)
      : 0;
  if (ports.provider === null) {
    return Object.freeze({
      campaignDrifts,
      campaignsExamined,
      campaignsMissing,
      sequencesCompleted,
      leadGroupsExamined,
      leadsExamined,
      retries,
      stopsQueued,
    });
  }

  const campaigns =
    await ports.store.listProviderCampaignRecoveryCandidates(campaignLimit);
  for (const candidate of campaigns) {
    if (input.now().valueOf() >= input.deadline.valueOf()) break;
    campaignsExamined += 1;
    const correlationId = input.token();
    const readback = await ports.provider.readCampaign(
      candidate.providerExternalId,
      context(
        candidate.providerConnectionId,
        correlationId,
        input.deadline,
        input.now(),
      ),
    );
    if (
      readback.outcome !== "accepted" &&
      !(
        readback.outcome === "rejected" &&
        readback.errorCode === "provider_http_404"
      )
    ) {
      retries += 1;
      await ports.store.recordProviderCampaignRecovery({
        correlationId,
        now: input.now(),
        outcome: "unavailable",
        providerCampaignId: candidate.providerCampaignId,
        providerExternalId: candidate.providerExternalId,
        snapshot: null,
      });
      continue;
    }
    const recorded = await ports.store.recordProviderCampaignRecovery({
      correlationId,
      now: input.now(),
      outcome: readback.outcome === "accepted" ? "observed" : "missing",
      providerCampaignId: candidate.providerCampaignId,
      providerExternalId: candidate.providerExternalId,
      snapshot: readback.outcome === "accepted" ? readback.value : null,
    });
    if (recorded.outcome === "drift_paused") campaignDrifts += 1;
    if (recorded.outcome === "missing_held") campaignsMissing += 1;
  }

  const suppressed =
    await ports.store.listSuppressedLeadRecoveryCandidates(leadLimit);
  for (const group of groupSuppressedLeads(suppressed)) {
    if (input.now().valueOf() >= input.deadline.valueOf()) break;
    const [first] = group.candidates;
    if (first === undefined) continue;
    leadGroupsExamined += 1;
    let cursor: string | null = null;
    const previousCursors: string[] = [];
    const observedByEmail = new Map<string, SendingLeadSnapshot>();
    const observedByEnrollment = new Map<string, SendingLeadSnapshot>();
    const requestedEmails = [
      ...new Set(
        group.candidates.map(({ leadEmail }) => leadEmail.toLowerCase()),
      ),
    ];
    let complete = false;
    let invalidScope = false;
    for (let pageNumber = 0; pageNumber < maximumLeadPages; pageNumber += 1) {
      const correlationId = input.token();
      const page = await ports.provider.listLeads(
        {
          campaignId: first.providerExternalId,
          cursor,
          emails: requestedEmails,
          limit: Math.min(100, requestedEmails.length),
          previousCursors,
        },
        context(
          first.providerConnectionId,
          correlationId,
          input.deadline,
          input.now(),
        ),
      );
      if (page.outcome !== "accepted") {
        retries += 1;
        break;
      }
      for (const lead of page.value.items) {
        if (
          lead.campaignId !== null &&
          lead.campaignId !== first.providerExternalId
        ) {
          invalidScope = true;
          continue;
        }
        if (lead.email !== null)
          observedByEmail.set(lead.email.toLowerCase(), lead);
        if (lead.enrollmentId !== null)
          observedByEnrollment.set(lead.enrollmentId, lead);
      }
      if (invalidScope) {
        retries += 1;
        break;
      }
      if (page.value.pagination === "exhausted") {
        complete = true;
        break;
      }
      if (
        page.value.nextCursor === null ||
        page.value.nextCursor === cursor ||
        previousCursors.includes(page.value.nextCursor)
      ) {
        retries += 1;
        break;
      }
      if (cursor !== null) previousCursors.push(cursor);
      cursor = page.value.nextCursor;
    }
    if (!complete) {
      for (const candidate of group.candidates) {
        await ports.store.recordSuppressedLeadRecovery({
          correlationId: input.token(),
          now: input.now(),
          observedState: "unavailable",
          providerCampaignId: candidate.providerCampaignId,
          providerLeadId: null,
          sequenceEnrollmentId: candidate.sequenceEnrollmentId,
        });
      }
      continue;
    }

    for (const candidate of group.candidates) {
      const lead =
        observedByEnrollment.get(candidate.sequenceEnrollmentId) ??
        observedByEmail.get(candidate.leadEmail.toLowerCase()) ??
        null;
      const recorded = await ports.store.recordSuppressedLeadRecovery({
        correlationId: input.token(),
        now: input.now(),
        observedState: lead?.status ?? "absent",
        providerCampaignId: candidate.providerCampaignId,
        providerLeadId: lead?.id ?? null,
        sequenceEnrollmentId: candidate.sequenceEnrollmentId,
      });
      leadsExamined += 1;
      if (recorded.outcome === "stop_queued") stopsQueued += 1;
    }
  }

  return Object.freeze({
    campaignDrifts,
    campaignsExamined,
    campaignsMissing,
    sequencesCompleted,
    leadGroupsExamined,
    leadsExamined,
    retries,
    stopsQueued,
  });
}
