import { getRequestConfig } from "next-intl/server";

import { defaultLocale, isAppLocale, timeZone } from "@/i18n/config";
import { formats } from "@/i18n/formats";
import { loadMessages } from "@/i18n/messages";

export default getRequestConfig(async ({ locale: requestedLocale }) => {
  const locale = isAppLocale(requestedLocale) ? requestedLocale : defaultLocale;

  return {
    locale,
    messages: await loadMessages(locale),
    formats,
    timeZone,
  };
});
