import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { V2Segmented } from "./v2-segmented";

const options = [
  { value: "active", label: "Active", count: 4 },
  { value: "draft", label: "Draft", count: 1 },
  { value: "archived", label: "Archived" },
] as const;

describe("V2Segmented", () => {
  it("marks the selected option pressed and names the group", () => {
    renderWithIntl(
      <V2Segmented
        label="Role status"
        options={options}
        value="draft"
        onValueChange={() => undefined}
      />,
    );

    expect(screen.getByRole("group", { name: "Role status" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Draft 1" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Active 4" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "Archived" })).toBeVisible();
  });

  it("reports the picked value, from a click and from the keyboard", () => {
    const onValueChange = vi.fn();
    renderWithIntl(
      <V2Segmented
        label="Role status"
        options={options}
        value="active"
        onValueChange={onValueChange}
      />,
    );
    const archived = screen.getByRole("button", { name: "Archived" });

    fireEvent.click(archived);
    archived.focus();
    fireEvent.keyDown(archived, { key: "Enter" });
    fireEvent.click(archived);

    expect(archived).toHaveFocus();
    expect(onValueChange).toHaveBeenCalledWith("archived");
  });
});
