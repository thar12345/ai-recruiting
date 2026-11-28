import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { emailThreadSamples } from "@/features/v2/sample-data/chat/email-thread";
import { renderWithIntl } from "@/test/render-with-intl";

import { V2ChatPart } from "../chat-part";
import { recordingV2ChatPartActions } from "../recording-actions";
import { EmailThreadPart } from "./email-thread-part";

function renderThread(data: Parameters<typeof EmailThreadPart>[0]["data"]) {
  const { actions, calls } = recordingV2ChatPartActions();
  renderWithIntl(<EmailThreadPart data={data} actions={actions} />);

  return calls;
}

describe("EmailThreadPart", () => {
  it("shows a held thread with its reason and the missing topics", () => {
    renderThread(emailThreadSamples.held);

    expect(
      screen.getByRole("heading", {
        level: 3,
        name: /Email thread\s+Founding Engineer at String/u,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("Interested")).toBeInTheDocument();
    expect(screen.getByText("Label:")).toBeInTheDocument();

    const thread = screen.getByRole("list", {
      name: "Conversation with Priya Raman",
    });
    expect(within(thread).getAllByRole("listitem")).toHaveLength(2);
    expect(within(thread).getByText("Your Name")).toBeInTheDocument();
    expect(within(thread).getByText("Priya Raman")).toBeInTheDocument();
    expect(
      within(thread).getByText(
        "Step 1 · sent by the AI from the approved template · 24 Nov",
      ),
    ).toBeInTheDocument();
    expect(within(thread).getByText("Today, 09:14")).toBeInTheDocument();

    expect(screen.getByText("Held")).toBeInTheDocument();
    expect(screen.getByText(/the AI won't guess/u)).toBeInTheDocument();
    const missing = screen.getByRole("list", { name: "Not in the Brains:" });
    expect(
      within(missing)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["4-day week", "Visa sponsorship for family"]);
    expect(screen.queryByText("AI answer used:")).not.toBeInTheDocument();
  });

  it("shows an answered thread with the Brain items the AI used", () => {
    renderThread(emailThreadSamples.answered);

    expect(screen.getByText("Question")).toBeInTheDocument();
    expect(screen.getByText("AI on your behalf")).toBeInTheDocument();
    expect(
      screen.getByText("Yesterday, 16:41 · sent automatically"),
    ).toBeInTheDocument();
    expect(screen.getByText("Yesterday, 16:40")).toBeInTheDocument();
    const used = screen.getByRole("list", { name: "AI answer used:" });
    expect(
      within(used)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Company Brain › Location", "Role Brain › Working pattern"]);
    expect(screen.queryByText("Held")).not.toBeInTheDocument();
    expect(screen.queryByText("Your Name")).not.toBeInTheDocument();
  });

  it("shows a suppressed thread with the do-not-contact notice and nothing to act on", () => {
    renderThread(emailThreadSamples.suppressed);

    expect(screen.getByText("Do not contact")).toBeInTheDocument();
    expect(
      screen.getByText(/Marcus Hill is on the do-not-contact list/u),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/^Step 2 · sent by the AI · /u),
    ).toBeInTheDocument();
    expect(screen.getByText("24 Nov, 16:58")).toBeInTheDocument();
    expect(screen.queryByText("Held")).not.toBeInTheDocument();
    expect(screen.queryByText("AI answer used:")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("leaves out our message when the thread starts with the reply", () => {
    renderThread(emailThreadSamples.heldReplyOnly);

    expect(screen.queryByText("Your Name")).not.toBeInTheDocument();
    expect(screen.getByText("Held")).toBeInTheDocument();
  });

  it("calls no action", () => {
    for (const data of Object.values(emailThreadSamples)) {
      const calls = renderThread(data);

      expect(Object.values(calls).every((list) => list.length === 0)).toBe(
        true,
      );
    }
  });
});

describe("an invalid email thread", () => {
  const { actions } = recordingV2ChatPartActions();
  const valid = emailThreadSamples.answered;
  const invalid: readonly [string, unknown][] = [
    ["no messages", { ...valid, messages: [] }],
    [
      "no used items",
      { ...valid, outcome: { status: "answered", usedItems: [] } },
    ],
    ["an unknown label", { ...valid, label: "angry" }],
    [
      "an unknown sender",
      { ...valid, messages: [{ sender: "bot", body: "Hi", sentAt: 1 }] },
    ],
    [
      "an outbound message with no step",
      {
        ...valid,
        messages: [{ sender: "us", body: "Hi", sentAt: 1, source: "ai" }],
      },
    ],
    ["an unknown outcome", { ...valid, outcome: { status: "lost" } }],
  ];

  it.each(invalid)("renders unsupported for %s", (_name, data) => {
    const { container } = renderWithIntl(
      <V2ChatPart part={{ kind: "email-thread", data }} actions={actions} />,
    );

    expect(
      container.querySelector('[data-part-kind="unsupported"]'),
    ).not.toBeNull();
  });
});
