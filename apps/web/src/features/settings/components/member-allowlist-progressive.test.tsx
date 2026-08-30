import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MemberMutationState } from "@/features/settings/member-action-state";

const mocks = vi.hoisted(
  (): {
    addMemberAction: ReturnType<typeof vi.fn>;
    addState: MemberMutationState;
    revokeMemberAction: ReturnType<typeof vi.fn>;
    revokeState: MemberMutationState;
  } => ({
    addMemberAction: vi.fn(),
    addState: { status: "idle" },
    revokeMemberAction: vi.fn(),
    revokeState: { status: "idle" },
  }),
);

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useActionState(action: unknown) {
      if (action === mocks.addMemberAction) {
        return [mocks.addState, vi.fn(), false] as const;
      }
      if (action === mocks.revokeMemberAction) {
        return [mocks.revokeState, vi.fn(), false] as const;
      }
      throw new Error("Unexpected Member action.");
    },
  };
});

vi.mock("@/features/settings/member-actions", () => ({
  addMemberAction: mocks.addMemberAction,
  revokeMemberAction: mocks.revokeMemberAction,
}));

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { MemberAllowlist, type SettingsMember } from "./member-allowlist";

const member: SettingsMember = Object.freeze({
  avatarUrl: null,
  displayName: "Ada Lovelace",
  email: "ada@example.com",
  id: "00000000-0000-4000-8000-000000000101",
  initials: "AL",
  lockVersion: "3",
});
const feedback = englishMessages.Product.Settings.members.feedback;

describe("MemberAllowlist progressive action feedback", () => {
  beforeEach(() => {
    mocks.addState = { status: "idle" };
    mocks.revokeState = { status: "idle" };
  });

  it("renders a returned add failure before a client submission marker exists", () => {
    mocks.addState = { code: "invalid-email", status: "error" };

    renderWithIntl(
      <MemberAllowlist currentMemberId={member.id} members={[member]} />,
    );

    expect(screen.getByText(feedback.invalidEmail)).toBeInTheDocument();
  });

  it("renders a returned revoke failure before a client submission marker exists", () => {
    mocks.revokeState = { code: "last-active", status: "error" };

    renderWithIntl(
      <MemberAllowlist currentMemberId={member.id} members={[member]} />,
    );

    expect(screen.getByText(feedback.lastActive)).toBeInTheDocument();
  });
});
