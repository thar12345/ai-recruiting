/**
 * Query paths and response property names are not symmetric for this one
 * field; the wire response nests the profile photo under the same
 * `basic_profile` object every other identity field uses.
 */
const crustProfilePhotoUrlResponseField =
  "basic_profile.profile_picture_permalink";

/** Keep durable field identities stable while translating the Search wire path. */
export function crustSearchFieldPath(field: string): string {
  return field === "professional_network.profile_picture_permalink"
    ? crustProfilePhotoUrlResponseField
    : field;
}
