/**
 * The only file that names the operator database doors for LinkedIn delivery
 * authority (migration 20261123064000_linkedin_delivery_authority_and_capacity)
 * and the Company workspace link (20261125001725_linkedin_company_workspace_link).
 * Each door is granted to `provena_release_operator` only and returns jsonb.
 * Hashes are 64-character lowercase hex without a `sha256:` prefix.
 */

export type LinkedInDeliveryAuthorityDoorCall = Readonly<{
  statement: string;
  parameters: readonly unknown[];
}>;

export const linkCompanyWorkspaceDoor = (
  command: Readonly<{
    companyId: string;
    workspaceId: string;
    actorMemberId: string;
    correlationId: string;
  }>,
): LinkedInDeliveryAuthorityDoorCall => ({
  statement: `select private.link_linkedin_company_workspace(
    $1::uuid,$2::text,$3::uuid,$4::uuid
  ) as result`,
  parameters: [
    command.companyId,
    command.workspaceId,
    command.actorMemberId,
    command.correlationId,
  ],
});
export const recordCapabilityEvidenceDoor = (
  command: Readonly<{
    providerConnectionId: string;
    workspaceId: string;
    credentialSha256: string;
    evidenceSha256: string;
    capabilities: readonly string[];
    validUntil: string;
    actorMemberId: string;
    idempotencyKey: string;
    correlationId: string;
  }>,
): LinkedInDeliveryAuthorityDoorCall => ({
  statement: `select private.record_linkedin_delivery_capability_evidence(
    $1::uuid,$2::text,$3::text,$4::text,$5::text[],$6::timestamptz,
    $7::uuid,$8::uuid,$9::uuid
  ) as result`,
  parameters: [
    command.providerConnectionId,
    command.workspaceId,
    command.credentialSha256,
    command.evidenceSha256,
    [...command.capabilities],
    command.validUntil,
    command.actorMemberId,
    command.idempotencyKey,
    command.correlationId,
  ],
});

export const authorizeDeliveryDoor = (
  command: Readonly<{
    workspaceId: string;
    physicalSenderId: string;
    companyId: string;
    roleIds: readonly string[] | null;
    effectKinds: readonly string[];
    memberIds: readonly string[];
    validFrom: string;
    validUntil: string;
    consentSha256: string;
    actorMemberId: string;
    idempotencyKey: string;
    correlationId: string;
  }>,
): LinkedInDeliveryAuthorityDoorCall => ({
  statement: `select private.authorize_linkedin_delivery(
    $1::text,$2::uuid,$3::uuid,$4::uuid[],$5::text[],$6::uuid[],
    $7::timestamptz,$8::timestamptz,$9::text,$10::uuid,$11::uuid,$12::uuid
  ) as result`,
  parameters: [
    command.workspaceId,
    command.physicalSenderId,
    command.companyId,
    command.roleIds === null ? null : [...command.roleIds],
    [...command.effectKinds],
    [...command.memberIds],
    command.validFrom,
    command.validUntil,
    command.consentSha256,
    command.actorMemberId,
    command.idempotencyKey,
    command.correlationId,
  ],
});

export const revokeAuthorizationDoor = (
  command: Readonly<{
    authorizationId: string;
    reasonCode: string;
    actorMemberId: string;
    idempotencyKey: string;
    correlationId: string;
  }>,
): LinkedInDeliveryAuthorityDoorCall => ({
  statement: `select private.revoke_linkedin_delivery_authorization(
    $1::uuid,$2::text,$3::uuid,$4::uuid,$5::uuid
  ) as result`,
  parameters: [
    command.authorizationId,
    command.reasonCode,
    command.actorMemberId,
    command.idempotencyKey,
    command.correlationId,
  ],
});

export const loadAuthorityDoor = (
  command: Readonly<{ companyId: string; physicalSenderId: string }>,
): LinkedInDeliveryAuthorityDoorCall => ({
  statement: `select private.load_linkedin_delivery_authority(
    $1::uuid,$2::uuid
  ) as result`,
  parameters: [command.companyId, command.physicalSenderId],
});

export const loadStatusDoor = (
  command: Readonly<{ companyId: string; physicalSenderId: string }>,
): LinkedInDeliveryAuthorityDoorCall => ({
  statement: `select private.load_linkedin_delivery_status(
    $1::uuid,$2::uuid
  ) as result`,
  parameters: [command.companyId, command.physicalSenderId],
});
