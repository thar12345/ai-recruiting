import { BanIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

import { V2Tag } from "../../../kit/v2-tag";
import type { EmailThreadData } from "./schema";

function Chips({
  children,
  label,
}: Readonly<{ children: ReactNode; label: string }>) {
  return (
    <ul aria-label={label} className="flex min-w-0 flex-wrap gap-2">
      {children}
    </ul>
  );
}

export function EmailThreadOutcome({
  candidateName,
  outcome,
}: Readonly<{
  candidateName: string;
  outcome: EmailThreadData["outcome"];
}>) {
  const t = useTranslations("V2.Chat.parts.emailThread");

  if (outcome.status === "suppressed") {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-v2-input bg-v2-subtle p-3">
        <BanIcon
          aria-hidden="true"
          className="size-4 text-v2-muted-foreground"
        />
        <V2Tag tone="neutral">{t("suppressed.tag")}</V2Tag>
        <p className="min-w-0 type-v2-body text-v2-foreground">
          {t("suppressed.text", { name: candidateName })}
        </p>
      </div>
    );
  }

  if (outcome.status === "held") {
    return (
      <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-v2-input bg-v2-subtle p-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <V2Tag tone="warning">{t("held.tag")}</V2Tag>
          <p className="min-w-0 type-v2-body text-v2-foreground">
            {outcome.reason}
          </p>
        </div>
        <p className="type-v2-small text-v2-muted-foreground">
          {t("held.missing")}
        </p>
        <Chips label={t("held.missing")}>
          {outcome.missingTopics.map((topic) => (
            <li key={topic} className="max-w-full min-w-0">
              <V2Tag tone="warning" className="max-w-full whitespace-normal">
                {topic}
              </V2Tag>
            </li>
          ))}
        </Chips>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-v2-border bg-v2-surface p-3">
      <p className="type-v2-small text-v2-muted-foreground">
        {t("answered.used")}
      </p>
      <Chips label={t("answered.used")}>
        {outcome.usedItems.map(({ brain, item }) => (
          <li key={`${brain}-${item}`} className="max-w-full min-w-0">
            <V2Tag tone="outline" className="max-w-full whitespace-normal">
              {t("answered.item", { brain, item })}
            </V2Tag>
          </li>
        ))}
      </Chips>
    </div>
  );
}
