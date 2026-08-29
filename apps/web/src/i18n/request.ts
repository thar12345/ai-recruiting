import { getRequestConfig } from "next-intl/server";

import { defaultLocale, timeZone } from "@/i18n/config";
import { formats } from "@/i18n/formats";
import { loadMessages, toNextIntlMessages } from "@/i18n/messages";

export default getRequestConfig(async () => {
  return {
    locale: defaultLocale,
    messages: toNextIntlMessages(await loadMessages(defaultLocale)),
    formats,
    timeZone,
  };
});
