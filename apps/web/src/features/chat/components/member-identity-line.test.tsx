import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { MemberIdentityLine } from "./member-identity-line";

describe("MemberIdentityLine", () => {
  it("names the signed-in Member", () => {
    renderWithIntl(
      <MemberIdentityLine model={{ displayName: "Synthetic Owner" }} />,
    );

    expect(screen.getByText("Signed in as Synthetic Owner")).toBeVisible();
  });

  it("still says who is signed in when there is no name", () => {
    renderWithIntl(<MemberIdentityLine model={{ displayName: null }} />);

    expect(screen.getByText("Signed in")).toBeVisible();
  });
});
