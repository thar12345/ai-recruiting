import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { CompaniesScreen } from "./companies-screen";

describe("CompaniesScreen preview", () => {
  it("labels deterministic examples and does not link them into live routes", () => {
    renderWithIntl(<CompaniesScreen />);

    expect(screen.getAllByText("Preview data")).toHaveLength(2);
    expect(screen.getByText(/deterministic examples preview/iu)).toBeVisible();
    expect(document.querySelector('a[href="/companies/warp"]')).toBeNull();
    expect(
      document.querySelector('a[href="/companies/nimbus-health"]'),
    ).toBeNull();
  });
});
