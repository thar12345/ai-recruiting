import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { V2ChatPartSkeleton, V2ChatTurnSkeleton } from "./part-skeleton";

const loading = englishMessages.V2.Chat.message.loading;

describe("the chat skeletons", () => {
  it("marks a part's skeleton busy and labels it for a screen reader", () => {
    const { container } = renderWithIntl(<V2ChatPartSkeleton shape="list" />);

    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.getByText(loading)).toHaveClass("sr-only");
  });

  it("draws each shape", () => {
    for (const shape of ["line", "card", "list", "chart"] as const) {
      const { container, unmount } = renderWithIntl(
        <V2ChatPartSkeleton shape={shape} />,
      );

      expect(
        container.querySelector("[aria-hidden='true']"),
        shape,
      ).not.toBeNull();
      unmount();
    }
  });

  it("lays out one skeleton for each expected part, with one label", () => {
    const { container } = renderWithIntl(
      <V2ChatTurnSkeleton
        kinds={["needs-you-digest", "metric-tiles", "notice"]}
      />,
    );

    expect(container.querySelectorAll("[data-skeleton-shape]")).toHaveLength(2);
    expect(container.querySelectorAll("[aria-busy='true']")).toHaveLength(1);
    expect(screen.getAllByText(loading)).toHaveLength(1);
  });
});
