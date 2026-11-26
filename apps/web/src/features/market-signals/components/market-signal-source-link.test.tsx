import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { MarketSignalSourceLink } from "./market-signal-source-link";

describe("MarketSignalSourceLink", () => {
  it("opens the page in a new tab, shows the publisher as its text and says so in its name", () => {
    renderWithIntl(
      <MarketSignalSourceLink
        publisher="news.example.test"
        url="https://news.example.test/story-1"
      />,
    );

    const link = screen.getByRole("link", {
      name: "Read on news.example.test (opens in a new tab)",
    });
    expect(link).toHaveAttribute("href", "https://news.example.test/story-1");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link.textContent).toBe("news.example.test");
  });

  it("hides its icon from assistive technology", () => {
    const { container } = renderWithIntl(
      <MarketSignalSourceLink
        publisher="news.example.test"
        url="https://news.example.test/story-1"
      />,
    );

    expect(container.querySelector("svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });
});
