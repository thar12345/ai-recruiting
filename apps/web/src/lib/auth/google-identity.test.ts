// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { parseVerifiedGoogleUser } from "./google-identity";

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
