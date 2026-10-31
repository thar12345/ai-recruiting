import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { CitedText } from "./cited-text";

describe("CitedText", () => {
  it("draws a citation as a link that opens in a new tab and names it", () => {
    renderWithIntl(
      <p>
        <CitedText text="Spend management. ([ramp.com](https://ramp.com/mid-market/?utm_source=openai))" />
      </p>,
    );

    const link = screen.getByRole("link", {
      name: "Opens ramp.com in a new tab",
    });
    expect(link).toHaveAttribute("href", "https://ramp.com/mid-market/");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveTextContent("ramp.com");
    expect(link.getAttribute("href")).not.toContain("utm_source");
  });

  it("leaves no parentheses around a wrapped citation", () => {
    const { container } = renderWithIntl(
      <p>
        <CitedText text="Spend management. ([ramp.com](https://ramp.com/))" />
      </p>,
    );

    expect(container.textContent).toBe("Spend management. ramp.com");
  });

  it("keeps a javascript address as text and draws no link", () => {
    const { container } = renderWithIntl(
      <p>
        <CitedText text="Click [here](javascript:alert(1)) now" />
      </p>,
    );

    expect(screen.queryByRole("link")).toBeNull();
    expect(container.textContent).toBe("Click [here](javascript:alert(1)) now");
  });

  it("renders the label as text, never as markup", () => {
    const { container } = renderWithIntl(
      <p>
        <CitedText text="[<img src=x onerror=alert(1)>](https://a.com/)" />
      </p>,
    );

    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByRole("link")).toHaveTextContent(
      "<img src=x onerror=alert(1)>",
    );
  });

  it("draws text with no citation as it is", () => {
    const { container } = renderWithIntl(
      <p>
        <CitedText text="Plain answer (with a note)." />
      </p>,
    );

    expect(screen.queryByRole("link")).toBeNull();
    expect(container.textContent).toBe("Plain answer (with a note).");
  });
});
