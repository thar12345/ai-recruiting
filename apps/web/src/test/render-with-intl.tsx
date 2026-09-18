import { render, type RenderOptions } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";

import englishMessages from "../../messages/en.json";
import { defaultLocale, timeZone, type AppLocale } from "@/i18n/config";
import { formats } from "@/i18n/formats";
import { toNextIntlMessages, type AppMessages } from "@/i18n/messages";

const now = new Date("2026-01-01T00:00:00.000Z");
type IntlOptions = {
  locale?: AppLocale;
  messages?: AppMessages;
};
type IntlRenderOptions = Omit<RenderOptions, "wrapper"> & IntlOptions;

/** The provider `renderWithIntl` wraps with, for markup rendered on a server. */
export function IntlTestProvider({
  children,
  locale = defaultLocale,
  messages = englishMessages,
}: IntlOptions & { children: ReactNode }) {
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={toNextIntlMessages(messages)}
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

export function renderWithIntl(ui: ReactNode, options: IntlRenderOptions = {}) {
  const { locale, messages, ...renderOptions } = options;

  function IntlWrapper({ children }: { children: ReactNode }) {
    return (
      <IntlTestProvider
        {...(locale === undefined ? {} : { locale })}
        {...(messages === undefined ? {} : { messages })}
      >
        {children}
      </IntlTestProvider>
    );
  }

  return render(ui, { ...renderOptions, wrapper: IntlWrapper });
}
