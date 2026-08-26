import {
  defaultLocale,
  isAppLocale,
  localeCookieName,
  type AppLocale,
} from "@/i18n/config";

function readCookieLocale(cookieString: string): AppLocale | undefined {
  for (const segment of cookieString.split(";")) {
    const cookie = segment.trim();
    const separatorIndex = cookie.indexOf("=");

    if (separatorIndex < 0) {
      continue;
    }

    const name = cookie.slice(0, separatorIndex).trim();

    if (name !== localeCookieName) {
      continue;
    }

    try {
      const value = decodeURIComponent(cookie.slice(separatorIndex + 1));

      if (isAppLocale(value)) {
        return value;
      }
    } catch {
      // Ignore malformed values and continue in case another scoped cookie
      // with the same name is present.
    }
  }

  return undefined;
}

export function resolveClientLocale(
  cookieString: string,
  documentLanguage?: string,
): AppLocale {
  const cookieLocale = readCookieLocale(cookieString);

  if (cookieLocale) {
    return cookieLocale;
  }

  return isAppLocale(documentLanguage) ? documentLanguage : defaultLocale;
}

export function getClientLocale(): AppLocale {
  if (typeof document === "undefined") {
    return defaultLocale;
  }

  let cookieString = "";

  try {
    cookieString = document.cookie;
  } catch {
    // Cookie access can fail in an opaque-origin sandbox. The fatal error
    // fallback must remain usable there.
  }

  return resolveClientLocale(cookieString, document.documentElement.lang);
}
