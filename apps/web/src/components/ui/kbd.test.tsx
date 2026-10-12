import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Kbd } from "./kbd";

describe("Kbd", () => {
  it("renders a kbd slot with the caller's class and attributes", () => {
    render(
      <Kbd aria-hidden="true" className="max-lg:hidden">
        A
      </Kbd>,
    );
    const key = screen.getByText("A");
    expect(key.tagName).toBe("KBD");
    expect(key).toHaveAttribute("data-slot", "kbd");
    expect(key).toHaveAttribute("aria-hidden", "true");
    expect(key).toHaveClass("type-caption", "bg-muted", "border-border");
    expect(key).toHaveClass("max-lg:hidden");
  });
});
