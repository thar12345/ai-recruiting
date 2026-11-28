import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { ChatEmptyState } from "./chat-empty-state";

const empty = englishMessages.V2.Chat.screen.empty;

function heading() {
  return screen.getByRole("heading", { level: 2 });
}

describe("ChatEmptyState", () => {
  it("greets the member by name", () => {
    renderWithIntl(<ChatEmptyState name="Ada" onAsk={vi.fn()} />);

    expect(heading()).toHaveTextContent(/^How can I help, Ada$/u);
  });

  it("trims the name before greeting", () => {
    renderWithIntl(<ChatEmptyState name="  Ada  " onAsk={vi.fn()} />);

    expect(heading()).toHaveTextContent(/^How can I help, Ada$/u);
  });

  it.each([undefined, "", "   "])(
    "greets without a name or a trailing comma for %j",
    (name) => {
      renderWithIntl(<ChatEmptyState name={name} onAsk={vi.fn()} />);

      expect(heading()).toHaveTextContent(/^How can I help$/u);
    },
  );

  it("lets a long name wrap instead of overflowing", () => {
    renderWithIntl(<ChatEmptyState name="Ada" onAsk={vi.fn()} />);

    expect(heading()).toHaveClass("max-w-full", "break-words");
  });

  it("still offers the six suggestions", () => {
    const onAsk = vi.fn();

    renderWithIntl(<ChatEmptyState name={undefined} onAsk={onAsk} />);

    const group = screen.getByRole("group", { name: empty.suggestionsLabel });
    const buttons = within(group).getAllByRole("button");

    expect(buttons.map((button) => button.textContent)).toEqual(
      Object.values(empty.suggestions),
    );

    fireEvent.click(buttons[0]!);

    expect(onAsk).toHaveBeenCalledWith(empty.suggestions.attention);
  });
});
