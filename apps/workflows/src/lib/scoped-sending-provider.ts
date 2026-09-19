import { createHash } from "node:crypto";
import type {
  ProviderCallContext,
  SendingCampaignPort,
  SendingCampaignResult,
  SendingLeadSnapshot,
  SendingPage,
} from "@provena/application";

export type ScopedProviderScope =
  | Readonly<{
      outcome: "ready";
      grantId: string;
      campaignId: string;
      providerCampaignId: string;
      sendingInboxId: string;
      providerConnectionId: string;
      sourceVersionId: string;
      payloadSha256: string;
      externalCampaignId: string | null;
      mailboxEmail: string;
      members: readonly Readonly<{
        campaignMembershipId: string;
        contactMethodId: string;
        contactValue: string;
        enrollmentId: string | null;
        externalLeadId: string | null;
      }>[];
    }>
  | Readonly<{ outcome: "unavailable" }>;
export interface ScopedProviderScopeStore {
  recordScopedSendingFailure(
    input: Readonly<{
      grantId: string;
      providerCredentialSha256: string;
      correlationId: string;
    }>,
  ): Promise<"recorded" | "replayed" | "unavailable">;
  loadScopedSendingProviderScope(
    input: Readonly<{ grantId: string; providerCredentialSha256: string }>,
  ): Promise<ScopedProviderScope>;
}
const refused = () => ({
  outcome: "not_dispatched" as const,
  reasonCode: "scoped_provider_scope_unavailable",
});
/** Reads never infer absence from a partial listing; at most three pages per
 * owned inventory. Any failure/429 returns to durable worker scheduling and is
 * never retried here. This uses no account-wide enumeration or mutation. */
async function inventory<T extends { id: string }>(
  read: (request: {
    cursor: string | null;
    previousCursors: readonly string[];
    limit: number;
  }) => Promise<SendingCampaignResult<SendingPage<T>>>,
): Promise<readonly T[] | null> {
  const rows: T[] = [];
  const seen = new Set<string>();
  const cursors: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 3; page++) {
    const result = await read({ cursor, previousCursors: cursors, limit: 100 });
    if (result.outcome !== "accepted") return null;
    for (const row of result.value.items) {
      if (!row.id || seen.has(row.id)) return null;
      seen.add(row.id);
      rows.push(row);
    }
    if (result.value.pagination === "exhausted")
      return result.value.nextCursor === null ? rows : null;
    const next = result.value.nextCursor;
    if (!next || cursors.includes(next) || next === cursor) return null;
    if (cursor !== null) cursors.push(cursor);
    cursor = next;
  }
  return null;
}
export function bindScopedSendingProvider(
  provider: SendingCampaignPort,
  input: Readonly<{
    grantId: string;
    providerCredentialSha256: string;
    store: ScopedProviderScopeStore;
    now?: () => number;
    positiveEnabled?: boolean;
  }>,
): SendingCampaignPort {
  const now = input.now ?? Date.now;
  const acceptedCreates = new Map<string, string>();
  const scope = async (context: ProviderCallContext) => {
    if (input.positiveEnabled === false) return null;
    const value = await input.store.loadScopedSendingProviderScope(input);
    return value.outcome === "ready" &&
      value.grantId === input.grantId &&
      value.providerConnectionId === context.providerConnectionId &&
      value.members.length >= 1 &&
      value.members.length <= 3 &&
      now() < context.deadline.getTime()
      ? value
      : null;
  };
  const unsafe = async (context: ProviderCallContext) => {
    const result = await input.store.recordScopedSendingFailure({
      grantId: input.grantId,
      providerCredentialSha256: input.providerCredentialSha256,
      correlationId: context.correlationId,
    });
    if (result !== "recorded" && result !== "replayed")
      throw new Error("scoped_sending_cleanup_unavailable");
    return refused();
  };
  const exactCopy = (
    value: Extract<ScopedProviderScope, { outcome: "ready" }>,
    copy: Parameters<SendingCampaignPort["createCampaign"]>[0]["copy"],
  ) =>
    copy.sourceVersionId === value.sourceVersionId &&
    copy.payloadSha256 === value.payloadSha256 &&
    createHash("sha256")
      .update(JSON.stringify(copy.sequences))
      .digest("hex") === value.payloadSha256 &&
    copy.senderSnapshot.inboxId === value.sendingInboxId &&
    copy.sourceSteps.length === 3 &&
    copy.sequences.length === 1 &&
    copy.sequences[0]?.steps.length === 3;
  return Object.freeze<SendingCampaignPort>({
    ...provider,
    async createCampaign(request, context) {
      const value = await scope(context);
      if (
        value === null ||
        value.externalCampaignId !== null ||
        request.name !==
          `provena:${value.campaignId}:${value.sendingInboxId}` ||
        request.mailboxEmail.toLowerCase() !==
          value.mailboxEmail.toLowerCase() ||
        !exactCopy(value, request.copy)
      )
        return refused();
      const result = await provider.createCampaign(request, context);
      // Only permits the shipping launcher's same-attempt safe-switch reassert
      // before its atomic settlement binds the external ID. It never authorizes
      // another create, activation, add, or a later process's mutation.
      if (result.outcome === "accepted")
        acceptedCreates.set(context.idempotencyKey, result.value.id);
      return result;
    },
    async updateCampaignSequence(request, context) {
      const value = await scope(context);
      return value === null ||
        (request.campaignId !== value.externalCampaignId &&
          !(
            value.externalCampaignId === null &&
            acceptedCreates.get(context.idempotencyKey) === request.campaignId
          )) ||
        !exactCopy(value, request.copy)
        ? refused()
        : provider.updateCampaignSequence(request, context);
    },
    async configureCampaignDay(request, context) {
      const value = await scope(context);
      return value === null || request.campaignId !== value.externalCampaignId
        ? refused()
        : provider.configureCampaignDay(request, context);
    },
    async addLeads(request, context, boundary) {
      const value = await scope(context);
      if (
        value === null ||
        request.campaignId !== value.externalCampaignId ||
        request.leads.length < 1 ||
        request.leads.length > value.members.length ||
        new Set(request.leads.map((l) => l.enrollmentId)).size !==
          request.leads.length ||
        request.leads.some(
          (lead) =>
            !value.members.some(
              (member) =>
                member.enrollmentId === lead.enrollmentId &&
                member.contactValue === lead.email.toLowerCase() &&
                member.externalLeadId === null,
            ),
        )
      )
        return refused();
      if (boundary === undefined) return refused();
      return provider.addLeads(request, context, async () => {
        const marked = await boundary();
        if (marked.outcome !== "marked") return marked;
        // Marking can wait on database locks. Re-read the grant after that wait,
        // at the adapter's last boundary before it enters provider transport.
        const fresh = await scope(context);
        if (fresh === null)
          return {
            outcome: "not_started",
            reasonCode: "scoped_provider_scope_unavailable",
          };
        if (JSON.stringify(fresh) !== JSON.stringify(value)) {
          await unsafe(context);
          return {
            outcome: "not_started",
            reasonCode: "scoped_provider_scope_changed",
          };
        }
        return marked;
      });
    },
    async activateCampaign(campaignId, context) {
      const value = await scope(context);
      if (
        value === null ||
        campaignId !== value.externalCampaignId ||
        provider.listCampaignLeads === undefined ||
        provider.listCampaignSubsequences === undefined
      )
        return refused();
      const current = await provider.readCampaign(campaignId, context);
      if (
        current.outcome !== "accepted" ||
        current.value.id !== campaignId ||
        current.value.name !==
          `provena:${value.campaignId}:${value.sendingInboxId}` ||
        current.value.evergreen !== false ||
        current.value.sequences === null ||
        createHash("sha256")
          .update(JSON.stringify(current.value.sequences))
          .digest("hex") !== value.payloadSha256 ||
        current.value.mailboxEmails?.length !== 1 ||
        current.value.mailboxEmails[0]?.toLowerCase() !==
          value.mailboxEmail.toLowerCase()
      )
        return unsafe(context);
      const children = await inventory((page) =>
        provider.listCampaignSubsequences!({ ...page, campaignId }, context),
      );
      if (children === null || children.length !== 0) return unsafe(context);
      const leads = await inventory<SendingLeadSnapshot>((page) =>
        provider.listCampaignLeads!({ ...page, campaignId }, context),
      );
      if (
        leads === null ||
        value.members.some(
          (member) =>
            member.enrollmentId !== null && member.externalLeadId === null,
        ) ||
        leads.length !==
          value.members.filter((member) => member.externalLeadId !== null)
            .length ||
        leads.some(
          (lead) =>
            lead.campaignId !== campaignId ||
            lead.status === "unknown" ||
            !value.members.some(
              (member) =>
                member.externalLeadId === lead.id &&
                member.enrollmentId === lead.enrollmentId &&
                member.contactValue === lead.email?.toLowerCase(),
            ),
        )
      )
        return unsafe(context);
      // A revoke/contact/copy change committed while provider inventory awaited
      // must not inherit the earlier scope. Compare exact private bindings again.
      const fresh = await scope(context);
      if (fresh === null) return refused();
      if (JSON.stringify(fresh) !== JSON.stringify(value))
        return unsafe(context);
      // Do not let bounded inventory reads extend the protected admission/lease.
      return now() >= context.deadline.getTime()
        ? refused()
        : provider.activateCampaign(campaignId, context);
    },
    async resumeLead() {
      return refused();
    },
  });
}
