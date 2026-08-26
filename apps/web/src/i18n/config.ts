import { hasLocale } from "next-intl";

export const locales = ["en", "es"] as const;

export type AppLocale = (typeof locales)[number];

export const defaultLocale = "en" satisfies AppLocale;
export const localeCookieName = "NEXT_LOCALE";
export const localeCookieMaxAge = 60 * 60 * 24 * 365;
export const localeDirections = {
  en: "ltr",
  es: "ltr",
} satisfies Record<AppLocale, "ltr" | "rtl">;
export const timeZone = "UTC";

export function isAppLocale(value: unknown): value is AppLocale {
  return hasLocale(locales, value);
}

export function resolveAppLocale(value: unknown): AppLocale {
  return isAppLocale(value) ? value : defaultLocale;
}
