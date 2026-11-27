import { useTranslations } from "next-intl";

import { V2Card } from "../../kit/v2-card";
import { V2PillButton } from "../../kit/v2-pill-button";

/** Says a section did not load and offers to try again. It never shows a number. */
export function HomeSectionError({
  label,
  onRetry,
}: Readonly<{ label: string; onRetry: () => void }>) {
  const t = useTranslations("V2.Home.status");

  return (
    <div className="flex flex-col items-start gap-3">
      <p role="alert" className="font-medium text-v2-error">
        {t("error")}
      </p>
      <V2PillButton
        variant="secondary"
        size="compact"
        aria-label={t("retryFor", { section: label })}
        onClick={onRetry}
      >
        {t("retry")}
      </V2PillButton>
    </div>
  );
}

/** The error state of a count card: its label, then the error. */
export function HomeCardError({
  label,
  onRetry,
}: Readonly<{ label: string; onRetry: () => void }>) {
  return (
    <V2Card className="flex flex-col gap-3 p-5">
      <span className="font-medium text-v2-muted-foreground">{label}</span>
      <HomeSectionError label={label} onRetry={onRetry} />
    </V2Card>
  );
}
