import { createHash } from "node:crypto";
import {
  inactiveCampaignReadbackMismatchFields,
  serializeProviderCampaign,
  type SendingPageRequest,
  type SendingPage,
  type SendingCampaignResult,
  type SendingLaunchSource,
} from "@provena/application";

const failure = "Scoped sending provider proof failed.";
const maxPages = 3;
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const uuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
    value,
  );
const sha = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Current credential identity only: fixed GET, no retries, redirects or writes. */
export async function readScopedSendingWorkspace(
  apiKey: string,
  fetchApi: typeof fetch,
) {
  const response = await fetchApi(
    "https://api.instantly.ai/api/v2/workspaces/current",
    {
      method: "GET",
      headers: {
        authorization: `Bearer ${apiKey}`,
        accept: "application/json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!response.ok || !response.body) throw new Error(failure);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 65536) throw new Error(failure);
      chunks.push(part.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const value = object(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  if (!uuid(value?.id)) throw new Error(failure);
  return value.id;
}

/** Only the checked inventory operations may use this transport. The provider's
 * lead-list endpoint is POST, but is a read; every other POST is refused. */
export function scopedAdoptionFetch(
  fetchApi: typeof fetch,
  scope: Readonly<{
    externalCampaignId: string;
    mailboxEmail: string;
    historyThrough: string;
    expiresAt: number;
  }>,
  admitHistory: () => Promise<void>,
  now: () => number = Date.now,
): typeof fetch {
  const seen = new Set<string>();
  let count = 0;
  let campaignReads = 0;
  let accountReads = 0;
  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (
      now() >= scope.expiresAt ||
      url.origin !== "https://api.instantly.ai" ||
      ++count > 4 + maxPages * 4
    )
      throw new Error(failure);
    let key = request.method + " " + url.pathname + " " + url.search;
    const keys = [...url.searchParams.keys()];
    const allowedKeys = (allowed: readonly string[]) =>
      keys.every((key) => allowed.includes(key)) &&
      new Set(keys).size === keys.length;
    if (
      request.method === "GET" &&
      url.pathname === `/api/v2/campaigns/${scope.externalCampaignId}` &&
      !url.search
    ) {
      // Exactly two snapshots bracket all inventory reads.
      if (++campaignReads > 2) throw new Error(failure);
      key += campaignReads === 1 ? " before" : " after";
    } else if (
      request.method === "GET" &&
      decodeURIComponent(url.pathname) ===
        `/api/v2/accounts/${scope.mailboxEmail}` &&
      !url.search
    ) {
      if (++accountReads > 2) throw new Error(failure);
      key += accountReads === 1 ? " before" : " after";
    } else if (
      request.method === "POST" &&
      url.pathname === "/api/v2/leads/list" &&
      !url.search
    ) {
      const body = object(await request.clone().json());
      if (
        !body ||
        body.campaign !== scope.externalCampaignId ||
        body.limit !== 100 ||
        Object.keys(body).some(
          (key) => !["campaign", "limit", "starting_after"].includes(key),
        )
      )
        throw new Error(failure);
      key += " " + JSON.stringify(body);
    } else if (
      request.method === "GET" &&
      url.pathname === "/api/v2/subsequences" &&
      url.searchParams.get("parent_campaign") === scope.externalCampaignId &&
      url.searchParams.get("limit") === "100" &&
      allowedKeys(["parent_campaign", "limit", "starting_after"])
    ) {
      // Exact unfiltered parent inventory.
    } else if (
      request.method === "GET" &&
      url.pathname === "/api/v2/emails" &&
      url.searchParams.get("campaign_id") === scope.externalCampaignId &&
      url.searchParams.get("eaccount") === scope.mailboxEmail &&
      ["sent", "received"].includes(url.searchParams.get("email_type") ?? "") &&
      url.searchParams.get("min_timestamp_created") ===
        "1970-01-01T00:00:00.000Z" &&
      url.searchParams.get("max_timestamp_created") === scope.historyThrough &&
      url.searchParams.get("limit") === "100" &&
      url.searchParams.get("preview_only") === "false" &&
      url.searchParams.get("mode") === "emode_all" &&
      url.searchParams.get("latest_of_thread") === "false" &&
      url.searchParams.get("scheduled_only") === "false" &&
      url.searchParams.get("sort_order") === "asc" &&
      allowedKeys([
        "campaign_id",
        "eaccount",
        "email_type",
        "min_timestamp_created",
        "max_timestamp_created",
        "limit",
        "preview_only",
        "mode",
        "latest_of_thread",
        "scheduled_only",
        "sort_order",
        "starting_after",
      ])
    ) {
      await admitHistory();
    } else throw new Error(failure);
    if (seen.has(key) || now() >= scope.expiresAt) throw new Error(failure);
    seen.add(key);
    return fetchApi(new Request(request, { redirect: "error" }));
  };
}

export async function exhaustEmptyAdoptionInventory(
  load: (
    page: SendingPageRequest,
  ) => Promise<SendingCampaignResult<SendingPage<unknown>>>,
): Promise<void> {
  let cursor: string | null = null;
  const previous: string[] = [];
  for (let page = 0; page < maxPages; page++) {
    const result = await load({
      cursor,
      previousCursors: [...previous],
      limit: 100,
    });
    if (result.outcome !== "accepted" || result.value.items.length !== 0)
      throw new Error(failure);
    if (result.value.pagination === "exhausted") {
      if (result.value.nextCursor !== null) throw new Error(failure);
      return;
    }
    const next = result.value.nextCursor;
    if (!next || next === cursor || previous.includes(next))
      throw new Error(failure);
    if (cursor !== null) previous.push(cursor);
    cursor = next;
  }
  throw new Error(failure);
}

/** Shared read-only evidence for adoption and pre-dispatch calendar changes. */
export async function observeEmptyScopedSendingCampaign(
  prepared: Record<string, unknown> | null,
  scope: Readonly<Record<string, unknown>>,
  options: Readonly<{
    proofId: string;
    correlationId: string;
    apiKey: string;
    fetchApi: typeof fetch;
    now: () => number;
    admitHistory: () => Promise<void>;
    recordHistoryCooldown: (retryAfterMs: number) => Promise<void>;
  }>,
) {
  const {
    proofId,
    correlationId,
    apiKey,
    fetchApi,
    now,
    admitHistory,
    recordHistoryCooldown,
  } = options;
  if (
    !prepared ||
    prepared.schemaVersion !== 1 ||
    prepared.outcome !== "ready" ||
    !uuid(proofId) ||
    !uuid(prepared.providerCampaignId) ||
    !uuid(prepared.createControlRequestId) ||
    !uuid(prepared.acknowledgedSourceVersionId) ||
    typeof prepared.externalCampaignId !== "string" ||
    !/^[A-Za-z0-9-]{1,128}$/.test(prepared.externalCampaignId) ||
    typeof prepared.mailboxEmail !== "string" ||
    typeof prepared.expiresAt !== "string" ||
    typeof prepared.historyThrough !== "string" ||
    typeof prepared.acknowledgedPayloadSha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(prepared.acknowledgedPayloadSha256) ||
    prepared.sourceVersionId !== scope.sourceVersionId ||
    prepared.expectedName !==
      `provena:${scope.campaignId}:${scope.sendingInboxId}` ||
    prepared.acknowledgedDailyMaxLeads !== 30
  )
    throw new Error(failure);
  const expires = Date.parse(prepared.expiresAt),
    through = Date.parse(prepared.historyThrough);
  if (
    !Number.isFinite(expires) ||
    !Number.isFinite(through) ||
    expires <= now() ||
    expires - through !== 60000 ||
    through > now() + 1000
  )
    throw new Error(failure);
  const source = prepared.acknowledgedSource as SendingLaunchSource;
  if (
    !object(source) ||
    !object(source.copy) ||
    source.copy.versionId !== prepared.acknowledgedSourceVersionId ||
    source.copy.sender?.inboxId !== scope.sendingInboxId ||
    source.mailboxEmail !== prepared.mailboxEmail ||
    sha(source.day) !== sha(prepared.acknowledgedDay)
  )
    throw new Error(failure);
  const { campaignBodySanitizer } =
    await import("@provena/integrations/campaign-copy/ingress");
  const copy = await serializeProviderCampaign(
    source.copy,
    campaignBodySanitizer,
  );
  if (
    !copy.ok ||
    copy.value.payloadSha256 !== prepared.acknowledgedPayloadSha256 ||
    sha(copy.value.sequences) !== prepared.acknowledgedPayloadSha256
  )
    throw new Error(failure);
  const {
    createInstantlySendingCampaign,
    createInstantlySendingInfrastructure,
  } = await import("@provena/integrations/outreach/instantly");
  const context = {
    providerConnectionId: String(scope.providerConnectionId),
    correlationId: correlationId,
    idempotencyKey: `scoped-adopt:${proofId}`,
    reconciliationTag: `scoped-adopt:${proofId}`,
    deadline: new Date(expires),
  };
  const guardedFetch = scopedAdoptionFetch(
    fetchApi,
    {
      externalCampaignId: prepared.externalCampaignId,
      mailboxEmail: prepared.mailboxEmail,
      historyThrough: prepared.historyThrough,
      expiresAt: expires,
    },
    admitHistory,
    now,
  );
  const provider = createInstantlySendingCampaign({
    apiKey,
    fetchApi: guardedFetch,
    telemetry: { record: () => undefined },
  });
  const accounts = createInstantlySendingInfrastructure({
    apiKey,
    fetchApi: guardedFetch,
    telemetry: { record: () => undefined },
  });
  const verifyAccountIdentity = async () => {
    const result = await accounts.readMailboxes(
      { emails: [prepared.mailboxEmail as string] },
      context,
    );
    if (result.outcome !== "accepted" || result.value.length !== 1)
      throw new Error(failure);
    const mailbox = result.value[0];
    if (
      !mailbox ||
      mailbox.email !== prepared.mailboxEmail ||
      mailbox.firstName.trim() !== source.copy.sender.firstName.trim() ||
      mailbox.lastName.trim() !== source.copy.sender.lastName.trim()
    )
      throw new Error(failure);
  };
  const externalId = prepared.externalCampaignId;
  const snapshot = async () => {
    const result = await provider.readCampaign(externalId, context);
    if (result.outcome !== "accepted") throw new Error(failure);
    const value = result.value;
    if (
      !(
        (value.status === "draft" && value.rawStatus === 0) ||
        (value.status === "paused" && value.rawStatus === 2)
      ) ||
      value.evergreen !== false ||
      inactiveCampaignReadbackMismatchFields(value, externalId, {
        name: String(prepared.expectedName),
        mailboxEmail: prepared.mailboxEmail as string,
        day: source.day,
        copy: copy.value,
      }).some((field) => field !== "status" && field !== "rawStatus")
    )
      throw new Error(failure);
    return value;
  };
  await verifyAccountIdentity();
  const before = await snapshot();
  if (!provider.listCampaignLeads || !provider.listCampaignSubsequences)
    throw new Error(failure);
  await exhaustEmptyAdoptionInventory((page) =>
    provider.listCampaignLeads!({ ...page, campaignId: externalId }, context),
  );
  await exhaustEmptyAdoptionInventory((page) =>
    provider.listCampaignSubsequences!(
      { ...page, campaignId: externalId },
      context,
    ),
  );
  const mail = {
    campaignId: externalId,
    mailboxEmail: prepared.mailboxEmail,
    createdFrom: "1970-01-01T00:00:00.000Z",
    createdThrough: prepared.historyThrough,
  };
  const history = async (
    load: () => Promise<SendingCampaignResult<SendingPage<unknown>>>,
  ) => {
    const result = await load();
    if (result.outcome === "rejected" && result.kind === "rate_limited") {
      const retryAfterMs = Math.max(
        1,
        Math.min(600000, Math.ceil(result.retryAfterMs ?? 60000)),
      );
      await recordHistoryCooldown(retryAfterMs);
    }
    return result;
  };
  await exhaustEmptyAdoptionInventory((page) =>
    history(() => provider.fetchOutboundPage({ ...page, ...mail }, context)),
  );
  await exhaustEmptyAdoptionInventory((page) =>
    history(() => provider.fetchInboundPage({ ...page, ...mail }, context)),
  );
  const after = await snapshot();
  await verifyAccountIdentity();
  if (sha(before) !== sha(after) || now() >= expires) throw new Error(failure);
  return {
    externalCampaignId: externalId,
    mailboxEmail: prepared.mailboxEmail,
    payloadSha256: prepared.acknowledgedPayloadSha256,
    status: after.status,
    evergreen: false,
    stopOnReply: true,
    openTracking: false,
    linkTracking: false,
    unsubscribeHeader: false,
    leadCount: 0,
    leadsComplete: true,
    sentCount: 0,
    historyComplete: true,
    historyThrough: prepared.historyThrough,
    subsequenceCount: 0,
    subsequencesComplete: true,
    inboundCount: 0,
    inboundComplete: true,
  };
}
