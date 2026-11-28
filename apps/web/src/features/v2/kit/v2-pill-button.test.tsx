import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { V2PillButton, v2PillVariants } from "./v2-pill-button";

describe("V2PillButton", () => {
  it("is a button that fires its handler", () => {
    const onClick = vi.fn();
    render(<V2PillButton onClick={onClick}>New role</V2PillButton>);

    fireEvent.click(screen.getByRole("button", { name: "New role" }));

    expect(onClick).toHaveBeenCalledOnce();
    expect(screen.getByRole("button")).toHaveAttribute("type", "button");
  });

  it("does not fire while disabled", () => {
    const onClick = vi.fn();
    render(
      <V2PillButton disabled onClick={onClick}>
        Creating
      </V2PillButton>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Creating" }));

    expect(screen.getByRole("button", { name: "Creating" })).toBeDisabled();
    expect(onClick).not.toHaveBeenCalled();
  });

  it("styles the variants and shares them with links", () => {
    expect(v2PillVariants({ variant: "primary" })).toContain("bg-v2-accent");
    expect(v2PillVariants({ variant: "secondary" })).toContain(
      "border-v2-input",
    );
    expect(v2PillVariants({ size: "compact" })).toContain("min-h-9");
    expect(v2PillVariants({})).toContain("min-h-11");
  });
});
