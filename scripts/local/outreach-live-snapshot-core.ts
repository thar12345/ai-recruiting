import { createHash, randomUUID } from "node:crypto";

export type OutreachLiveMode = "authorize" | "preview" | "snapshot";

export type OutreachLiveInput = Readonly<{
  schemaVersion: 1;
  companyId: string;
  roleId: string;
  campaignId: string;
  sendingInboxId: string;
  recipients: readonly Readonly<{
    slot: "operator" | "teammate-1" | "teammate-2";
    candidacyId: string;
    personId: string;
    testRecipientEmail: string;
  }>[];
}>;

export type OutreachLiveQuiescence = Readonly<{
  activeEnrichmentWork: number;
  activeEnrollmentControls: number;
  activeOutboxEvents: number;
  activeProviderControls: number;
  activeProviderEffects: number;
  activeProviderTransitions: number;
  activeReleaseBatches: number;
  consumersStopped: boolean;
  exactScopeReady: boolean;
  localTopologyReady: boolean;
}>;

export type OutreachLivePlan = Readonly<{
  schemaVersion: 1;
  runId: string;
  allowlist: Readonly<{
    campaignId: string;
    candidacyIds: readonly string[];
    companyId: string;
    personIds: readonly string[];
    roleId: string;
    sendingInboxId: string;
    testRecipientEmails: readonly string[];
  }>;
  bounds: Readonly<{
    candidates: 3;
    contactEnrichmentCalls: 0;
    crustCredits: 0;
    outboundEmails: 0;
    paidOrders: 0;
    providerCampaignMutations: 0;
    providerCredentialReads: 0;
    providerNetworkRequests: 0;
  }>;
}>;

/**
 * Structural handoff for the web-owned signer/verifier. This provider-inert
 * scaffold never constructs, serializes or emits one of these claims objects.
 */
export type OutreachLiveAuthorizationClaims = Readonly<{
  schemaVersion: 1;
  allowlistDigest: string;
  audience: "provena-local-outreach-acceptance";
  databaseIdentity: string;
  expiresAt: string;
  maxRecipients: 3;
  maxSends: number;
  roleId: string;
  runId: string;
}>;

export type OutreachLiveZeroAuthoritySnapshot = Readonly<{
  allowlistDigest: string;
  authorization: "refused";
  blockers: readonly string[];
  bounds: OutreachLivePlan["bounds"];
  databaseIdentity: string;
  recipientCount: 3;
  runId: string;
  status: "blocked" | "preview" | "snapshot_clean";
}>;

export type OutreachLiveDependencies = Readonly<{
  databaseIdentity: string;
  inspectLocalState: (
    allowlist: OutreachLivePlan["allowlist"],
  ) => Promise<OutreachLiveQuiescence>;
  randomId?: () => string;
}>;

export type OutreachLivePrivateInputMetadata = Readonly<{
  canonicalPath: string;
  expectedPath: string;
  gitIgnored: boolean;
  isFile: boolean;
  isSymbolicLink: boolean;
  mode: number;
}>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const emailPattern = /^[^\s@]{1,64}@[^\s@]{1,190}$/u;
const slots = Object.freeze(["operator", "teammate-1", "teammate-2"] as const);
const topLevelKeys = Object.freeze([
  "campaignId",
  "companyId",
  "recipients",
  "roleId",
  "schemaVersion",
  "sendingInboxId",
]);
const recipientKeys = Object.freeze([
  "candidacyId",
  "personId",
  "slot",
  "testRecipientEmail",
]);

export class OutreachLiveSnapshotError extends Error {
  constructor() {
    super("The zero-authority local Outreach snapshot request was refused.");
    this.name = "OutreachLiveSnapshotError";
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
) {
  const actual = Object.keys(value).sort();
  return (
    actual.length === expected.length &&
    [...expected].sort().every((key, index) => key === actual[index])
  );
}

function uuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

function unique(values: readonly string[]): boolean {
  return (
    new Set(values.map((value) => value.toLowerCase())).size === values.length
  );
}

export function outreachLivePrivateInputIsSafe(
  metadata: OutreachLivePrivateInputMetadata,
): boolean {
  return (
    metadata.canonicalPath === metadata.expectedPath &&
    metadata.gitIgnored &&
    metadata.isFile &&
    !metadata.isSymbolicLink &&
    (metadata.mode & 0o077) === 0
  );
}

export function parseOutreachLiveInput(raw: string): OutreachLiveInput {
  try {
    if (Buffer.byteLength(raw, "utf8") > 32_768) throw new Error("oversized");
    const parsed: unknown = JSON.parse(raw);
    if (!record(parsed) || !exactKeys(parsed, topLevelKeys))
      throw new Error("shape");
    if (
      parsed.schemaVersion !== 1 ||
      !uuid(parsed.companyId) ||
      !uuid(parsed.roleId) ||
      !uuid(parsed.campaignId) ||
      !uuid(parsed.sendingInboxId) ||
      !Array.isArray(parsed.recipients) ||
      parsed.recipients.length !== 3
    ) {
      throw new Error("values");
    }
    const recipients = parsed.recipients.map((candidate) => {
      if (!record(candidate) || !exactKeys(candidate, recipientKeys))
        throw new Error("candidate shape");
      if (
        !slots.includes(candidate.slot as (typeof slots)[number]) ||
        !uuid(candidate.candidacyId) ||
        !uuid(candidate.personId) ||
        typeof candidate.testRecipientEmail !== "string" ||
        candidate.testRecipientEmail !== candidate.testRecipientEmail.trim() ||
        candidate.testRecipientEmail.length > 255 ||
        !emailPattern.test(candidate.testRecipientEmail)
      ) {
        throw new Error("candidate values");
      }
      return Object.freeze({
        candidacyId: candidate.candidacyId,
        personId: candidate.personId,
        slot: candidate.slot as (typeof slots)[number],
        testRecipientEmail: candidate.testRecipientEmail,
      });
    });
    if (
      !unique(recipients.map(({ slot }) => slot)) ||
      !slots.every((slot) =>
        recipients.some((candidate) => candidate.slot === slot),
      ) ||
      !unique(recipients.map(({ candidacyId }) => candidacyId)) ||
      !unique(recipients.map(({ personId }) => personId)) ||
      !unique(recipients.map(({ testRecipientEmail }) => testRecipientEmail))
    ) {
      throw new Error("duplicates");
    }
    return Object.freeze({
      schemaVersion: 1,
      campaignId: parsed.campaignId,
      companyId: parsed.companyId,
      recipients: Object.freeze(recipients),
      roleId: parsed.roleId,
      sendingInboxId: parsed.sendingInboxId,
    });
  } catch {
    throw new OutreachLiveSnapshotError();
  }
}

export function createOutreachLivePlan(
  input: OutreachLiveInput,
  createId: () => string = randomUUID,
): OutreachLivePlan {
  const runId = createId();
  if (!uuid(runId)) throw new OutreachLiveSnapshotError();
  const ordered = [...input.recipients].sort(
    (left, right) => slots.indexOf(left.slot) - slots.indexOf(right.slot),
  );
  const allowlist = Object.freeze({
    campaignId: input.campaignId,
    candidacyIds: Object.freeze(ordered.map(({ candidacyId }) => candidacyId)),
    companyId: input.companyId,
    personIds: Object.freeze(ordered.map(({ personId }) => personId)),
    roleId: input.roleId,
    sendingInboxId: input.sendingInboxId,
    testRecipientEmails: Object.freeze(
      ordered.map(({ testRecipientEmail }) => testRecipientEmail),
    ),
  });
  return Object.freeze({
    schemaVersion: 1,
    runId,
    allowlist,
    // Preview and snapshot grant no effect authority. Every non-zero live
    // phase requires a later reviewed plan revision and a separate command.
    bounds: Object.freeze({
      candidates: 3,
      contactEnrichmentCalls: 0,
      crustCredits: 0,
      outboundEmails: 0,
      paidOrders: 0,
      providerCampaignMutations: 0,
      providerCredentialReads: 0,
      providerNetworkRequests: 0,
    }),
  });
}

function digestAllowlist(allowlist: OutreachLivePlan["allowlist"]): string {
  return createHash("sha256").update(JSON.stringify(allowlist)).digest("hex");
}

function blockersFor(state: OutreachLiveQuiescence): readonly string[] {
  const blockers: string[] = [];
  if (!state.localTopologyReady) blockers.push("local_topology_not_ready");
  if (!state.consumersStopped) blockers.push("local_consumers_running");
  if (!state.exactScopeReady) blockers.push("allowlisted_scope_not_ready");
  for (const [key, count] of Object.entries(state)) {
    if (
      key.startsWith("active") &&
      typeof count === "number" &&
      (!Number.isSafeInteger(count) || count !== 0)
    ) {
      blockers.push("active_outreach_work_present");
      break;
    }
  }
  return Object.freeze(blockers);
}

export async function runOutreachLiveSnapshot(
  mode: OutreachLiveMode,
  rawInput: string,
  dependencies: OutreachLiveDependencies,
): Promise<OutreachLiveZeroAuthoritySnapshot> {
  // Authorization belongs to the web-owned HMAC boundary. Until that signer
  // and verifier consume OutreachLiveAuthorizationClaims, this command cannot
  // read signing material or manufacture an unsigned lookalike.
  if (mode === "authorize") throw new OutreachLiveSnapshotError();
  if (!/^provena-os-[0-9a-f]{29}$/u.test(dependencies.databaseIdentity))
    throw new OutreachLiveSnapshotError();
  const plan = createOutreachLivePlan(
    parseOutreachLiveInput(rawInput),
    dependencies.randomId,
  );
  const common = {
    allowlistDigest: digestAllowlist(plan.allowlist),
    authorization: "refused" as const,
    bounds: plan.bounds,
    databaseIdentity: dependencies.databaseIdentity,
    recipientCount: 3 as const,
    runId: plan.runId,
  };
  if (mode === "preview")
    return Object.freeze({
      ...common,
      blockers: Object.freeze([]),
      status: "preview" as const,
    });

  const blockers = blockersFor(
    await dependencies.inspectLocalState(plan.allowlist),
  );
  return Object.freeze({
    ...common,
    blockers,
    status: blockers.length === 0 ? "snapshot_clean" : "blocked",
  });
}
