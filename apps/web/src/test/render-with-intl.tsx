import { render, type RenderOptions } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";

import englishMessages from "../../messages/en.json";
import spanishMessages from "../../messages/es.json";
import { defaultLocale, timeZone, type AppLocale } from "@/i18n/config";
import { formats } from "@/i18n/formats";
import { toNextIntlMessages, type AppMessages } from "@/i18n/messages";

const now = new Date("2026-01-01T00:00:00.000Z");
const catalogs = {
  en: englishMessages,
  es: spanishMessages,
} satisfies Record<AppLocale, AppMessages>;

type IntlRenderOptions = Omit<RenderOptions, "wrapper"> & {
  locale?: AppLocale;
  messages?: AppMessages;
};

export function renderWithIntl(ui: ReactNode, options: IntlRenderOptions = {}) {
  const { locale = defaultLocale, messages, ...renderOptions } = options;
  const resolvedMessages = messages ?? catalogs[locale];

  function IntlWrapper({ children }: { children: ReactNode }) {
    return (
      <NextIntlClientProvider
        locale={locale}
        messages={toNextIntlMessages(resolvedMessages)}
        formats={formats}
        timeZone={timeZone}
        now={now}
        onError={(error) => {
          throw error;
        }}
      >
        {children}
      </NextIntlClientProvider>
    );
  }

  return render(ui, { ...renderOptions, wrapper: IntlWrapper });
}
