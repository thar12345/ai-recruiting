import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { FailedTurnNotice } from "./failed-turn-notice";

describe("FailedTurnNotice", () => {
  it.each([
    ["provider_rate_limited", "The model is busy right now"],
    ["provider_timeout", "That took too long"],
    ["turn_deadline_exceeded", "That took too long"],
    ["configuration_unavailable", "Chat isn't set up on this server"],
    ["provider_authentication_failed", "Chat isn't set up on this server"],
    ["model_output_invalid", "I couldn't finish that answer"],
    ["provider_unknown_failure", "I couldn't finish that answer"],
    [null, "I couldn't finish that answer"],
    ["something_new", "I couldn't finish that answer"],
  ])("says what happened for %s without printing the code", (code, text) => {
    renderWithIntl(
      <FailedTurnNotice errorCode={code} onRetry={vi.fn()} retrying={false} />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(text);
    expect(screen.getByRole("alert")).not.toHaveTextContent(
      String(code ?? "-"),
    );
  });

  it("offers Retry to the owner and disables it while retrying", () => {
    const onRetry = vi.fn();
    const view = renderWithIntl(
      <FailedTurnNotice
        errorCode="provider_timeout"
        onRetry={onRetry}
        retrying={false}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
    view.rerender(
      <FailedTurnNotice
        errorCode="provider_timeout"
        onRetry={onRetry}
        retrying
      />,
    );
    expect(screen.getByRole("button", { name: "Retrying" })).toBeDisabled();
  });

  it("offers no Retry to a reader, or for a chat that is too long", () => {
    const reader = renderWithIntl(
      <FailedTurnNotice
        errorCode="provider_timeout"
        onRetry={null}
        retrying={false}
      />,
    );
    expect(screen.queryByRole("button")).toBeNull();
    reader.unmount();
    renderWithIntl(
      <FailedTurnNotice
        errorCode="context_too_large"
        onRetry={vi.fn()}
        retrying={false}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This chat is too long to continue",
    );
    expect(screen.queryByRole("button")).toBeNull();
  });
});
