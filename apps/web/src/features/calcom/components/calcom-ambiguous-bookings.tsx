"use client";

import { useActionState, useId } from "react";
import { useFormatter, useTranslations } from "next-intl";

import type { CalcomAmbiguousBooking } from "@provena/application";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

import { resolveCalcomBookingAction } from "../calcom-actions";
import { idleCalcomResolveState } from "../calcom-view";

function AmbiguousBooking({
  booking,
}: Readonly<{ booking: CalcomAmbiguousBooking }>) {
  const t = useTranslations("Product.Company.calcom.ambiguous");
  const format = useFormatter();
  const selectId = useId();
  const [link, linkAction, linking] = useActionState(
    resolveCalcomBookingAction,
    idleCalcomResolveState,
  );
  const [dismiss, dismissAction, dismissing] = useActionState(
    resolveCalcomBookingAction,
    idleCalcomResolveState,
  );
  const error =
    link.status === "error"
      ? link.code
      : dismiss.status === "error"
        ? dismiss.code
        : null;
  const when = format.dateTime(new Date(booking.startAt), {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const who = booking.attendeeEmail ?? t("emailRemoved");
  return (
    <li
      className="flex min-w-0 flex-col gap-2 rounded-lg border p-3"
      data-calcom-ambiguous={booking.id}
    >
      <p className="text-sm">{t("booking", { date: when, email: who })}</p>
      {booking.options.length > 0 ? (
        <form
          action={linkAction}
          className="flex min-w-0 flex-wrap items-end gap-2"
        >
          <input type="hidden" name="bookingId" value={booking.id} />
          <input type="hidden" name="action" value="link" />
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor={selectId}>{t("candidate")}</Label>
            <select
              id={selectId}
              name="candidacyId"
              required
              className="h-9 min-w-0 rounded-md border border-input bg-background px-3 text-sm"
            >
              {booking.options.map((option) => (
                <option key={option.candidacyId} value={option.candidacyId}>
                  {t("option", {
                    name: option.candidateName,
                    role: option.roleTitle,
                  })}
                </option>
              ))}
            </select>
          </div>
          <Button
            type="submit"
            size="sm"
            disabled={linking}
            aria-label={t("linkLabel", { date: when, email: who })}
          >
            {t("link")}
          </Button>
        </form>
      ) : null}
      <form action={dismissAction}>
        <input type="hidden" name="bookingId" value={booking.id} />
        <input type="hidden" name="action" value="dismiss" />
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={dismissing}
          aria-label={t("dismissLabel", { date: when, email: who })}
        >
          {t("dismiss")}
        </Button>
      </form>
      {error !== null ? (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${error}`)}
        </p>
      ) : null}
    </li>
  );
}

export function CalcomAmbiguousBookings({
  bookings,
}: Readonly<{ bookings: readonly CalcomAmbiguousBooking[] }>) {
  const t = useTranslations("Product.Company.calcom.ambiguous");
  if (bookings.length === 0) return null;
  return (
    <section
      aria-labelledby="calcom-ambiguous-title"
      className="flex flex-col gap-2"
    >
      <h3
        id="calcom-ambiguous-title"
        className="type-section-title font-semibold"
      >
        {t("title")}
      </h3>
      <p className="text-sm text-muted-foreground">{t("description")}</p>
      <ul className="flex flex-col gap-2">
        {bookings.map((booking) => (
          <AmbiguousBooking key={booking.id} booking={booking} />
        ))}
      </ul>
    </section>
  );
}
