import { render, type RenderOptions } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";

import messages from "../../messages/en.json";
import { defaultLocale, timeZone } from "@/i18n/config";
import { formats } from "@/i18n/formats";

const now = new Date("2026-01-01T00:00:00.000Z");

function IntlWrapper({ children }: { children: ReactNode }) {
  return (
    <NextIntlClientProvider
      locale={defaultLocale}
      messages={messages}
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

export function renderWithIntl(
  ui: ReactNode,
  options?: Omit<RenderOptions, "wrapper">,
) {
  return render(ui, { ...options, wrapper: IntlWrapper });
}
