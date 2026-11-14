import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { conflictMessageKey } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { ConflictNotice } from "./conflict-notice";

describe("ConflictNotice", () => {
  it.each([
    ["company", /This company was updated after I read it/u],
    ["role", /This role was updated after I read it/u],
    ["candidate", /This was updated after I read it/u],
  ])("says a %s changed since it was read", (resourceType, description) => {
    renderWithIntl(
      <ConflictNotice messageKey={conflictMessageKey(resourceType)} />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Changed since I read it",
    );
    expect(screen.getByText(description)).toBeVisible();
  });
});
