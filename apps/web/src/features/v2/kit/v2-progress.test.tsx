import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { V2Progress } from "./v2-progress";

describe("V2Progress", () => {
  it("exposes its value, range and name", () => {
    render(<V2Progress label="Ready pool, 14 of 20" value={14} max={20} />);

    const bar = screen.getByRole("progressbar", {
      name: "Ready pool, 14 of 20",
    });
    expect(bar).toHaveAttribute("aria-valuenow", "14");
    expect(bar).toHaveAttribute("aria-valuemin", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "20");
  });
});
