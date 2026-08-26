import { hasLocale } from "next-intl";

export const locales = ["en", "es"] as const;

export type AppLocale = (typeof locales)[number];

export const defaultLocale = "en" satisfies AppLocale;
export const timeZone = "UTC";

export function isAppLocale(value: unknown): value is AppLocale {
  return hasLocale(locales, value);
}
