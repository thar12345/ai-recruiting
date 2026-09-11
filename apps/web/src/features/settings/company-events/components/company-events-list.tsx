import { useFormatter, useTranslations } from "next-intl";
import { CircleAlertIcon, NewspaperIcon } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import type { CompanyEventsView } from "@/features/settings/company-events/company-events-data";

function httpsUrl(value: string | null): string | null {
  if (value === null) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

const linkClassName =
  "font-medium text-primary underline underline-offset-4 wrap-anywhere";

/** Every event shows where it came from; layoffs.fyi rows link their attribution. */
export function CompanyEventsList({
  view,
}: Readonly<{ view: CompanyEventsView }>) {
  const t = useTranslations("Product.Settings.companyEvents.list");
  const format = useFormatter();

  if (view.status === "unavailable")
    return (
      <>
        <CardHeader>
          <CardTitle>{t("title")}</CardTitle>
        </CardHeader>
        <CardContent>
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertDescription>{t("unavailable")}</AlertDescription>
          </Alert>
        </CardContent>
      </>
    );

  return (
    <>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        {view.events.length === 0 ? null : (
          <CardDescription>
            {t("description", {
              shown: view.events.length,
              total: view.totalCount,
            })}
          </CardDescription>
        )}
      </CardHeader>
      <CardContent>
        {view.events.length === 0 ? (
          <Empty className="min-h-36 border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <NewspaperIcon />
              </EmptyMedia>
              <EmptyTitle>{t("empty")}</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="flex flex-col gap-2">
            {view.events.map((event) => {
              const attributionUrl = httpsUrl(event.attributionUrl);
              const sourceUrl = httpsUrl(event.sourceUrl);
              const attribution = t("attribution", {
                label: t(`sources.${event.source}`),
              });
              return (
                <li
                  key={event.id}
                  className="flex min-w-0 flex-col gap-1 rounded-lg bg-muted/50 p-3"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="font-medium wrap-anywhere">
                      {event.companyName}
                    </span>
                    <Badge
                      variant="secondary"
                      className="h-auto min-h-5 max-w-full min-w-0 wrap-anywhere whitespace-normal"
                    >
                      {t(`kinds.${event.kind}`)}
                    </Badge>
                  </div>
                  <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
                    <span>
                      {t("eventDate", {
                        date: format.dateTime(
                          new Date(`${event.eventDate}T00:00:00.000Z`),
                          {
                            day: "numeric",
                            month: "short",
                            timeZone: "UTC",
                            year: "numeric",
                          },
                        ),
                      })}
                    </span>
                    {event.affectedCount === null ? null : (
                      <span>
                        {t("affectedCount", { count: event.affectedCount })}
                      </span>
                    )}
                    {event.affectedPercentBp === null ? null : (
                      <span>
                        {t("affectedPercent", {
                          percent: event.affectedPercentBp / 10_000,
                        })}
                      </span>
                    )}
                    {event.location === null ? null : (
                      <span className="wrap-anywhere">{event.location}</span>
                    )}
                  </div>
                  <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-sm">
                    {attributionUrl === null ? (
                      <span className="text-muted-foreground">
                        {attribution}
                      </span>
                    ) : (
                      <a
                        className={linkClassName}
                        href={attributionUrl}
                        rel="noreferrer"
                        target="_blank"
                      >
                        {attribution}
                      </a>
                    )}
                    {sourceUrl === null ? null : (
                      <a
                        className={linkClassName}
                        href={sourceUrl}
                        rel="noreferrer"
                        target="_blank"
                      >
                        {t("sourceLink")}
                      </a>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </>
  );
}
