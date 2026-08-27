import type englishMessages from "../../messages/en.json";

import type { AppLocale } from "@/i18n/config";

type WidenMessageValues<Value> = Value extends string
  ? string
  : { [Key in keyof Value]: WidenMessageValues<Value[Key]> };

export type AppMessages = WidenMessageValues<typeof englishMessages>;
type ReferenceMessages = typeof englishMessages;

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

export function toNextIntlMessages(messages: AppMessages): ReferenceMessages {
  // next-intl uses the English literals to infer ICU arguments. Catalog
  // contract tests guarantee that translated catalogs share that structure.
  return messages as ReferenceMessages;
}
