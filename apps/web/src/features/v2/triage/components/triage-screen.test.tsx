import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import * as simulate from "../../sample-data/simulate";
import { sampleTriageSendFailureText } from "../../sample-data/triage";
import * as shellProvider from "../../shell/v2-shell-provider";
import type { TriageView } from "../triage-search-params";
import { TriageScreen } from "./triage-screen";

vi.mock("../../shell/v2-shell-provider", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../shell/v2-shell-provider")>();

  return { ...actual, useV2Shell: vi.fn() };
});

vi.mock("../../sample-data/simulate", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../sample-data/simulate")>();

  return {
    ...actual,
    simulateSampleRequest: vi.fn(actual.simulateSampleRequest),
  };
});

const triage = englishMessages.V2.Triage;
const setHeldReplyCount = vi.fn();

function renderScreen(
  options: {
    companyId?: "string" | "northwind" | "lumen" | "harbor" | null;
    view?: TriageView;
  } = {},
) {
  return renderWithIntl(
    <TriageScreen
      initialFocus={{ companyId: options.companyId ?? null, roleId: null }}
      initialView={options.view ?? "held"}
    />,
  );
}

async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(600);
  });
}

function viewButton(name: string) {
  return screen.getByRole("button", { name });
}

function row(name: string) {
  return screen.getByRole("button", { name: new RegExp(name, "u") });
}

describe("TriageScreen", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setHeldReplyCount.mockClear();
    vi.mocked(simulate.simulateSampleRequest).mockClear();
    vi.mocked(shellProvider.useV2Shell).mockReturnValue({
      heldReplyCount: 2,
      setHeldReplyCount,
      showToast: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens on Held with Priya selected and the held panel", () => {
    renderScreen();

    expect(
      screen.getAllByRole("heading", { level: 1, name: triage.title }),
    ).toHaveLength(1);
    expect(viewButton("Held for you 2")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(viewButton("Answered by AI 5")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(
      screen.getByRole("list", { name: triage.list.heldLabel }),
    ).toBeVisible();
    expect(row("Priya Raman")).toHaveAttribute("aria-current", "true");
    expect(
      screen.getByRole("heading", { level: 2, name: "Priya Raman" }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 3, name: triage.held.heading }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: triage.held.sendDraft }),
    ).toBeVisible();
    expect(setHeldReplyCount).toHaveBeenLastCalledWith(2);
  });

  it("shows an answered thread with its Used facts and no send controls", () => {
    renderScreen({ view: "answered" });

    expect(row("Aiko Tanaka")).toHaveAttribute("aria-current", "true");
    expect(screen.getByText("Role Brain · Salary band")).toBeVisible();
    expect(screen.getByText("Role Brain · Location rule")).toBeVisible();
    for (const name of [
      triage.held.sendDraft,
      triage.held.writeOwn,
      triage.held.askClient,
    ]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(
      screen.getByText(/Read-only\. The AI sent this on its own/u),
    ).toBeVisible();
  });

  it("ends the lock note with the opt-out outcome", () => {
    renderScreen({ view: "answered" });
    fireEvent.click(row("Marcus Hill"));

    expect(screen.getByText(/Added to do-not-contact\.$/u)).toBeVisible();
    expect(screen.queryByText(/Used:/u)).toBeNull();
  });

  it("sends the draft once on a double click and moves the reply to Answered", async () => {
    renderScreen();
    const send = screen.getByRole("button", { name: triage.held.sendDraft });

    fireEvent.click(send);
    fireEvent.click(send);
    expect(
      screen.getByRole("button", { name: triage.held.sending }),
    ).toHaveAttribute("aria-disabled", "true");
    await settle();

    expect(simulate.simulateSampleRequest).toHaveBeenCalledTimes(1);
    expect(viewButton("Held for you 1")).toBeVisible();
    expect(viewButton("Answered by AI 6")).toBeVisible();
    expect(setHeldReplyCount).toHaveBeenLastCalledWith(1);
    expect(row("Daniel Reyes")).toHaveAttribute("aria-current", "true");
    const note = screen.getByRole("status");
    expect(note).toHaveTextContent("Reply sent to Priya.");
    expect(note).toHaveFocus();

    fireEvent.click(viewButton("Answered by AI 6"));
    expect(row("Priya Raman")).toHaveAttribute("aria-current", "true");
    expect(screen.getByText("Answered by you")).toBeVisible();
    expect(
      screen.getByText(/Sent by you \(AI draft\) · just now/u),
    ).toBeVisible();
    expect(screen.getByText(triage.thread.readOnlyYou)).toBeVisible();
  });

  it("sends an own reply, and rejects an empty one in the field", async () => {
    renderScreen();

    fireEvent.click(screen.getByRole("button", { name: triage.held.writeOwn }));
    const field = screen.getByRole("textbox", { name: triage.held.ownLabel });
    expect(field).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: triage.held.send }));
    expect(screen.getByText(triage.held.ownRequired)).toBeVisible();
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveFocus();
    expect(simulate.simulateSampleRequest).not.toHaveBeenCalled();

    fireEvent.change(field, { target: { value: "  Happy to talk.  " } });
    expect(screen.queryByText(triage.held.ownRequired)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: triage.held.send }));
    await settle();

    expect(setHeldReplyCount).toHaveBeenLastCalledWith(1);
    fireEvent.click(viewButton("Answered by AI 6"));
    expect(screen.getByText("Happy to talk.")).toBeVisible();
    expect(screen.getByText("Sent by you · just now")).toBeVisible();
  });

  it("keeps the reply held and says so when the own reply is the failure text", async () => {
    renderScreen();

    fireEvent.click(screen.getByRole("button", { name: triage.held.writeOwn }));
    fireEvent.change(
      screen.getByRole("textbox", { name: triage.held.ownLabel }),
      { target: { value: sampleTriageSendFailureText } },
    );
    fireEvent.click(screen.getByRole("button", { name: triage.held.send }));
    await settle();

    expect(screen.getByRole("alert")).toHaveTextContent(triage.held.sendFailed);
    expect(viewButton("Held for you 2")).toBeVisible();
    expect(setHeldReplyCount).toHaveBeenLastCalledWith(2);
    expect(
      screen.getByRole("textbox", { name: triage.held.ownLabel }),
    ).toHaveValue(sampleTriageSendFailureText);
  });

  it("returns focus to Write my own reply when the form is cancelled", () => {
    renderScreen();

    fireEvent.click(screen.getByRole("button", { name: triage.held.writeOwn }));
    fireEvent.click(screen.getByRole("button", { name: triage.held.cancel }));

    expect(screen.queryByRole("textbox")).toBeNull();
    expect(
      screen.getByRole("button", { name: triage.held.writeOwn }),
    ).toHaveFocus();
  });

  it("closes the form when another reply is selected", () => {
    renderScreen();

    fireEvent.click(screen.getByRole("button", { name: triage.held.writeOwn }));
    fireEvent.click(row("Daniel Reyes"));

    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("asks the client in Slack once and keeps the reply held", () => {
    renderScreen();

    fireEvent.click(
      screen.getByRole("button", { name: triage.held.askClient }),
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Asked the client in Slack about Priya's questions.",
    );
    const asked = screen.getByRole("button", { name: triage.held.asked });
    expect(asked).toHaveAttribute("aria-disabled", "true");
    expect(viewButton("Held for you 2")).toBeVisible();

    fireEvent.click(asked);
    expect(setHeldReplyCount).toHaveBeenLastCalledWith(2);
    expect(simulate.simulateSampleRequest).not.toHaveBeenCalled();
  });

  it("moves the label press and the list tag, and says the Member set it", () => {
    renderScreen();
    const group = screen.getByRole("group", { name: triage.labels.group });

    expect(screen.getByText(triage.labels.setByAi)).toBeVisible();
    fireEvent.click(within(group).getByRole("button", { name: "Other" }));

    expect(
      within(group).getByRole("button", { name: "Other" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(group).getByRole("button", { name: "Interested" }),
    ).toHaveAttribute("aria-pressed", "false");
    expect(within(row("Priya Raman")).getByText("Other")).toBeVisible();
    expect(screen.getByText(triage.labels.setByYou)).toBeVisible();
  });

  it("filters to one company", () => {
    renderScreen({ companyId: "northwind" });

    expect(viewButton("Held for you 1")).toBeVisible();
    expect(viewButton("Answered by AI 2")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Priya Raman/u })).toBeNull();
  });

  it("says nothing is held for a company with nothing held", () => {
    renderScreen({ companyId: "lumen" });

    expect(screen.getByText(triage.empty.heldFocus)).toBeVisible();
    expect(viewButton("Answered by AI 1")).toBeVisible();
  });

  it("shows no replies for a company with no roles", () => {
    renderScreen({ companyId: "harbor" });

    expect(screen.getByText(triage.empty.heldFocus)).toBeVisible();
    fireEvent.click(viewButton("Answered by AI 0"));
    expect(screen.getByText(triage.empty.answered)).toBeVisible();
  });

  it("says the AI is answering everything once both held replies are sent", async () => {
    renderScreen();

    fireEvent.click(
      screen.getByRole("button", { name: triage.held.sendDraft }),
    );
    await settle();
    fireEvent.click(
      screen.getByRole("button", { name: triage.held.sendDraft }),
    );
    await settle();

    expect(screen.getByText(triage.empty.heldAll)).toBeVisible();
    expect(setHeldReplyCount).toHaveBeenLastCalledWith(0);
    expect(viewButton("Answered by AI 7")).toBeVisible();
  });
});
