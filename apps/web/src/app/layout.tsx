import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import "@fontsource-variable/instrument-sans";
import "./globals.css";

import { webPublicConfig } from "@provena/config/web-public";

import { ThemeProvider } from "@/components/theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { environmentAccent } from "@/design-system/environment-accent";
import { localeDirections } from "@/i18n/config";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("App");

  return {
    title: t("name"),
    description: t("description"),
    icons: {
      icon: [
        {
          url: "/brand/provena-logo-black.svg",
          type: "image/svg+xml",
          sizes: "any",
          media: "(prefers-color-scheme: light)",
        },
        {
          url: "/brand/provena-logo.svg",
          type: "image/svg+xml",
          sizes: "any",
          media: "(prefers-color-scheme: dark)",
        },
      ],
    },
  };
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const locale = await getLocale();

  return (
    <html
      lang={locale}
      dir={localeDirections[locale]}
      data-environment-accent={environmentAccent(webPublicConfig.appEnv)}
      suppressHydrationWarning
    >
      <body>
        <NextIntlClientProvider>
          <ThemeProvider
            attribute="class"
            defaultTheme="system"
            enableSystem
            disableTransitionOnChange
          >
            <TooltipProvider>{children}</TooltipProvider>
          </ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
