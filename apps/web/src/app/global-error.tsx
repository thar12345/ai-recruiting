"use client";

import messages from "../../messages/en.json";
import { defaultLocale } from "@/i18n/config";

type GlobalErrorProps = {
  error: Error & { digest?: string };
  retry: () => void;
};

const copy = messages.AppState.globalError;

export default function GlobalError({ retry }: GlobalErrorProps) {
  return (
    <html lang={defaultLocale}>
      <title>{`${copy.title} – ${messages.App.name}`}</title>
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
