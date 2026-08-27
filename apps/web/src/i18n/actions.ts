"use server";

import { cookies } from "next/headers";

import {
  isAppLocale,
  localeCookieMaxAge,
  localeCookieName,
} from "@/i18n/config";

export async function setLocalePreference(candidate: string): Promise<boolean> {
  if (!isAppLocale(candidate)) {
    return false;
  }

  (await cookies()).set(localeCookieName, candidate, {
    httpOnly: false,
    maxAge: localeCookieMaxAge,
    path: "/",
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });

  return true;
}
