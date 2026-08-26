import englishMessages from "../../messages/en.json";
import spanishMessages from "../../messages/es.json";

import type { AppLocale } from "@/i18n/config";

type WidenMessageValues<Value> = {
  [Key in keyof Value]: Value[Key] extends string ? string : never;
};

type GlobalErrorCopy = WidenMessageValues<
  typeof englishMessages.AppState.globalError
>;

export const globalErrorCopy = {
  en: englishMessages.AppState.globalError,
  es: spanishMessages.AppState.globalError,
} satisfies Record<AppLocale, GlobalErrorCopy>;
