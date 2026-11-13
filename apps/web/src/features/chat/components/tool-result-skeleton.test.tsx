import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { ToolResultSkeleton } from "./tool-result-skeleton";

describe("ToolResultSkeleton", () => {
  it.each(["card", "line", "list"] as const)(
    "announces a %s result as loading",
    (shape) => {
      renderWithIntl(<ToolResultSkeleton shape={shape} />);

      const status = screen.getByRole("status");
      expect(status).toHaveAttribute("aria-busy", "true");
      expect(status).toHaveTextContent("Loading");
    },
  );

  it("draws more blocks for a list than for a line", () => {
    const line = renderWithIntl(<ToolResultSkeleton shape="line" />);
    const lineBlocks = line.container.querySelectorAll(
      '[data-slot="skeleton"]',
    ).length;
    line.unmount();
    const list = renderWithIntl(<ToolResultSkeleton shape="list" />);

    expect(
      list.container.querySelectorAll('[data-slot="skeleton"]').length,
    ).toBeGreaterThan(lineBlocks);
  });
});
