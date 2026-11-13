import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { DetailsExpiredNotice } from "./details-expired-notice";

describe("DetailsExpiredNotice", () => {
  it("says the details are gone", () => {
    renderWithIntl(<DetailsExpiredNotice />);

    expect(screen.getByRole("status")).toHaveTextContent("Details expired");
    expect(
      screen.getByText(
        "The details in this result were removed and can't be shown.",
      ),
    ).toBeVisible();
  });
});
