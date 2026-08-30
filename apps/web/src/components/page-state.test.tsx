import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PageState } from "@/components/page-state";
import { renderWithIntl } from "@/test/render-with-intl";

describe("PageState", () => {
  it("renders its content and action with accessible semantics", () => {
    renderWithIntl(
      <PageState
        eyebrow="Reference code"
        title="Fixture heading"
        description="Fixture description"
        action={<button type="button">Fixture action</button>}
      />,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Fixture heading" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Reference code")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Fixture action" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("announces an error when requested", () => {
    renderWithIntl(
      <PageState
        title="Alert heading"
        description="Alert description"
        announceError
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Alert heading");
  });

  it("omits optional supporting copy", () => {
    const { container } = renderWithIntl(
      <PageState title="Plain state heading" />,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Plain state heading" }),
    ).toBeInTheDocument();
    expect(container.querySelector("p")).not.toBeInTheDocument();
  });
});
