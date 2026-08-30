import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  addMemberAction: vi.fn(),
  revokeMemberAction: vi.fn(),
}));

vi.mock("@/features/settings/member-actions", () => ({
  addMemberAction: mocks.addMemberAction,
  revokeMemberAction: mocks.revokeMemberAction,
}));

import { renderWithIntl } from "@/test/render-with-intl";

import { MemberAllowlist, type SettingsMember } from "./member-allowlist";

const currentMember: SettingsMember = Object.freeze({
  avatarUrl: "https://images.example.test/current.png",
  displayName: "Ada Lovelace",
  email: "ada@example.com",
  id: "00000000-0000-4000-8000-000000000101",
  initials: "AL",
  lockVersion: "3",
});
const otherMember: SettingsMember = Object.freeze({
  avatarUrl: null,
  displayName: null,
  email: "grace@example.com",
  id: "00000000-0000-4000-8000-000000000102",
  initials: "P",
  lockVersion: "5",
});

describe("MemberAllowlist", () => {
  beforeEach(() => {
    mocks.addMemberAction.mockReset();
    mocks.revokeMemberAction.mockReset();
    mocks.addMemberAction.mockResolvedValue({ status: "idle" });
    mocks.revokeMemberAction.mockResolvedValue({ status: "idle" });
  });

  it("renders the authoritative members and accessible controls", () => {
    renderWithIntl(
      <MemberAllowlist
        currentMemberId={currentMember.id}
        members={[currentMember, otherMember]}
      />,
    );

    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.getByText("ada@example.com")).toBeInTheDocument();
    expect(screen.getByText("grace@example.com")).toBeInTheDocument();
    expect(screen.getByText("You")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove ada@example.com" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove grace@example.com" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: "Google email" }),
    ).toHaveAttribute("type", "email");
    expect(
      screen.getByRole("button", { name: "Add member" }),
    ).toBeInTheDocument();
  });

  it("renders the catalogue-backed empty state", () => {
    renderWithIntl(
      <MemberAllowlist currentMemberId={currentMember.id} members={[]} />,
    );

    expect(screen.getByText("No active members")).toBeInTheDocument();
    expect(
      screen.getByText("Add a Google email to grant access."),
    ).toBeInTheDocument();
  });

  it("exposes the submitted row as pending and prevents overlap", async () => {
    let finishSubmission:
      ((state: { code: "conflict"; status: "error" }) => void) | undefined;
    const submission = new Promise<{ code: "conflict"; status: "error" }>(
      (resolve) => {
        finishSubmission = resolve;
      },
    );
    mocks.revokeMemberAction.mockReturnValueOnce(submission);
    const view = renderWithIntl(
      <MemberAllowlist
        currentMemberId={currentMember.id}
        members={[currentMember, otherMember]}
      />,
    );
    const removeOther = screen.getByRole("button", {
      name: "Remove grace@example.com",
    });

    fireEvent.click(removeOther);
    await expect(
      screen.findByRole("button", { name: "Removing grace@example.com" }),
    ).resolves.toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Remove ada@example.com" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("textbox", { name: "Google email" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add member" })).toBeDisabled();

    view.unmount();
    await act(async () => {
      finishSubmission?.({ code: "conflict", status: "error" });
      await submission;
    });
  });
});
