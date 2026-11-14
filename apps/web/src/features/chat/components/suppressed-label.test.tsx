import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { SuppressedLabel } from "./suppressed-label";

describe("SuppressedLabel", () => {
  it("says Suppressed in words, with its icon hidden from assistive technology", () => {
    const { container } = renderWithIntl(<SuppressedLabel />);

    expect(screen.getByText("Suppressed")).toBeVisible();
    expect(container.querySelector("svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });
});
