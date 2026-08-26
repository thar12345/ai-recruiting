import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PageState } from "@/components/page-state";
import { renderWithIntl } from "@/test/render-with-intl";

describe("PageState", () => {
  it("renders its content and action with accessible semantics", () => {
    renderWithIntl(
      <PageState
        eyebrow="404"
        title="Page not found"
        description="The requested page does not exist."
        action={<button type="button">Return home</button>}
      />,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Page not found" }),
    ).toBeInTheDocument();
    expect(screen.getByText("404")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Return home" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("announces an error when requested", () => {
    renderWithIntl(
      <PageState
        title="Something went wrong"
        description="We could not load this page."
        announceError
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
  });
});
