import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import RoleTabLoading from "./loading";

describe("Role tab loading state", () => {
  it("announces the load politely and draws only the tab's body", () => {
    const { container } = renderWithIntl(<RoleTabLoading />);

    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-busy", "true");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveTextContent(englishMessages.AppState.loading);
    expect(screen.queryByRole("banner")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(
      container.querySelectorAll('[data-slot="skeleton"]').length,
    ).toBeGreaterThan(0);
  });

  it("stills every skeleton for reduced motion and hides them from assistive technology", () => {
    const { container } = renderWithIntl(<RoleTabLoading />);

    for (const skeleton of container.querySelectorAll(
      '[data-slot="skeleton"]',
    )) {
      expect(skeleton).toHaveClass("motion-reduce:animate-none");
      expect(skeleton.closest('[aria-hidden="true"]')).not.toBeNull();
    }
  });
});
