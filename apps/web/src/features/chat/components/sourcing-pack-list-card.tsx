import { useFormatter, useTranslations } from "next-intl";

import { ChatLink } from "@/features/chat/components/chat-link";
import { PackOpenButton } from "@/features/chat/components/pack-open-button";
import { usePackPanelHost } from "@/features/chat/pack-panel-host";
import { SourcingPackStatusBadge } from "@/features/chat/components/sourcing-pack-status-badge";
import type {
  SourcingPackListModel,
  SourcingPackListRowModel,
} from "@/features/chat/tool-result-view-model";

function PackRow({ row }: Readonly<{ row: SourcingPackListRowModel }>) {
  const t = useTranslations("Product.Chat.toolResult");
  const format = useFormatter();
  // A run that cannot be read yet has no candidates to open, so it keeps its link.
  const inPanel = usePackPanelHost() !== null && row.readable;
  const heading = t("pack.heading", { run: row.runNumber });
  return (
    <li className="flex min-w-0 flex-col gap-1 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        {!inPanel ? (
          <ChatLink
            className="type-reading font-medium break-words text-primary"
            href={row.href}
          >
            {heading}
          </ChatLink>
        ) : (
          <p className="type-reading font-medium break-words">{heading}</p>
        )}
        <SourcingPackStatusBadge status={row.status} />
      </div>
      {inPanel ? null : (
        <p className="type-reading text-muted-foreground">
          {t("pack.counts", {
            matches: row.matches,
            nearMisses: row.nearMisses,
          })}
        </p>
      )}
      <p className="type-body text-muted-foreground">
        {t("packList.meta", {
          date: format.dateTime(new Date(row.startedAt), {
            dateStyle: "medium",
            timeZone: "UTC",
          }),
          thread: row.threadNumber,
        })}
      </p>
      {inPanel ? (
        <PackOpenButton
          label={t("pack.openInPanelLabel", { run: row.runNumber })}
          matches={row.matches}
          nearMisses={row.nearMisses}
          opener={row.opener}
        />
      ) : null}
    </li>
  );
}

/** A Role's runs, newest first, each with its counts and a link to its search. */
export function SourcingPackListCard({
  model,
}: Readonly<{ model: SourcingPackListModel }>) {
  const t = useTranslations("Product.Chat.toolResult");
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="type-reading font-semibold">{t("packList.label")}</p>
      {model.total > model.rows.length ? (
        <p className="type-body text-muted-foreground">
          {t("packList.showing", {
            shown: model.rows.length,
            total: model.total,
          })}
        </p>
      ) : null}
      <ul
        aria-label={t("packList.label")}
        className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card px-3"
      >
        {model.rows.map((row) => (
          <PackRow key={row.packId} row={row} />
        ))}
      </ul>
    </div>
  );
}
