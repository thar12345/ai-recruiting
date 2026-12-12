import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { CalibrationRowSkeleton } from "./calibration-row-skeleton";

describe("CalibrationRowSkeleton", () => {
  it("is a busy placeholder of the closed row's height that says nothing and stills for reduced motion", () => {
    const { container } = renderWithIntl(<CalibrationRowSkeleton />);

    const placeholder = container.querySelector(
      '[data-slot="calibration-row-skeleton"]',
    );
    expect(placeholder).toHaveAttribute("aria-busy", "true");
    expect(placeholder).toHaveTextContent("");
    const body = container.querySelector('[data-slot="skeleton"]');
    expect(body).toHaveAttribute("aria-hidden", "true");
    expect(body).toHaveClass("h-11", "lg:h-8", "motion-reduce:animate-none");
  });
});
