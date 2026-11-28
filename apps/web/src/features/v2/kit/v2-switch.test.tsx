import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { V2Switch } from "./v2-switch";

describe("V2Switch", () => {
  it("is a named switch that reports its change", () => {
    const onCheckedChange = vi.fn();
    render(
      <V2Switch
        label="Autonomous sourcing"
        checked={false}
        onCheckedChange={onCheckedChange}
      />,
    );
    const control = screen.getByRole("switch", { name: "Autonomous sourcing" });

    expect(control).toHaveAttribute("aria-checked", "false");
    fireEvent.click(control);

    expect(onCheckedChange).toHaveBeenCalledWith(true, expect.anything());
  });

  it("reflects being on", () => {
    render(
      <V2Switch label="Sourcing" checked onCheckedChange={() => undefined} />,
    );

    expect(screen.getByRole("switch", { name: "Sourcing" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });
});
