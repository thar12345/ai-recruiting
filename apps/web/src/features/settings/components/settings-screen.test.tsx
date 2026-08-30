import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/features/settings/member-actions", () => ({
  addMemberAction: vi.fn(),
  revokeMemberAction: vi.fn(),
}));

import { renderWithIntl } from "@/test/render-with-intl";

import { SettingsScreen } from "./settings-screen";

describe("SettingsScreen", () => {
  it("keeps fixture provider status visible when the member dependency fails", () => {
    renderWithIntl(
      <SettingsScreen
        currentMemberId="00000000-0000-4000-8000-000000000101"
        members={null}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Member access is temporarily unavailable. Try again.",
    );
    expect(screen.getByText("Instantly")).toBeInTheDocument();
    expect(screen.getByText("HeyReach")).toBeInTheDocument();
    expect(screen.getByText("Slack — Provena agent")).toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: "Google email" }),
    ).not.toBeInTheDocument();
  });
});
