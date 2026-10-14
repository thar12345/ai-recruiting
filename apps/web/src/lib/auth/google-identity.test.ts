// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  parseVerifiedGoogleClaims,
  parseVerifiedGoogleUser,
} from "./google-identity";

const authUserId = "00000000-0000-4000-8000-000000000101";

function googleUser() {
  return {
    app_metadata: { provider: "google", providers: ["google"] },
    aud: "authenticated",
    created_at: "2026-08-30T12:00:00.000Z",
    email: "Member@Example.com",
    email_confirmed_at: "2026-08-30T12:00:00.000Z",
    id: authUserId,
    identities: [{ id: "provider-id", provider: "google" }],
    is_anonymous: false,
    role: "authenticated",
    user_metadata: {
      avatar_url: "https://images.example.test/avatar.png",
      email: "member@example.com",
      email_verified: true,
      full_name: "  Ada Lovelace  ",
      provider_id: "google-provider-id",
    },
  };
}

describe("verified Google identity parsing", () => {
  it("projects a confirmed singleton-Google user into the domain identity", () => {
    expect(parseVerifiedGoogleUser(googleUser())).toEqual({
      authUserId,
      avatarUrl: "https://images.example.test/avatar.png",
      displayName: "Ada Lovelace",
      email: "member@example.com",
    });
  });

  it.each([
    ["an unconfirmed email", { email_confirmed_at: undefined }],
    ["an anonymous user", { is_anonymous: true }],
    ["the wrong audience", { aud: "anon" }],
  ])("rejects %s", (_label, override) => {
    expect(
      parseVerifiedGoogleUser({ ...googleUser(), ...override }),
    ).toBeNull();
  });

  it("rejects mixed providers and an unverified provider email", () => {
    expect(
      parseVerifiedGoogleUser({
        ...googleUser(),
        app_metadata: {
          provider: "google",
          providers: ["google", "email"],
        },
      }),
    ).toBeNull();
    expect(
      parseVerifiedGoogleUser({
        ...googleUser(),
        user_metadata: {
          ...googleUser().user_metadata,
          email_verified: false,
        },
      }),
    ).toBeNull();
  });

  it("rejects mismatched provider email metadata", () => {
    expect(
      parseVerifiedGoogleUser({
        ...googleUser(),
        user_metadata: {
          ...googleUser().user_metadata,
          email: "other@example.com",
        },
      }),
    ).toBeNull();
  });

  it("omits unsafe optional profile data without weakening identity", () => {
    const user = googleUser();
    user.user_metadata.full_name = "Unsafe\nName";
    user.user_metadata.avatar_url = "http://images.example.test/avatar.png";

    expect(parseVerifiedGoogleUser(user)).toEqual({
      authUserId,
      avatarUrl: null,
      displayName: null,
      email: "member@example.com",
    });
  });
});

const issuer = "http://127.0.0.1:54321/auth/v1";
const sessionId = "00000000-0000-4000-8000-000000000301";

function googleClaims() {
  return {
    app_metadata: { provider: "google", providers: ["google"] },
    aud: "authenticated",
    email: "Member@Example.com",
    exp: 1_800_000_000,
    is_anonymous: false,
    iss: issuer,
    role: "authenticated",
    session_id: sessionId,
    sub: authUserId,
    user_metadata: {
      email: "member@example.com",
      email_verified: true,
      full_name: "Ada Lovelace",
    },
  };
}

describe("verified Google claims parsing", () => {
  it("projects canonical singleton-Google claims into the Member reference", () => {
    expect(parseVerifiedGoogleClaims(googleClaims(), issuer)).toEqual({
      authUserId,
      email: "member@example.com",
    });
  });

  it.each([
    ["a non-object", null],
    ["a non-UUID subject", { sub: "not-a-uuid" }],
    ["a missing subject", { sub: undefined }],
    ["the wrong audience", { aud: "anon" }],
    ["the wrong role", { role: "service_role" }],
    ["an anonymous user", { is_anonymous: true }],
    ["a missing anonymity claim", { is_anonymous: undefined }],
    ["a non-canonical email", { email: "not an email" }],
    ["a missing email", { email: undefined }],
    ["a different issuer", { iss: "https://other.supabase.co/auth/v1" }],
    ["an issuer with a trailing slash", { iss: `${issuer}/` }],
    ["a missing issuer", { iss: undefined }],
    ["a non-UUID session id", { session_id: "session" }],
    ["a missing session id", { session_id: undefined }],
    ["a non-numeric expiry", { exp: "1800000000" }],
    ["a missing expiry", { exp: undefined }],
    [
      "a non-Google provider",
      { app_metadata: { provider: "email", providers: ["email"] } },
    ],
    [
      "mixed providers",
      { app_metadata: { provider: "google", providers: ["google", "email"] } },
    ],
    ["missing app metadata", { app_metadata: undefined }],
    ["missing user metadata", { user_metadata: undefined }],
    [
      "an unverified provider email",
      { user_metadata: { email: "member@example.com", email_verified: false } },
    ],
    [
      "a missing verification claim",
      { user_metadata: { email: "member@example.com" } },
    ],
    [
      "a provider email that differs from the account email",
      {
        user_metadata: { email: "other@example.com", email_verified: true },
      },
    ],
  ])("rejects %s", (_label, override) => {
    const claims =
      override === null ? null : { ...googleClaims(), ...override };
    expect(parseVerifiedGoogleClaims(claims, issuer)).toBeNull();
  });

  it("rejects claims issued for another expected issuer", () => {
    expect(
      parseVerifiedGoogleClaims(
        googleClaims(),
        "https://project.supabase.co/auth/v1",
      ),
    ).toBeNull();
  });
});
