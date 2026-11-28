import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import {
  resultListSample,
  resultListSuggestedSample,
} from "@/features/v2/sample-data/chat/result-list";
import { v2Href, v2Routes } from "@/features/v2/shell/routes";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { resolveV2ChatPart } from "../validate";
import { ResultListPart } from "./result-list-part";
import type { ResultListData } from "./schema";

const copy = englishMessages.V2.Chat.parts.resultList;

describe("ResultListPart", () => {
  it("shows the titled list with an Open link per row and no Ask this", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <ResultListPart data={resultListSample} actions={actions} />,
    );

    const heading = screen.getByRole("heading", {
      name: "Tracked companies with new signals",
    });
    const list = screen.getByRole("list", { name: heading.textContent });
    const rows = within(list).getAllByRole("listitem");

    expect(heading.tagName).toBe("H3");
    expect(rows).toHaveLength(3);
    expect(
      within(rows[0] as HTMLElement).getByText(
        "Layoffs (high) · news research, 27 Nov",
      ),
    ).toBeInTheDocument();
    expect(
      screen
        .getAllByRole("link", { name: copy.open })
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      v2Href(v2Routes.database, { view: "signals" }),
      v2Href(v2Routes.database, { view: "companies" }),
      v2Href(v2Routes.database, { view: "signals" }),
    ]);
    expect(
      screen.queryByRole("button", { name: copy.ask }),
    ).not.toBeInTheDocument();
  });

  it("names an untitled list of prompts Suggested prompts and sends the exact prompt", () => {
    const { actions, calls } = recordingV2ChatPartActions();
    renderWithIntl(
      <ResultListPart data={resultListSuggestedSample} actions={actions} />,
    );

    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    expect(
      screen.getByRole("list", { name: copy.suggestedLabel }),
    ).toBeInTheDocument();

    const buttons = screen.getAllByRole("button", { name: copy.ask });

    expect(buttons).toHaveLength(3);
    fireEvent.click(buttons[1] as HTMLElement);

    expect(calls.sendPrompt).toEqual(["Who's waiting for review?"]);
  });

  it("describes each button and link by its row title", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <>
        <ResultListPart data={resultListSuggestedSample} actions={actions} />
        <ResultListPart data={resultListSample} actions={actions} />
      </>,
    );

    expect(
      screen.getAllByRole("button", { name: copy.ask })[0],
    ).toHaveAccessibleDescription("What needs my attention today?");
    expect(
      screen.getAllByRole("link", { name: copy.open })[1],
    ).toHaveAccessibleDescription("Halcyon Pay · company added");
  });

  it("keeps Ask this focusable but inert while a turn is in flight", () => {
    const { actions, calls } = recordingV2ChatPartActions({}, { busy: true });
    renderWithIntl(
      <ResultListPart data={resultListSuggestedSample} actions={actions} />,
    );
    const button = screen.getAllByRole("button", { name: copy.ask })[0];

    button?.focus();
    fireEvent.click(button as HTMLElement);

    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveFocus();
    expect(calls.sendPrompt).toEqual([]);
  });

  it("renders a plain row with no button and no link, in a list named Results", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <ResultListPart
        data={{
          items: [
            { title: "Plain row" },
            { title: "Open row", target: { screen: "home" } },
          ],
        }}
        actions={actions}
      />,
    );

    expect(screen.getByRole("list", { name: copy.label })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders no sub-line for a row without one", () => {
    const { actions } = recordingV2ChatPartActions();
    const { container } = renderWithIntl(
      <ResultListPart data={resultListSuggestedSample} actions={actions} />,
    );

    expect(container.querySelector("p")).toBeNull();
  });
});

describe("the result list schema", () => {
  const valid: ResultListData = { items: [{ title: "A", sub: "B" }] };

  function status(data: unknown) {
    return resolveV2ChatPart({ kind: "result-list", data }).status;
  }

  it("accepts the samples and a row with neither action", () => {
    expect(status(resultListSample)).toBe("ok");
    expect(status(resultListSuggestedSample)).toBe("ok");
    expect(status(valid)).toBe("ok");
  });

  it("rejects an empty list, an empty sub-line and an unknown screen", () => {
    expect(status({ items: [] })).toBe("unsupported");
    expect(status({ items: [{ title: "A", sub: " " }] })).toBe("unsupported");
    expect(
      status({ items: [{ title: "A", target: { screen: "nowhere" } }] }),
    ).toBe("unsupported");
  });

  it("rejects a row that both opens a screen and asks a prompt", () => {
    expect(
      status({
        items: [{ title: "A", target: { screen: "home" }, ask: "Hello" }],
      }),
    ).toBe("unsupported");
  });
});
