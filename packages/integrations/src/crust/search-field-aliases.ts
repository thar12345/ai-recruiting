import { sourcingCrustResponseAliasManifestV1 } from "@provena/contracts";

/** Keep durable field identities stable while translating the Search wire path. */
export function crustSearchFieldPath(field: string): string {
  return field === "professional_network.profile_picture_permalink"
    ? sourcingCrustResponseAliasManifestV1.identity.photoUrl
    : field;
}
