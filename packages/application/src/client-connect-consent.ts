import {
  normalizeClientContactName,
  normalizeClientContactTitle,
  normalizeClientSourceGroupSelection,
  normalizeCompanyName,
  normalizeCompanyPrimaryDomain,
  type ClientContextSourceGroup,
} from "@provena/domain";

/**
 * What the consent page may show. It holds the redirect URI because the page
 * derives the host to display from it, but the web layer never sends it to the
 * browser, and it carries no `state`, hash, id or self-reported client name.
 */
export type ClientConnectConsentReady = Readonly<{
  outcome: "ready";
  clientKind: "cimd" | "dynamic";
  cimdClientId: string | null;
  redirectUri: string;
  handleExpiresAt: string;
  contactEmail: string;
  contactName: string | null;
  companyMode: "existing" | "new";
  companyName: string;
  inviterName: string;
}>;

export type LoadClientConnectConsentResult =
  | ClientConnectConsentReady
  | Readonly<{ outcome: "unavailable" | "invite_required" }>;

export type AcceptClientConnectionResult =
  | Readonly<{
      outcome: "connected";
      redirectUri: string;
      state: string;
      outboxEventId: string | null;
    }>
  | Readonly<{
      outcome:
        "needs_review" | "unavailable" | "invite_required" | "invalid_request";
    }>;

export type DeclineClientConnectConsentResult =
  | Readonly<{ outcome: "declined"; redirectUri: string; state: string }>
  | Readonly<{ outcome: "unavailable" }>;

export type AcceptClientConnectionPortCommand = Readonly<{
  handleHash: string;
  inviteTokenHash: string;
  contactName: string;
  contactTitle: string;
  companyName: string | null;
  companyDomain: string | null;
  sourceGroups: readonly ClientContextSourceGroup[];
  codeHash: string;
  correlationId: string;
}>;

/**
 * Web doors for the public consent page. The sign-in handle hash and the hash
 * of the invite link token are the only capabilities; no Member is involved.
 */
export interface ClientConnectConsentPort {
  /** A null invite hash is a browser with no invite link, which the door answers after it has checked the handle. */
  loadClientConnectConsent(
    handleHash: string,
    inviteTokenHash: string | null,
  ): Promise<LoadClientConnectConsentResult>;
  acceptClientConnection(
    command: AcceptClientConnectionPortCommand,
  ): Promise<AcceptClientConnectionResult>;
  declineClientConnectConsent(
    handleHash: string,
  ): Promise<DeclineClientConnectConsentResult>;
}

export type AcceptClientConnectionCommand = Readonly<{
  handleHash: unknown;
  inviteTokenHash: unknown;
  contactName: unknown;
  contactTitle: unknown;
  /** Absent (null or undefined) for an existing Company; a name for a new one. */
  companyName: unknown;
  /** Absent for an existing Company; optional, and blank is none, for a new one. */
  companyDomain: unknown;
  sourceGroups: unknown;
  codeHash: unknown;
  correlationId: unknown;
}>;

const hashPattern = /^[a-f0-9]{64}$/u;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const unavailable = Object.freeze({ outcome: "unavailable" as const });
const inviteRequired = Object.freeze({ outcome: "invite_required" as const });
const invalidRequest = Object.freeze({ outcome: "invalid_request" as const });

function isHash(value: unknown): value is string {
  return typeof value === "string" && hashPattern.test(value);
}

function isAbsent(value: unknown): boolean {
  return value === null || value === undefined;
}

/**
 * A malformed handle is the same answer as an unknown one, and never reaches
 * the port. A missing or malformed invite hash is a browser with no invite
 * link: the port still checks the handle, so a dead handle stays unavailable.
 */
export async function loadClientConnectConsent(
  port: ClientConnectConsentPort,
  handleHash: unknown,
  inviteTokenHash: unknown,
): Promise<LoadClientConnectConsentResult> {
  if (!isHash(handleHash)) return unavailable;
  return port.loadClientConnectConsent(
    handleHash,
    isHash(inviteTokenHash) ? inviteTokenHash : null,
  );
}

/**
 * Allow. The company fields are both absent for an existing Company, or a
 * valid name with an optional domain for a new one. Bad input is refused here,
 * so the database never sees it.
 */
export async function acceptClientConnection(
  port: ClientConnectConsentPort,
  command: AcceptClientConnectionCommand,
): Promise<AcceptClientConnectionResult> {
  if (!isHash(command.handleHash)) return unavailable;
  if (!isHash(command.inviteTokenHash)) return inviteRequired;
  const contactName = normalizeClientContactName(command.contactName);
  const contactTitle = normalizeClientContactTitle(command.contactTitle);
  const sources = normalizeClientSourceGroupSelection(command.sourceGroups);
  if (
    !contactName.ok ||
    !contactTitle.ok ||
    !sources.ok ||
    !isHash(command.codeHash) ||
    typeof command.correlationId !== "string" ||
    !uuidPattern.test(command.correlationId)
  )
    return invalidRequest;

  let companyName: string | null = null;
  let companyDomain: string | null = null;
  if (isAbsent(command.companyName)) {
    if (!isAbsent(command.companyDomain)) return invalidRequest;
  } else {
    const name = normalizeCompanyName(command.companyName);
    const domain = normalizeCompanyPrimaryDomain(command.companyDomain);
    if (!name.ok || !domain.ok) return invalidRequest;
    companyName = name.value;
    companyDomain = domain.value;
  }

  return port.acceptClientConnection({
    handleHash: command.handleHash,
    inviteTokenHash: command.inviteTokenHash,
    contactName: contactName.value,
    contactTitle: contactTitle.value,
    companyName,
    companyDomain,
    sourceGroups: sources.groups,
    codeHash: command.codeHash,
    correlationId: command.correlationId,
  });
}

/** Deny. Only the handle is needed, and a malformed one is unavailable. */
export async function declineClientConnectConsent(
  port: ClientConnectConsentPort,
  handleHash: unknown,
): Promise<DeclineClientConnectConsentResult> {
  if (!isHash(handleHash)) return unavailable;
  return port.declineClientConnectConsent(handleHash);
}
