import {
  normalizeInboxLocalPart,
  normalizeSendingIdentity,
} from "@provena/domain";

import {
  maximumRoleInboxes,
  type OutreachActor,
  type SendingInboxDraft,
} from "./outreach-sending.ts";

export type ReusableCompanySendingDomain = Readonly<{
  id: string;
  domainName: string;
  unavailableLocalParts: readonly string[];
}>;

export type LoadCompanySendingDomainsCommand = OutreachActor &
  Readonly<{ roleId: string }>;

export type LoadCompanySendingDomainsResult =
  | Readonly<{
      outcome: "ready";
      roleLockVersion: bigint;
      domains: readonly ReusableCompanySendingDomain[];
    }>
  | Readonly<{ outcome: "actor_forbidden" | "role_not_found" }>;

export type ReuseCompanySendingDomainCommand =
  LoadCompanySendingDomainsCommand &
    Readonly<{
      companySendingDomainId: string;
      expectedRoleLockVersion: bigint;
      inboxes: readonly SendingInboxDraft[];
      idempotencyKey: string;
      correlationId: string;
    }>;

export type ReuseCompanySendingDomainResult =
  | Readonly<{
      outcome: "set_up" | "already_set_up";
      sendingDomainId: string;
      outboxEventIds: readonly string[];
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "role_not_found"
        | "domain_not_available"
        | "role_already_set_up"
        | "local_part_taken"
        | "conflict"
        | "invalid_request";
    }>;

export interface CompanySendingDomainsPort {
  readonly loadReusableCompanySendingDomains: (
    command: LoadCompanySendingDomainsCommand,
  ) => Promise<LoadCompanySendingDomainsResult>;
  readonly reuseCompanySendingDomain: (
    command: ReuseCompanySendingDomainCommand,
  ) => Promise<ReuseCompanySendingDomainResult>;
}

export function normalizeCompanyDomainInboxes(
  inboxes: readonly SendingInboxDraft[],
): readonly SendingInboxDraft[] | null {
  if (inboxes.length < 1 || inboxes.length > maximumRoleInboxes) return null;
  const normalized: SendingInboxDraft[] = [];
  for (const inbox of inboxes) {
    const localPart = normalizeInboxLocalPart(inbox.localPart);
    const identity = normalizeSendingIdentity(inbox);
    if (
      !localPart.ok ||
      !identity.ok ||
      normalized.some((entry) => entry.localPart === localPart.value)
    )
      return null;
    normalized.push(
      Object.freeze({ ...identity.value, localPart: localPart.value }),
    );
  }
  return Object.freeze(normalized);
}

export async function reuseCompanySendingDomain(
  port: CompanySendingDomainsPort,
  command: ReuseCompanySendingDomainCommand,
): Promise<ReuseCompanySendingDomainResult> {
  const inboxes = normalizeCompanyDomainInboxes(command.inboxes);
  if (inboxes === null) return Object.freeze({ outcome: "invalid_request" });
  return port.reuseCompanySendingDomain({ ...command, inboxes });
}
