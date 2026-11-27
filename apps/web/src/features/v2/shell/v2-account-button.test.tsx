import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { sampleAccount } from "../sample-data/shared";
import { V2AccountButton } from "./v2-account-button";

const account = englishMessages.V2.Shell.account;
const theme = englishMessages.Product.Shell.theme;

describe("V2AccountButton", () => {
  it("shows the sample identity, not a real Member", () => {
    renderWithIntl(<V2AccountButton />);

    const button = screen.getByRole("button", {
      name: new RegExp(sampleAccount.name, "u"),
    });
    expect(button).toHaveTextContent(sampleAccount.email);
    expect(sampleAccount.email.endsWith("@example.com")).toBe(true);
  });

  it("opens a menu with the theme options and a link to the current app", async () => {
    renderWithIntl(<V2AccountButton />);
    const button = screen.getByRole("button", {
      name: new RegExp(sampleAccount.name, "u"),
    });
    await waitFor(() => expect(button).toBeEnabled());

    fireEvent.click(button);

    const menu = await screen.findByRole("menu");
    expect(menu).toHaveTextContent(account.sampleNote);
    for (const label of [theme.system, theme.light, theme.dark]) {
      expect(
        screen.getByRole("menuitemradio", { name: label }),
      ).toBeInTheDocument();
    }
    expect(
      screen.getByRole("menuitem", { name: account.openCurrentApp }),
    ).toHaveAttribute("href", "/dashboard");
    expect(screen.queryByRole("menuitem", { name: /sign out/iu })).toBeNull();
  });
});
