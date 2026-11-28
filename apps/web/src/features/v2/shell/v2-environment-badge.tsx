import { useTranslations } from "next-intl";

import type { EnvironmentAccent } from "@/design-system/environment-accent";

/** Names the deployment so nobody mistakes it for production. */
export function V2EnvironmentBadge({
  environment,
}: Readonly<{ environment: EnvironmentAccent | undefined }>) {
  const t = useTranslations("V2.Shell.environment");

  if (environment !== "local" && environment !== "staging") return null;

  return (
    <span
      data-slot="v2-environment-badge"
      className="rounded-full bg-v2-track px-2 py-0.5 type-v2-label font-semibold text-v2-track-foreground"
    >
      {environment === "local" ? t("local") : t("staging")}
    </span>
  );
}
