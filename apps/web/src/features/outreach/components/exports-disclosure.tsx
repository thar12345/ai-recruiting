"use client";

import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { ChevronDownIcon, DownloadIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { type MembersView } from "../members-view-model";
import { HeyReachExportSheet } from "./heyreach-export-sheet";
import { MembersRefresher } from "./members-refresher";

/**
 * `screens.md` PS37. The files this Role has written, and the one place a CPL
 * can get any of them back.
 *
 * An export is a stored record rather than a transient download, so this list
 * outlives the sheet that wrote it and stays readable on an archived Role --
 * only the entry point that would write a new one goes away. Re-downloading
 * serves the original bytes and creates nothing (E4, E8).
 */
export function ExportsDisclosure({ view }: { view: MembersView }) {
  const t = useTranslations("Product.Outreach.members");
  const exportT = useTranslations("Product.Outreach.members.export");
  const format = useFormatter();
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger
        render={
          <Button
            variant="ghost"
            className="h-auto w-full justify-between p-3 whitespace-normal"
          />
        }
      >
        <span>{t("exports")}</span>
        <ChevronDownIcon
          aria-hidden="true"
          className={open ? "rotate-180" : undefined}
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 px-3 pb-3">
        {view.exports.status === "unavailable" ? (
          <div className="space-y-2">
            <p>{t("exportsUnavailable")}</p>
            <MembersRefresher retry announce={false} />
          </div>
        ) : view.exports.value.length === 0 ? (
          <p className="text-muted-foreground">{t("noExports")}</p>
        ) : (
          <ul className="space-y-3">
            {view.exports.value.map((item) => {
              const date = format.dateTime(new Date(item.createdAt), {
                dateStyle: "medium",
                timeStyle: "short",
                timeZone: "UTC",
              });
              return (
                <li key={item.id} className="space-y-1 break-words">
                  <p>{t("exportRows", { count: item.rowCount })}</p>
                  <p className="type-caption text-muted-foreground">
                    {item.createdByName === null
                      ? t("batchUnattributed", { date })
                      : t("batchBy", { date, name: item.createdByName })}
                  </p>
                  <Button
                    aria-label={exportT("past.download", { date })}
                    nativeButton={false}
                    render={
                      <a
                        href={`/roles/${view.roleId}/outreach/exports/${item.id}`}
                      />
                    }
                    role="link"
                    size="sm"
                    variant="outline"
                  >
                    <DownloadIcon aria-hidden="true" data-icon="inline-start" />
                    {exportT("past.downloadLabel")}
                  </Button>
                  {view.archived ? null : (
                    <HeyReachExportSheet
                      exports={view.exports}
                      roleId={view.roleId}
                      scope={{ kind: "export", exportId: item.id }}
                      triggerLabel={exportT("past.regenerate")}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {/* A campaign with nobody LinkedIn-only has no export to offer, and a
            sheet reading "everyone has already been exported" would be the
            wrong sentence for a Role that never had one. */}
        {view.archived || view.unexportedLinkedinOnlyCount === 0 ? null : (
          <HeyReachExportSheet
            exports={view.exports}
            roleId={view.roleId}
            scope={{ kind: "campaign" }}
            triggerLabel={exportT("open", {
              count: view.unexportedLinkedinOnlyCount,
            })}
          />
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
