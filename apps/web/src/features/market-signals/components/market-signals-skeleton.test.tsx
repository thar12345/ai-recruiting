import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { MarketSignalsSkeleton } from "./market-signals-skeleton";

describe("MarketSignalsSkeleton", () => {
  it("is a busy status that says the signals are loading", () => {
    renderWithIntl(<MarketSignalsSkeleton />);

    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-busy", "true");
    expect(status).toHaveTextContent("Loading market signals");
  });
});
