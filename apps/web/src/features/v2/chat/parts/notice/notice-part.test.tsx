import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { noticeSamples } from "@/features/v2/sample-data/chat/notice";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { NoticePart } from "./notice-part";

function iconOf(container: HTMLElement) {
  return container.querySelector("[data-icon]")?.getAttribute("data-icon");
}

describe("NoticePart", () => {
  it("announces an error as an alert, with a Try again button that asks again", () => {
    const { actions, calls } = recordingV2ChatPartActions();
    const { container } = renderWithIntl(
      <NoticePart data={noticeSamples.error} actions={actions} />,
    );

    expect(screen.getByRole("alert")).toHaveAttribute("data-tone", "error");
    expect(
      screen.getByRole("heading", {
        name: "Couldn't load the review queue",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("Error:")).toBeInTheDocument();
    expect(
      screen.getByText("Provena didn't respond in time. Nothing was changed."),
    ).toBeInTheDocument();
    expect(iconOf(container)).toBe("error");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(calls.sendPrompt).toEqual(["Who's waiting for review?"]);
  });

  it("keeps Try again focusable but inert while an answer is on its way", () => {
    const { actions, calls } = recordingV2ChatPartActions({}, { busy: true });
    renderWithIntl(<NoticePart data={noticeSamples.error} actions={actions} />);

    const button = screen.getByRole("button", { name: "Try again" });

    expect(button).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(button);

    expect(calls.sendPrompt).toEqual([]);
  });

  it("shows an error without a retry as a plain alert", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <NoticePart
        data={{ tone: "error", title: "Failed", text: "Nothing was changed." }}
        actions={actions}
      />,
    );

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows a warning as a status with no control", () => {
    const { actions } = recordingV2ChatPartActions();
    const { container } = renderWithIntl(
      <NoticePart data={noticeSamples.warning} actions={actions} />,
    );

    expect(screen.getByRole("status")).toHaveAttribute("data-tone", "warning");
    expect(
      screen.getByRole("heading", {
        name: "Suppressed for Northwind",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("Warning:")).toBeInTheDocument();
    expect(screen.getByText(/asked to be removed on 24 Nov/u)).toBeVisible();
    expect(iconOf(container)).toBe("warning");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows info as a status with no control", () => {
    const { actions } = recordingV2ChatPartActions();
    const { container } = renderWithIntl(
      <NoticePart data={noticeSamples.info} actions={actions} />,
    );

    expect(screen.getByRole("status")).toHaveAttribute("data-tone", "info");
    expect(
      screen.getByRole("heading", { name: "Showing String only" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Info:")).toBeInTheDocument();
    expect(iconOf(container)).toBe("info");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows an unavailable action as a status with an Open Settings link", () => {
    const { actions, calls } = recordingV2ChatPartActions();
    const { container } = renderWithIntl(
      <NoticePart data={noticeSamples.unavailable} actions={actions} />,
    );

    expect(screen.getByRole("status")).toHaveAttribute(
      "data-tone",
      "unavailable",
    );
    expect(
      screen.getByRole("heading", {
        name: "Not available from chat",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("Unavailable:")).toBeInTheDocument();
    expect(iconOf(container)).toBe("unavailable");
    expect(screen.getByRole("link", { name: "Open Settings" })).toHaveAttribute(
      "href",
      "/v2/settings",
    );
    expect(calls.linkTo).toEqual([{ screen: "settings" }]);
  });

  it("uses a different icon for each tone", () => {
    const { actions } = recordingV2ChatPartActions();
    const icons = new Set<string | null | undefined>();

    for (const payload of Object.values(noticeSamples)) {
      const { container, unmount } = renderWithIntl(
        <NoticePart data={payload} actions={actions} />,
      );

      icons.add(iconOf(container));
      unmount();
    }

    expect(icons.size).toBe(4);
  });
});
