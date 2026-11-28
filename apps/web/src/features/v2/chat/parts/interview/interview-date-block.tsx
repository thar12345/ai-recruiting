import { useFormatter, useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

import type { interviewTimeZones } from "./schema";

/**
 * The calendar tile at the left of the card. It repeats what the time line
 * says, so it is hidden from assistive technology. Without a booking it holds
 * a placeholder date.
 */
export function InterviewDateBlock({
  booking,
}: Readonly<{
  booking?: Readonly<{
    startsAt: number;
    timeZone: (typeof interviewTimeZones)[number];
  }>;
}>) {
  const t = useTranslations("V2.Chat.parts.interview");
  const format = useFormatter();

  return (
    <div
      aria-hidden="true"
      data-slot="interview-date-block"
      className={cn(
        "flex size-14 shrink-0 flex-col items-center justify-center rounded-lg sm:size-16",
        booking === undefined
          ? "bg-v2-warning-tint text-v2-warning-foreground"
          : "bg-v2-accent-tint text-v2-accent",
      )}
    >
      <span className="type-v2-small font-semibold uppercase">
        {booking === undefined
          ? t("datePlaceholder")
          : format.dateTime(new Date(booking.startsAt), {
              month: "short",
              timeZone: booking.timeZone,
            })}
      </span>
      <span className="type-v2-figure-compact">
        {booking === undefined
          ? t("noDate")
          : format.dateTime(new Date(booking.startsAt), {
              day: "numeric",
              timeZone: booking.timeZone,
            })}
      </span>
    </div>
  );
}
