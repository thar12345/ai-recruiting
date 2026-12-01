import { normalizeRoleCompanySelection } from "@provena/domain";

import type { OutreachActor } from "./outreach-sending.ts";

export type ClientConnectCompanyChoice =
  | Readonly<{ kind: "existing"; companyId: string }>
  | Readonly<{
      kind: "new";
      name: string;
      trainingUse: "allowed" | "denied";
    }>;

export type ClientConnectInvitationCommandResult =
  | Readonly<{
      outcome: "accepted";
      invitationId: string;
      expiresAt: string;
      lockVersion: number;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "company_exists"
        | "idempotency_conflict"
        | "invalid_request"
        | "not_found";
    }>;

export type ClientConnectRevokeResult =
  | Readonly<{
      outcome: "accepted";
      invitationId: string;
      lockVersion: number;
    }>
  | Readonly<{
      outcome:
        "actor_forbidden" | "already_closed" | "invalid_request" | "not_found";
    }>;

/** Everything the client may see. It carries no token hash, contact email or Company id. */
export type PublicClientConnectInvitation =
  | Readonly<{
      outcome: "loaded";
      invitationId: string;
      invitedByName: string;
      companyName: string;
      contactName: string | null;
      expiresAt: string;
    }>
  | Readonly<{ outcome: "unavailable" }>;

export type ClientConnectInvitationPortCommand = Readonly<{
  company: ClientConnectCompanyChoice;
  contactEmail: string;
  contactName: string | null;
  tokenHash: string;
  idempotencyKey: string;
  correlationId: string;
}>;

/** Web doors. Member doors take the actor pair; the public door takes only the
 * SHA-256 of the private link token. */
export interface ClientConnectInvitationPort {
  createClientConnectInvitation(
    actor: OutreachActor,
    command: ClientConnectInvitationPortCommand,
  ): Promise<ClientConnectInvitationCommandResult>;
  revokeClientConnectInvitation(
    actor: OutreachActor,
    command: Readonly<{ invitationId: string; correlationId: string }>,
  ): Promise<ClientConnectRevokeResult>;
  openClientConnectInvitation(
    tokenHash: string,
  ): Promise<PublicClientConnectInvitation>;
}

export type CreateClientConnectInvitationCommand = Readonly<{
  actor: OutreachActor;
  company:
    | Readonly<{ kind: "existing"; companyId: unknown }>
    | Readonly<{ kind: "new"; name: unknown; trainingUse: unknown }>;
  contactEmail: unknown;
  contactName: unknown;
  tokenHash: unknown;
  idempotencyKey: unknown;
  correlationId: unknown;
}>;

export type RevokeClientConnectInvitationCommand = Readonly<{
  actor: OutreachActor;
  invitationId: unknown;
  correlationId: unknown;
}>;

const invalidRequest = Object.freeze({
  outcome: "invalid_request" as const,
});
const unavailable = Object.freeze({ outcome: "unavailable" as const });
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const tokenHashPattern = /^[a-f0-9]{64}$/u;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const maximumEmailLength = 254;
const maximumNameLength = 200;
const whitespaceRunPattern = /\s+/gu;
const controlPattern = /\p{Cc}/u;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= maximumEmailLength && emailPattern.test(email)
    ? email
    : null;
}

/** A blank name is no name. A name that is present must be one clean line. */
function normalizeContactName(
  value: unknown,
): Readonly<{ ok: true; value: string | null }> | Readonly<{ ok: false }> {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false };
  const name = value
    .normalize("NFKC")
    .replaceAll(whitespaceRunPattern, " ")
    .trim();
  if (name === "") return { ok: true, value: null };
  return name.length > maximumNameLength || controlPattern.test(name)
    ? { ok: false }
    : { ok: true, value: name };
}

function normalizeCompany(
  company: CreateClientConnectInvitationCommand["company"],
): ClientConnectCompanyChoice | null {
  const selection = normalizeRoleCompanySelection(
    company.kind === "existing"
      ? { kind: "existing", companyId: company.companyId }
      : {
          kind: "new",
          name: company.name,
          primaryDomain: null,
          trainingUse: company.trainingUse,
        },
  );
  if (!selection.ok) return null;
  return selection.value.kind === "existing"
    ? { kind: "existing", companyId: selection.value.companyId }
    : {
        kind: "new",
        name: selection.value.name,
        trainingUse: selection.value.trainingUse,
      };
}

/** Create a seven-day private link for one client contact. Bad input is refused
 * here, so the database never sees it. */
export async function createClientConnectInvitation(
  port: ClientConnectInvitationPort,
  command: CreateClientConnectInvitationCommand,
): Promise<ClientConnectInvitationCommandResult> {
  const company = normalizeCompany(command.company);
  const contactEmail = normalizeEmail(command.contactEmail);
  const contactName = normalizeContactName(command.contactName);
  if (
    company === null ||
    contactEmail === null ||
    !contactName.ok ||
    typeof command.tokenHash !== "string" ||
    !tokenHashPattern.test(command.tokenHash) ||
    !isUuid(command.actor.actorMemberId) ||
    !isUuid(command.actor.actorAuthUserId) ||
    !isUuid(command.idempotencyKey) ||
    !isUuid(command.correlationId)
  )
    return invalidRequest;
  return port.createClientConnectInvitation(command.actor, {
    company,
    contactEmail,
    contactName: contactName.value,
    tokenHash: command.tokenHash,
    idempotencyKey: command.idempotencyKey,
    correlationId: command.correlationId,
  });
}

/** Revoke a link that has not been used up. Revoking never takes a version, so
 * it cannot lose a race with the client opening the page. */
export async function revokeClientConnectInvitation(
  port: ClientConnectInvitationPort,
  command: RevokeClientConnectInvitationCommand,
): Promise<ClientConnectRevokeResult> {
  if (
    !isUuid(command.actor.actorMemberId) ||
    !isUuid(command.actor.actorAuthUserId) ||
    !isUuid(command.invitationId) ||
    !isUuid(command.correlationId)
  )
    return invalidRequest;
  return port.revokeClientConnectInvitation(command.actor, {
    invitationId: command.invitationId,
    correlationId: command.correlationId,
  });
}

/** Open a private link by the hash of its token. A malformed hash is the same
 * answer as an unknown link. */
export async function openClientConnectInvitation(
  port: ClientConnectInvitationPort,
  tokenHash: unknown,
): Promise<PublicClientConnectInvitation> {
  if (typeof tokenHash !== "string" || !tokenHashPattern.test(tokenHash))
    return unavailable;
  return port.openClientConnectInvitation(tokenHash);
}
