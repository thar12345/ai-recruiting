import { getRequestConfig } from "next-intl/server";

import messages from "../../messages/en.json";
import { defaultLocale, timeZone } from "@/i18n/config";
import { formats } from "@/i18n/formats";

export default getRequestConfig(() => ({
  locale: defaultLocale,
  messages,
  formats,
  timeZone,
}));
