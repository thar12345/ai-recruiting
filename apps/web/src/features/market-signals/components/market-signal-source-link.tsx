import { ExternalLinkIcon } from "lucide-react";
import { useTranslations } from "next-intl";

/**
 * A link to the page a news signal was found on. It opens in a new tab, shows the publisher as its
 * text and says in its name that it leaves the app, so the icon is only decoration.
 */
export function MarketSignalSourceLink({
  publisher,
  url,
}: Readonly<{ publisher: string; url: string }>) {
  const t = useTranslations("Product.MarketSignals.source");

  return (
    <a
      aria-label={t("linkLabel", { publisher })}
      className="inline-flex min-w-0 items-center gap-1 rounded-sm break-all text-foreground underline underline-offset-4 outline-none hover:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
      href={url}
      rel="noopener noreferrer"
      target="_blank"
    >
      <span>{publisher}</span>
      <ExternalLinkIcon aria-hidden="true" className="size-3.5 shrink-0" />
    </a>
  );
}
