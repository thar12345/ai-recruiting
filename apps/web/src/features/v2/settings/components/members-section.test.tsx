import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  sampleSettings,
  sampleSettingsConflictEmail,
  sampleSettingsFailEmail,
} from "../../sample-data/settings";
import { SettingsScreen } from "./settings-screen";

const members = englishMessages.Product.Settings.members;

function renderMembers() {
  return renderWithIntl(
    <SettingsScreen data={sampleSettings} initialSection="members" />,
  );
}

function emailInput() {
  return screen.getByRole("textbox", { name: members.form.email });
}

function addButton() {
  return screen.getByRole("button", {
    name: new RegExp(
      `^(?:${members.form.submit}|${members.form.pending})$`,
      "u",
    ),
  });
}

function memberList() {
  return screen.getByRole("list", {
    name: englishMessages.V2.Settings.members.listLabel,
  });
}

function submitEmail(value: string) {
  fireEvent.change(emailInput(), { target: { value } });
  fireEvent.click(addButton());
}

async function finishRequest() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(600);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the member allowlist", () => {
  it("lists four members with their dates, and a Remove button for all but you", () => {
    renderMembers();
    const rows = within(memberList()).getAllByRole("listitem");

    expect(rows).toHaveLength(4);
    expect(rows[0]).toHaveTextContent("you@example.com");
    expect(rows[0]).toHaveTextContent("Added Sep 2, 2026");
    expect(within(rows[0]!).getByText(members.current)).toBeInTheDocument();
    expect(within(rows[0]!).queryByRole("button")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove alex@example.com" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Remove / })).toHaveLength(3);
  });

  it("shows the field error and makes no request for an invalid email", async () => {
    renderMembers();

    submitEmail("not an email");
    await act(async () => {});

    expect(emailInput()).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent(
      members.feedback.invalidEmail,
    );
    expect(emailInput()).toHaveFocus();
    expect(addButton()).toHaveTextContent(members.form.submit);
    expect(within(memberList()).getAllByRole("listitem")).toHaveLength(4);
  });

  it("disables the buttons and shows the pending text while a request runs", async () => {
    renderMembers();

    submitEmail("new@example.com");

    expect(addButton()).toHaveTextContent(members.form.pending);
    expect(addButton()).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.getByRole("button", { name: "Remove alex@example.com" }),
    ).toHaveAttribute("aria-disabled", "true");

    await finishRequest();

    expect(addButton()).toHaveTextContent(members.form.submit);
    expect(addButton()).not.toHaveAttribute("aria-disabled", "true");
  });

  it("adds a member as added just now, clears the field and counts five", async () => {
    renderMembers();

    submitEmail("New@example.com");
    await finishRequest();

    expect(screen.getByRole("status")).toHaveTextContent(
      members.feedback.added,
    );
    expect(within(memberList()).getAllByRole("listitem")).toHaveLength(5);
    expect(within(memberList()).getByText("new@example.com")).toBeVisible();
    expect(
      within(memberList()).getByText(
        englishMessages.V2.Settings.members.addedJustNow,
      ),
    ).toBeVisible();
    expect(emailInput()).toHaveValue("");
    expect(emailInput()).toHaveFocus();
    expect(
      screen.getByRole("tab", { name: /^Member allowlist/u }),
    ).toHaveTextContent("5 active");
  });

  it("reports an email that already has access, and keeps the list", async () => {
    renderMembers();

    submitEmail("alex@example.com");
    await finishRequest();

    expect(screen.getByRole("status")).toHaveTextContent(
      members.feedback.alreadyActive,
    );
    expect(within(memberList()).getAllByRole("listitem")).toHaveLength(4);
  });

  it("restores an email whose access was removed", async () => {
    renderMembers();

    submitEmail("riley@example.com");
    await finishRequest();

    expect(screen.getByRole("status")).toHaveTextContent(
      members.feedback.reactivated,
    );
    expect(within(memberList()).getByText("riley@example.com")).toBeVisible();
  });

  it("announces the conflict and the failure as alerts and keeps the typed email", async () => {
    renderMembers();

    submitEmail(sampleSettingsConflictEmail);
    await finishRequest();

    expect(screen.getByRole("alert")).toHaveTextContent(
      members.feedback.conflict,
    );

    submitEmail(sampleSettingsFailEmail);
    await finishRequest();

    expect(screen.getByRole("alert")).toHaveTextContent(
      members.feedback.unavailable,
    );
    expect(emailInput()).toHaveValue(sampleSettingsFailEmail);
    expect(within(memberList()).getAllByRole("listitem")).toHaveLength(4);
  });

  it("removes a member, announces it, moves focus to the field and counts three", async () => {
    renderMembers();
    const remove = screen.getByRole("button", {
      name: "Remove sam@example.com",
    });

    fireEvent.click(remove);

    expect(
      screen.getByRole("button", { name: "Removing sam@example.com" }),
    ).toHaveTextContent(members.removePending);

    await finishRequest();

    expect(screen.getByRole("status")).toHaveTextContent(
      members.feedback.revoked,
    );
    expect(within(memberList()).queryByText("sam@example.com")).toBeNull();
    expect(emailInput()).toHaveFocus();
    expect(
      screen.getByRole("tab", { name: /^Member allowlist/u }),
    ).toHaveTextContent("3 active");
  });

  it("keeps the changed list when the member switches section and back", async () => {
    renderMembers();

    fireEvent.click(
      screen.getByRole("button", { name: "Remove sam@example.com" }),
    );
    await finishRequest();
    fireEvent.click(screen.getByRole("tab", { name: /^Connections/u }));
    fireEvent.click(screen.getByRole("tab", { name: /^Member allowlist/u }));

    expect(within(memberList()).getAllByRole("listitem")).toHaveLength(3);
  });
});
