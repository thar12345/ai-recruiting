import type {
  SendingCampaignMethod,
  SendingCampaignPort,
  SendingCampaignResult,
  SendingDispatchBoundary,
  SendingLeadAddReceipt,
  SendingLeadInput,
  SendingLeadSnapshot,
  SendingPage,
} from "../../src/sending-campaign-port.ts";

/**
 * A `SendingCampaignPort` that can be interrupted at a real point in a call
 * rather than asked to return an error.
 *
 * The distinction this fake exists for: a test that models "crashed before the
 * HTTP" by making the adapter reject proves nothing, because a rejection is
 * also what a request that reached the provider and lost its response looks
 * like. So the fake records two different things. `entries` is appended the
 * moment a method is entered, before any behaviour is consulted, and proves the
 * orchestration reached the call site. `dispatches` is appended only when the
 * scripted behaviour says the request left, and is the only evidence that a
 * provider was actually touched.
 *
 * A test asserting a negative therefore asserts both halves: the path was
 * entered, and no dispatch was produced. Asserting only the second passes
 * whether or not the orchestration ran at all.
 */

export type FakeSendingEntry = Readonly<{
  method: SendingCampaignMethod;
  campaignId: string | null;
  /** Frozen enrollment identifiers for an add; addresses for a listing. */
  subjects: readonly string[];
  correlationId: string;
  idempotencyKey: string;
}>;

export type FakeSendingBehaviour<T> =
  | Readonly<{
      /**
       * The request never left. Nothing was dispatched and no provider state
       * can have changed, which is the only case a caller may treat as a
       * proven non-dispatch.
       */
      interrupt: "before_request";
      errorCode?: string;
    }>
  | Readonly<{
      /**
       * The request left and the response was lost. Indistinguishable from a
       * success to everything downstream; a caller that treats this as a
       * non-dispatch is the double-add bug.
       */
      interrupt: "after_request";
      errorCode?: string;
    }>
  | Readonly<{ interrupt: null; result: SendingCampaignResult<T> }>;

export type FakeSendingScript = Readonly<{
  addLeads?: readonly FakeSendingBehaviour<SendingLeadAddReceipt>[];
  listLeads?: readonly FakeSendingBehaviour<SendingPage<SendingLeadSnapshot>>[];
  stopLead?: readonly FakeSendingBehaviour<Readonly<{ acknowledged: true }>>[];
  /**
   * Runs after the dispatch is recorded and before the outcome is produced, so
   * a test can commit suppression, expire a lease or start a second worker at
   * the one instant the request is genuinely in flight. This is the real
   * interleaving; a hook that ran before or after the call would not be one.
   */
  duringRequest?: (entry: FakeSendingEntry) => void | Promise<void>;
}>;

export type FakeSendingCampaign = Readonly<{
  port: SendingCampaignPort;
  /** Every call site the orchestration reached, in order. */
  entries: readonly FakeSendingEntry[];
  /** Only the calls whose request left for the provider, in order. */
  dispatches: readonly FakeSendingEntry[];
  callsTo: (method: SendingCampaignMethod) => readonly FakeSendingEntry[];
  dispatchesTo: (method: SendingCampaignMethod) => readonly FakeSendingEntry[];
}>;

export class FakeSendingCallError extends Error {
  constructor(
    readonly errorCode: string,
    readonly dispatched: boolean,
  ) {
    super(errorCode);
    this.name = "FakeSendingCallError";
  }
}

export function acceptedAdd(
  requested: number,
  created: readonly Readonly<{
    id: string;
    email: string;
    index: number;
  }>[] = [],
): SendingCampaignResult<SendingLeadAddReceipt> {
  return {
    outcome: "accepted",
    value: { requested, uploaded: requested, skipped: 0, created },
  };
}

export function leadPage(
  items: readonly SendingLeadSnapshot[],
  pagination: "more" | "exhausted" = "exhausted",
): SendingCampaignResult<SendingPage<SendingLeadSnapshot>> {
  return {
    outcome: "accepted",
    value: {
      items,
      nextCursor: pagination === "more" ? "cursor-next" : null,
      pagination,
    },
  };
}

export function leadSnapshot(
  overrides: Partial<SendingLeadSnapshot> &
    Readonly<{ enrollmentId: string; email: string }>,
): SendingLeadSnapshot {
  return {
    id: `provider-lead-${overrides.enrollmentId}`,
    campaignId: "provider-campaign-one",
    rawStatus: 1,
    status: "active",
    replyCount: 0,
    interestStatus: null,
    lastStep: null,
    ...overrides,
  };
}

export function createFakeSendingCampaign(
  script: FakeSendingScript = {},
): FakeSendingCampaign {
  const entries: FakeSendingEntry[] = [];
  const dispatches: FakeSendingEntry[] = [];
  const consumed = new Map<string, number>();

  function next<T>(
    method: SendingCampaignMethod,
    behaviours: readonly FakeSendingBehaviour<T>[] | undefined,
  ): FakeSendingBehaviour<T> {
    const index = consumed.get(method) ?? 0;
    consumed.set(method, index + 1);
    const behaviour = behaviours?.[index];
    if (behaviour === undefined)
      throw new Error(
        `Fake sending campaign has no scripted ${method} call at index ${index}`,
      );
    return behaviour;
  }

  async function perform<T>(
    entry: FakeSendingEntry,
    behaviours: readonly FakeSendingBehaviour<T>[] | undefined,
    dispatchBoundary?: SendingDispatchBoundary,
  ): Promise<SendingCampaignResult<T>> {
    entries.push(entry);
    const behaviour = next(entry.method, behaviours);
    if (behaviour.interrupt === "before_request")
      return {
        outcome: "not_dispatched",
        reasonCode: behaviour.errorCode ?? "transport_failed_before_request",
      };
    if (dispatchBoundary !== undefined) {
      const boundary = await dispatchBoundary();
      if (boundary.outcome !== "marked")
        return {
          outcome: "not_dispatched",
          reasonCode:
            boundary.outcome === "not_started"
              ? boundary.reasonCode
              : "dispatch_boundary_invalid",
        };
    }
    // Past this line the request has left. Everything after it — the hook, the
    // lost response, the returned outcome — happens with the provider already
    // touched, which is what makes the ambiguous case ambiguous.
    dispatches.push(entry);
    await script.duringRequest?.(entry);
    if (behaviour.interrupt === "after_request")
      throw new FakeSendingCallError(
        behaviour.errorCode ?? "response_lost_after_request",
        true,
      );
    return behaviour.result;
  }

  // Rejects rather than throwing synchronously: every port method returns a
  // promise, and a fake that throws where the real adapter would reject lets a
  // caller's missing await pass here and fail in production.
  function unscripted(method: SendingCampaignMethod): () => Promise<never> {
    return () =>
      Promise.reject(
        new Error(`Fake sending campaign does not script ${method}`),
      );
  }

  const port = {
    provider: "instantly",
    addLeads: (
      input: Readonly<{
        campaignId: string;
        leads: readonly SendingLeadInput[];
      }>,
      context: Readonly<{ correlationId: string; idempotencyKey: string }>,
      dispatchBoundary: SendingDispatchBoundary,
    ) => {
      if (typeof dispatchBoundary !== "function")
        return Promise.resolve({
          outcome: "not_dispatched" as const,
          reasonCode: "dispatch_boundary_required",
        });
      return perform(
        {
          method: "addLeads",
          campaignId: input.campaignId,
          subjects: input.leads.map((lead) => lead.enrollmentId),
          correlationId: context.correlationId,
          idempotencyKey: context.idempotencyKey,
        },
        script.addLeads,
        dispatchBoundary,
      );
    },
    listLeads: (
      request: Readonly<{ campaignId: string; emails: readonly string[] }>,
      context: Readonly<{ correlationId: string; idempotencyKey: string }>,
    ) =>
      perform(
        {
          method: "listLeads",
          campaignId: request.campaignId,
          subjects: request.emails,
          correlationId: context.correlationId,
          idempotencyKey: context.idempotencyKey,
        },
        script.listLeads,
      ),
    stopLead: (
      input: Readonly<{ campaignId: string; email: string }>,
      context: Readonly<{ correlationId: string; idempotencyKey: string }>,
    ) =>
      perform(
        {
          method: "stopLead",
          campaignId: input.campaignId,
          subjects: [input.email],
          correlationId: context.correlationId,
          idempotencyKey: context.idempotencyKey,
        },
        script.stopLead,
      ),
    createCampaign: unscripted("createCampaign"),
    updateCampaignSequence: unscripted("updateCampaignSequence"),
    configureCampaignDay: unscripted("configureCampaignDay"),
    activateCampaign: unscripted("activateCampaign"),
    pauseCampaign: unscripted("pauseCampaign"),
    readCampaign: unscripted("readCampaign"),
    listCampaigns: unscripted("listCampaigns"),
    resumeLead: unscripted("resumeLead"),
    createWebhook: unscripted("createWebhook"),
    updateWebhook: unscripted("updateWebhook"),
    resumeWebhook: unscripted("resumeWebhook"),
    readWebhook: unscripted("readWebhook"),
    listWebhooks: unscripted("listWebhooks"),
    listWebhookDeliveries: unscripted("listWebhookDeliveries"),
    fetchInboundPage: unscripted("fetchInboundPage"),
    fetchOutboundPage: unscripted("fetchOutboundPage"),
  } as unknown as SendingCampaignPort;

  return {
    port,
    get entries() {
      return entries;
    },
    get dispatches() {
      return dispatches;
    },
    callsTo: (method) => entries.filter((entry) => entry.method === method),
    dispatchesTo: (method) =>
      dispatches.filter((entry) => entry.method === method),
  };
}
