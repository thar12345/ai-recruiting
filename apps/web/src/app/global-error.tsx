"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect, useSyncExternalStore } from "react";

import { getClientLocale } from "@/i18n/client-locale";
import { defaultLocale, localeDirections, type AppLocale } from "@/i18n/config";
import { globalErrorCopy } from "@/i18n/global-error-copy";

type GlobalErrorProps = {
  error: Error & { digest?: string };
  retry: () => void;
};

function subscribeToLocale() {
  return () => undefined;
}

function getServerLocale(): AppLocale {
  return defaultLocale;
}

export default function GlobalError({ error, retry }: GlobalErrorProps) {
  const locale = useSyncExternalStore<AppLocale>(
    subscribeToLocale,
    getClientLocale,
    getServerLocale,
  );
  const copy = globalErrorCopy[locale];

  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang={locale} dir={localeDirections[locale]}>
      <title>{copy.documentTitle}</title>
      <meta name="color-scheme" content="light dark" />
      <body
        style={{
          margin: 0,
          backgroundColor: "Canvas",
          color: "CanvasText",
          colorScheme: "light dark",
          fontFamily:
            "ui-sans-serif, system-ui, sans-serif, Apple Color Emoji, Segoe UI Emoji",
        }}
      >
        <main
          style={{
            boxSizing: "border-box",
            display: "flex",
            minHeight: "100svh",
            alignItems: "center",
            justifyContent: "center",
            padding: "1.5rem",
          }}
        >
          <section role="alert" style={{ width: "100%", maxWidth: "28rem" }}>
            <p style={{ margin: 0, fontSize: "0.875rem", fontWeight: 500 }}>
              {copy.code}
            </p>
            <h1
              style={{
                margin: "0.5rem 0 0",
                fontSize: "1.875rem",
                lineHeight: 1.2,
              }}
            >
              {copy.title}
            </h1>
            <p style={{ margin: "0.5rem 0 0", lineHeight: 1.5 }}>
              {copy.description}
            </p>
            <button
              type="button"
              onClick={retry}
              style={{
                marginTop: "1.5rem",
                border: "1px solid ButtonBorder",
                borderRadius: "0.5rem",
                padding: "0.5rem 0.75rem",
                backgroundColor: "ButtonFace",
                color: "ButtonText",
                cursor: "pointer",
                font: "inherit",
              }}
            >
              {copy.retry}
            </button>
          </section>
        </main>
      </body>
    </html>
  );
}
