"use client";

import { useActionState, useId } from "react";
import { useFormatter, useTranslations } from "next-intl";

import type { AmbiguousMeetingBooking as Booking } from "@provena/application";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

import { resolveMeetingBookingAction } from "../booking-sync-actions";
import { idleMeetingBookingResolveState } from "../booking-sync-view";

function AmbiguousBooking({ booking }: Readonly<{ booking: Booking }>) {
  const t = useTranslations("Product.Company.bookingSync.ambiguous");
  const format = useFormatter();
  const selectId = useId();
  const [link, linkAction, linking] = useActionState(
    resolveMeetingBookingAction,
    idleMeetingBookingResolveState,
  );
  const [dismiss, dismissAction, dismissing] = useActionState(
    resolveMeetingBookingAction,
    idleMeetingBookingResolveState,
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
      data-ambiguous-meeting-booking={booking.id}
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

export function AmbiguousMeetingBookings({
  bookings,
}: Readonly<{ bookings: readonly Booking[] }>) {
  const t = useTranslations("Product.Company.bookingSync.ambiguous");
  if (bookings.length === 0) return null;
  return (
    <section
      aria-labelledby="ambiguous-meeting-bookings-title"
      className="flex flex-col gap-2"
    >
      <h3
        id="ambiguous-meeting-bookings-title"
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
