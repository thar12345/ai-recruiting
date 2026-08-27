import { screen } from "@testing-library/react";
import { useLocale, useTranslations } from "next-intl";
import { describe, expect, it } from "vitest";

import englishMessages from "../../messages/en.json";
import { locales } from "@/i18n/config";
import type { AppMessages } from "@/i18n/messages";
import { renderWithIntl } from "@/test/render-with-intl";

type LocalizedStatusProps = {
  message: "status" | "description";
};

function LocalizedStatus({ message }: LocalizedStatusProps) {
  const locale = useLocale();
  const t = useTranslations("HomePage");

  return <p data-locale={locale}>{t(message)}</p>;
}

describe("localization test provider", () => {
  it.each(locales)(
    "preserves the %s locale and catalog across rerenders",
    (locale) => {
      const statusMarker = `[${locale}-status]`;
      const descriptionMarker = `[${locale}-description]`;
      const messages = {
        ...englishMessages,
        HomePage: {
          status: statusMarker,
          description: descriptionMarker,
        },
      } satisfies AppMessages;
      const view = renderWithIntl(<LocalizedStatus message="status" />, {
        locale,
        messages,
      });

      expect(screen.getByText(statusMarker)).toHaveAttribute(
        "data-locale",
        locale,
      );

      view.rerender(<LocalizedStatus message="description" />);

      expect(screen.getByText(descriptionMarker)).toHaveAttribute(
        "data-locale",
        locale,
      );
    },
  );
});
