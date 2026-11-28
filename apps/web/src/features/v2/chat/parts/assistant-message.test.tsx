import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { v2ChatReply } from "@/features/v2/sample-data/chat/helpers";
import { noticeSample } from "@/features/v2/sample-data/chat/notice";
import { resultListSample } from "@/features/v2/sample-data/chat/result-list";
import { roleSummarySample } from "@/features/v2/sample-data/chat/role-summary";
import { v2Href, v2Routes } from "@/features/v2/shell/routes";
import { renderWithIntl } from "@/test/render-with-intl";

import { V2ChatAssistantMessageView } from "./assistant-message";
import { chatPart } from "./part-schemas";
import { recordingV2ChatPartActions } from "./recording-actions";

const message = englishMessages.V2.Chat.message;

function before(first: Element, second: Element): boolean {
  return Boolean(
    first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
}

describe("V2ChatAssistantMessageView", () => {
  it("renders Checked, text, parts in order, note, Open in, then Next", () => {
    const { actions } = recordingV2ChatPartActions();
    const { container } = renderWithIntl(
      <V2ChatAssistantMessageView
        actions={actions}
        message={v2ChatReply({
          checked: ["Review queue"],
          text: "The answer text.",
          parts: [
            chatPart("role-summary", roleSummarySample),
            chatPart("result-list", resultListSample),
            chatPart("notice", noticeSample),
          ],
          note: "The closing note.",
          openIn: [{ screen: "sourcing", company: "string", role: "fe" }],
          followUps: ["How is this role doing?"],
        })}
      />,
    );
    const parts = [
      ...container.querySelectorAll(
        "[data-part-kind]:not([data-part-kind='follow-up-suggestions'])",
      ),
    ];
    const order = [
      screen.getByText(message.checked),
      screen.getByText("The answer text."),
      ...parts,
      screen.getByText("The closing note."),
      screen.getByText(message.openIn),
      screen.getByText(englishMessages.V2.Chat.parts.followUpSuggestions.next),
    ];

    expect(parts.map((part) => part.getAttribute("data-part-kind"))).toEqual([
      "role-summary",
      "result-list",
      "notice",
    ]);
    order.slice(0, -1).forEach((element, index) => {
      const next = order[index + 1];
      expect(next !== undefined && before(element, next), String(index)).toBe(
        true,
      );
    });
  });

  it("renders nothing for empty checked, text, note, openIn and followUps", () => {
    const { actions } = recordingV2ChatPartActions();
    const { container } = renderWithIntl(
      <V2ChatAssistantMessageView
        actions={actions}
        message={v2ChatReply({})}
      />,
    );

    expect(
      container.querySelector("[data-slot='chat-assistant-message']"),
    ).toBeEmptyDOMElement();
    expect(screen.queryByText(message.checked)).not.toBeInTheDocument();
    expect(screen.queryByText(message.openIn)).not.toBeInTheDocument();
  });

  it("splits text into paragraphs on blank lines", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <V2ChatAssistantMessageView
        actions={actions}
        message={v2ChatReply({ text: "One.\n\nTwo." })}
      />,
    );

    expect(screen.getByText("One.").tagName).toBe("P");
    expect(screen.getByText("Two.").tagName).toBe("P");
  });

  it("links Open in to the v2Href of each target", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <V2ChatAssistantMessageView
        actions={actions}
        message={v2ChatReply({
          openIn: [
            {
              screen: "sourcing",
              company: "string",
              role: "fe",
              view: "queue",
            },
            { screen: "home" },
          ],
        })}
      />,
    );

    expect(screen.getByRole("link", { name: "Sourcing" })).toHaveAttribute(
      "href",
      v2Href(v2Routes.sourcing, {
        company: "string",
        role: "fe",
        view: "queue",
      }),
    );
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute(
      "href",
      v2Href(v2Routes.home),
    );
  });

  it("puts Next inline with the chips, and a click sends the exact prompt", () => {
    const { actions, calls } = recordingV2ChatPartActions();
    renderWithIntl(
      <V2ChatAssistantMessageView
        actions={actions}
        message={v2ChatReply({
          followUps: [
            "Approve the strong candidates",
            "Who's waiting for review?",
          ],
        })}
      />,
    );
    const label = screen.getByText(
      englishMessages.V2.Chat.parts.followUpSuggestions.next,
    );
    const chip = screen.getByRole("button", {
      name: "Approve the strong candidates",
    });

    expect(label.parentElement).toContainElement(chip);
    fireEvent.click(chip);

    expect(calls.sendPrompt).toEqual(["Approve the strong candidates"]);
  });

  it("shows an unsupported card for a part it cannot read, and keeps the rest", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <V2ChatAssistantMessageView
        actions={actions}
        message={v2ChatReply({
          text: "Still here.",
          parts: [
            { kind: "hologram", data: 1 },
            chatPart("notice", noticeSample),
          ],
        })}
      />,
    );

    expect(screen.getByText("Still here.")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: message.unsupported.title }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: noticeSample.title }),
    ).toBeInTheDocument();
  });
});
