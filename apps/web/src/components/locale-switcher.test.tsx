import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../messages/en.json";
import { LocaleSwitcher } from "@/components/locale-switcher";
import type { AppMessages } from "@/i18n/messages";
import { renderWithIntl } from "@/test/render-with-intl";

const actionMocks = vi.hoisted(() => ({
  setLocalePreference: vi.fn(),
}));

vi.mock("@/i18n/actions", () => ({
  setLocalePreference: actionMocks.setLocalePreference,
}));

const markers = {
  label: "[language-label-marker]",
  english: "[english-option-marker]",
  spanish: "[spanish-option-marker]",
  error: "[language-error-marker]",
};

const markerMessages = {
  ...englishMessages,
  LocaleSwitcher: {
    label: markers.label,
    options: {
      en: markers.english,
      es: markers.spanish,
    },
    error: markers.error,
  },
} satisfies AppMessages;

describe("LocaleSwitcher", () => {
  beforeEach(() => {
    actionMocks.setLocalePreference.mockResolvedValue(true);
  });

  it("renders its accessible labels from the active catalog", () => {
    renderWithIntl(<LocaleSwitcher />, {
      locale: "es",
      messages: markerMessages,
    });

    expect(screen.getAllByRole("group", { name: markers.label })).toHaveLength(
      2,
    );
    expect(
      screen.getByRole("button", { name: markers.spanish }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it.each([
    ["a rejected preference", false],
    ["a failed preference request", new Error("fixture")],
  ] as const)("reports %s with localized copy", async (_, result) => {
    if (result instanceof Error) {
      actionMocks.setLocalePreference.mockRejectedValueOnce(result);
    } else {
      actionMocks.setLocalePreference.mockResolvedValueOnce(result);
    }

    renderWithIntl(<LocaleSwitcher />, {
      locale: "en",
      messages: markerMessages,
    });

    fireEvent.click(screen.getByRole("button", { name: markers.spanish }));

    await waitFor(() => {
      expect(screen.getByText(markers.error)).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: markers.english }),
      ).toHaveAttribute("aria-pressed", "true");
      expect(
        screen.getByRole("button", { name: markers.spanish }),
      ).toHaveAttribute("aria-pressed", "false");
      expect(
        screen
          .getAllByRole("group", { name: markers.label })
          .find((group) => group.hasAttribute("aria-busy")),
      ).toHaveAttribute("aria-busy", "false");
    });
    expect(actionMocks.setLocalePreference).toHaveBeenCalledWith("es");
  });
});
