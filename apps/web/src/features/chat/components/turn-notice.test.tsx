import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { TurnNotice } from "./turn-notice";

describe("TurnNotice", () => {
  it("says the Member stopped the answer, with nothing to retry", () => {
    renderWithIntl(<TurnNotice kind="stopped" />);

    expect(screen.getByText("You stopped this answer.")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers Retry for an interrupted answer", () => {
    const onRetry = vi.fn();
    renderWithIntl(
      <TurnNotice kind="interrupted" onRetry={onRetry} retrying={false} />,
    );

    expect(screen.getByText("This answer was interrupted.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("disables Retry and says so while retrying", () => {
    const onRetry = vi.fn();
    renderWithIntl(
      <TurnNotice kind="interrupted" onRetry={onRetry} retrying />,
    );

    const button = screen.getByRole("button", { name: "Retrying" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    fireEvent.click(button);
    expect(onRetry).not.toHaveBeenCalled();
  });
});
