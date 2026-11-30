/**
 * How long client text lives. The consent page promises that raw text is removed 90 days after the
 * Company's last Role closes, or when a client asks, while titles, origins and quotes stay. The
 * period is a constant here, never an environment variable: changing it changes the consent copy,
 * so both move in one reviewed change. The retention migration writes the same numbers as SQL
 * literals and `scripts/database/context-retention-catalogue.test.ts` fails when they differ.
 */
export const contextRetentionDays = 90;

/** Connector call log rows older than this are deleted. */
export const contextCallLogRetentionDays = 90;

/** Rows that record a connector call refused before anything was stored are deleted after this. */
export const contextRefusalRetentionDays = 90;

/** An authorization request nobody consumed is deleted this long after it expired. */
export const mcpAuthorizationRequestRetentionHours = 24;

/**
 * Why text was redacted: the clock ran out, a client asked, or a Member removed one item. The
 * database stores the same three words on the item and on its record.
 */
export const contextRedactionCauses = Object.freeze([
  "retention",
  "deletion_request",
  "member_removal",
] as const);

export type ContextRedactionCause = (typeof contextRedactionCauses)[number];

/** What a deletion request covers: one item, everything one connection sent, or a whole Company. */
export const contextDeletionScopes = Object.freeze([
  "item",
  "connection",
  "company",
] as const);

export type ContextDeletionScope = (typeof contextDeletionScopes)[number];

/** The answers of the door a Member records a client's deletion request through. */
export const contextDeletionRequestOutcomes = Object.freeze([
  "recorded",
  "already_pending",
  "already_redacted",
  "not_found",
  "idempotency_conflict",
  "invalid_request",
  "actor_forbidden",
] as const);

export type ContextDeletionRequestOutcome =
  (typeof contextDeletionRequestOutcomes)[number];

/** The answers of the three worker doors the redaction function calls. */
export const contextDeletionProcessingOutcomes = Object.freeze([
  "processed",
  "invalid_request",
] as const);

export const contextRetentionRedactionOutcomes = Object.freeze([
  "redacted",
  "invalid_request",
] as const);

export const contextExpiredRecordOutcomes = Object.freeze([
  "deleted",
  "invalid_request",
] as const);

/** The most items one call of a redaction door may redact. */
export const contextRetentionBatchItemMaximum = 100;

/** The most rows of each kind one call of the sweep door may delete. */
export const contextExpiredRecordBatchMaximum = 1000;

/** The most Companies one call of the timed redaction door looks at. */
export const contextRetentionCompanyScanMaximum = 200;

/**
 * The idempotency scopes the sweep deletes once their records expire: the two doors that accept
 * context and the deletion request door. A record of another scope belongs to another feature.
 */
export const contextRetentionSweptIdempotencyScopes = Object.freeze([
  "context_item.submit",
  "context_item.member_add",
  "context_deletion.request",
] as const);

const millisecondsPerDay = 86_400_000;

export type ContextRetentionClockInput = Readonly<{
  /** When the Company was archived, or null while it is active. */
  companyArchivedAt: Date | null;
  /** Every Role of the Company; `archivedAt` is null for a draft, active or paused Role. */
  roles: readonly Readonly<{ archivedAt: Date | null }>[];
}>;

/**
 * The day the text of a Company's items is redacted, or null while there is no such day. A Role
 * is closed when it is archived, and archiving cannot be undone, so reopening means a new Role is
 * created. An active Company has no day while any Role is open and none while it has no Role at
 * all. Otherwise the day is 90 days after the latest of the Company's archive date and its Roles'
 * archive dates. An archived Company has a day whatever its Roles are doing. The database
 * computes the same value in `private.context_retention_expires_at`.
 */
export function contextRetentionExpiresAt(
  input: ContextRetentionClockInput,
): Date | null {
  const dates: number[] = [];
  if (input.companyArchivedAt !== null) {
    dates.push(input.companyArchivedAt.getTime());
  } else if (
    input.roles.length === 0 ||
    input.roles.some((role) => role.archivedAt === null)
  ) {
    return null;
  }
  for (const role of input.roles) {
    if (role.archivedAt !== null) dates.push(role.archivedAt.getTime());
  }
  return new Date(
    Math.max(...dates) + contextRetentionDays * millisecondsPerDay,
  );
}

/**
 * The day one item's text is redacted: nothing while the Company has no day, otherwise the later of
 * the Company's day and 90 UTC days after the item was received. Text that arrives after a Company
 * went quiet therefore lives its own 90 days, and a first run still redacts the old items of a
 * Company that has been quiet for long. The database computes the same value in
 * `private.context_item_retention_expires_at`.
 */
export function contextItemRetentionExpiresAt(
  companyExpiresAt: Date | null,
  receivedAt: Date,
): Date | null {
  if (companyExpiresAt === null) return null;
  const itemDay =
    receivedAt.getTime() + contextRetentionDays * millisecondsPerDay;
  return new Date(Math.max(companyExpiresAt.getTime(), itemDay));
}

export type ContextDeletionRequestInput = Readonly<{
  scope: unknown;
  companyId: unknown;
  connectionId: unknown;
  itemId: unknown;
}>;

export type ContextDeletionRequest = Readonly<{
  scope: ContextDeletionScope;
  companyId: string;
  connectionId: string | null;
  itemId: string | null;
}>;

export type ContextDeletionRequestResult =
  | Readonly<{ ok: true; value: ContextDeletionRequest }>
  | Readonly<{ ok: false; code: "invalid_request" }>;

const uuidPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

function isContextDeletionScope(value: unknown): value is ContextDeletionScope {
  return (
    typeof value === "string" &&
    (contextDeletionScopes as readonly string[]).includes(value)
  );
}

const invalidRequest = Object.freeze({
  ok: false,
  code: "invalid_request",
} as const);

/**
 * The shape the deletion door requires, checked before the door is called: a Company always, an
 * item exactly for the item scope, a connection exactly for the connection scope, and neither for
 * the whole Company. The database checks the same pairing on the stored request.
 */
export function parseContextDeletionRequest(
  input: ContextDeletionRequestInput,
): ContextDeletionRequestResult {
  const { scope, companyId, connectionId, itemId } = input;
  if (!isContextDeletionScope(scope) || !isUuid(companyId))
    return invalidRequest;
  const wantsItem = scope === "item";
  const wantsConnection = scope === "connection";
  if (wantsItem ? !isUuid(itemId) : itemId !== null) return invalidRequest;
  if (wantsConnection ? !isUuid(connectionId) : connectionId !== null)
    return invalidRequest;
  return Object.freeze({
    ok: true,
    value: Object.freeze({
      scope,
      companyId,
      connectionId: wantsConnection ? (connectionId as string) : null,
      itemId: wantsItem ? (itemId as string) : null,
    }),
  });
}
