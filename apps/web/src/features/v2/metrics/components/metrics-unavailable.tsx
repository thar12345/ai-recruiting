import { useTranslations } from "next-intl";

/** What a figure or chart reads when its own read failed: never a zero. */
export function MetricsUnavailableValue() {
  const t = useTranslations("V2.Metrics.unavailable");

  return <span>{t("value")}</span>;
}

/** The line under an unavailable section, saying nothing was drawn in its place. */
export function MetricsUnavailableNote({
  className,
}: Readonly<{ className?: string }>) {
  const t = useTranslations("V2.Metrics.unavailable");

  return <p className={className}>{t("section")}</p>;
}
