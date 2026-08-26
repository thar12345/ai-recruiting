import type englishMessages from "../../messages/en.json";

import type { AppLocale } from "@/i18n/config";

export type AppMessages = typeof englishMessages;

type MessageModule = {
  default: AppMessages;
};

const messageLoaders = {
  en: () => import("../../messages/en.json"),
  es: () => import("../../messages/es.json"),
} satisfies Record<AppLocale, () => Promise<MessageModule>>;

export async function loadMessages(locale: AppLocale): Promise<AppMessages> {
  return (await messageLoaders[locale]()).default;
}
