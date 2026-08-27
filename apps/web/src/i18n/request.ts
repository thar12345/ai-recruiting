import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";

import {
  isAppLocale,
  localeCookieName,
  resolveAppLocale,
  timeZone,
} from "@/i18n/config";
import { formats } from "@/i18n/formats";
import { loadMessages, toNextIntlMessages } from "@/i18n/messages";

export default getRequestConfig(async ({ locale: requestedLocale }) => {
  const locale = isAppLocale(requestedLocale)
    ? requestedLocale
    : resolveAppLocale((await cookies()).get(localeCookieName)?.value);

  return {
    locale,
    messages: toNextIntlMessages(await loadMessages(locale)),
    formats,
    timeZone,
  };
});
