import { useTranslations } from "next-intl";

import { sequenceParagraphs, sequenceTiming } from "./sequence-timing";

/** One step of the sequence: when it is sent, its subject and its body. */
export function OutreachSequenceStepPanel({
  delayDays,
  index,
  subject,
  body,
}: Readonly<{
  body: string;
  delayDays: number;
  index: number;
  subject: string;
}>) {
  const t = useTranslations("V2.Chat.parts.outreachSequence");
  const timing = sequenceTiming(index, delayDays);

  return (
    <div className="relative flex min-w-0 flex-col gap-2 rounded-xl border border-v2-border bg-v2-subtle p-3 break-words">
      <p className="type-v2-label text-v2-muted-foreground">
        {timing.kind === "first"
          ? t("sentFirst")
          : t("sentAfter", { days: timing.days, step: timing.step })}
      </p>
      <p className="type-v2-body font-semibold text-v2-foreground">
        <span className="sr-only">{t("subject")}</span> <span>{subject}</span>
      </p>
      {sequenceParagraphs(body).map((paragraph, paragraphIndex) => (
        <p
          key={`${paragraphIndex}-${paragraph}`}
          className="type-v2-small whitespace-pre-line text-v2-foreground"
        >
          {paragraph}
        </p>
      ))}
    </div>
  );
}
