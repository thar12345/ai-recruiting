import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { toolRefusalCodes } from "@provena/contracts";

import { refusalMessageKey } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import englishMessages from "../../../../messages/en.json";

import { ToolErrorNotice } from "./tool-error-notice";

const refused = englishMessages.Product.Chat.notices.refused;
const messages: Record<(typeof toolRefusalCodes)[number], string> = {
  actor_forbidden: refused.actorForbidden,
  gate_closed: refused.gateClosed,
  idempotency_conflict: refused.idempotencyConflict,
  invalid_input: refused.invalidInput,
  limit_reached: refused.limitReached,
  not_allowed: refused.notAllowed,
  not_found: refused.notFound,
  scope_mismatch: refused.scopeMismatch,
  state_conflict: refused.stateConflict,
  suppressed: refused.suppressed,
};

describe("ToolErrorNotice", () => {
  it.each(toolRefusalCodes)(
    "explains a %s refusal in its own words",
    (code) => {
      renderWithIntl(
        <ToolErrorNotice
          messageKey={refusalMessageKey[code]}
          state="refused"
        />,
      );

      expect(screen.getByRole("status")).toHaveTextContent(
        "I couldn't do that",
      );
      expect(screen.getByText(messages[code])).toBeVisible();
    },
  );

  it("offers a retry hint when the tool is retryable", () => {
    renderWithIntl(<ToolErrorNotice retryable state="unavailable" />);

    expect(screen.getByRole("status")).toHaveTextContent(
      "Temporarily unavailable",
    );
    expect(
      screen.getByText(
        "I couldn't reach this just now. Ask me again in a moment.",
      ),
    ).toBeVisible();
  });

  it("does not promise a retry when the tool is not retryable", () => {
    renderWithIntl(<ToolErrorNotice retryable={false} state="unavailable" />);

    expect(screen.getByText("This can't be read right now.")).toBeVisible();
    expect(screen.queryByText(/Ask me again/u)).toBeNull();
  });
});
