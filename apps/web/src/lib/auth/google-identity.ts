import "server-only";

import {
  normalizeMemberEmail,
  type NormalizedMemberEmail,
  type VerifiedGoogleMemberIdentity,
  type VerifiedGoogleMemberReference,
} from "@provena/domain";
import { z } from "zod";

const googleProviderMetadataSchema = z.object({
  provider: z.literal("google"),
  providers: z.tuple([z.literal("google")]),
});

const canonicalMemberEmailSchema = z.string().transform((value, context) => {
  const result = normalizeMemberEmail(value);
  if (!result.ok) {
    context.addIssue({
      code: "custom",
      message: "Invalid member email.",
    });
    return z.NEVER;
  }

  return result.value;
});

const googleUserMetadataSchema = z.object({
  avatar_url: z.unknown().optional(),
  email: canonicalMemberEmailSchema,
  email_verified: z.literal(true),
  full_name: z.unknown().optional(),
  name: z.unknown().optional(),
  picture: z.unknown().optional(),
});

const googleUserSchema = z.object({
  app_metadata: googleProviderMetadataSchema,
  aud: z.literal("authenticated"),
  email: canonicalMemberEmailSchema,
  email_confirmed_at: z.iso.datetime({ offset: true }),
  id: z.uuid(),
  identities: z
    .array(
      z.object({
        provider: z.literal("google"),
      }),
    )
    .min(1),
  is_anonymous: z.literal(false),
  role: z.literal("authenticated"),
  user_metadata: googleUserMetadataSchema,
});

// A signed access token carries no identities[] or email_confirmed_at, so the
// claims form checks the provider and verified-email evidence the token does
// hold. Signature and expiry are verified before this runs; aud, role, issuer,
// anonymity and the Google-only shape are checked here.
function googleClaimsSchema(expectedIssuer: string) {
  return z.object({
    app_metadata: googleProviderMetadataSchema,
    aud: z.literal("authenticated"),
    email: canonicalMemberEmailSchema,
    exp: z.number().finite(),
    is_anonymous: z.literal(false),
    iss: z.literal(expectedIssuer),
    role: z.literal("authenticated"),
    session_id: z.uuid(),
    sub: z.uuid(),
    user_metadata: z.object({
      email: canonicalMemberEmailSchema,
      email_verified: z.literal(true),
    }),
  });
}

const safeProfileCharacterPattern = /\p{C}/u;
const maximumDisplayNameLength = 200;
const maximumAvatarUrlLength = 2_048;

function matchingEmail(
  email: NormalizedMemberEmail,
  metadataEmail: NormalizedMemberEmail,
): boolean {
  return email === metadataEmail;
}

function safeDisplayName(...candidates: readonly unknown[]): string | null {
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const trimmed = candidate.trim();
    if (
      trimmed.length > 0 &&
      Array.from(trimmed).length <= maximumDisplayNameLength &&
      !safeProfileCharacterPattern.test(trimmed)
    ) {
      return trimmed;
    }
  }

  return null;
}

function safeAvatarUrl(...candidates: readonly unknown[]): string | null {
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const trimmed = candidate.trim();
    if (
      trimmed.length === 0 ||
      trimmed.length > maximumAvatarUrlLength ||
      safeProfileCharacterPattern.test(trimmed)
    ) {
      continue;
    }

    try {
      const url = new URL(trimmed);
      if (
        url.protocol === "https:" &&
        url.username === "" &&
        url.password === ""
      ) {
        return url.href;
      }
    } catch {
      // Invalid optional provider profile data is omitted, not authoritative.
    }
  }

  return null;
}

export function parseVerifiedGoogleUser(
  value: unknown,
): VerifiedGoogleMemberIdentity | null {
  const result = googleUserSchema.safeParse(value);
  if (
    !result.success ||
    !matchingEmail(result.data.email, result.data.user_metadata.email)
  ) {
    return null;
  }

  return Object.freeze({
    authUserId: result.data.id,
    avatarUrl: safeAvatarUrl(
      result.data.user_metadata.avatar_url,
      result.data.user_metadata.picture,
    ),
    displayName: safeDisplayName(
      result.data.user_metadata.full_name,
      result.data.user_metadata.name,
    ),
    email: result.data.email,
  });
}

/** Project verified access-token claims into the reference the Member check needs. */
export function parseVerifiedGoogleClaims(
  value: unknown,
  expectedIssuer: string,
): VerifiedGoogleMemberReference | null {
  const result = googleClaimsSchema(expectedIssuer).safeParse(value);
  if (
    !result.success ||
    !matchingEmail(result.data.email, result.data.user_metadata.email)
  ) {
    return null;
  }

  return Object.freeze({
    authUserId: result.data.sub,
    email: result.data.email,
  });
}
