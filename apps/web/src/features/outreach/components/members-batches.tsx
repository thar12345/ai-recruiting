"use client";

import { useActionState, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { ChevronDownIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  idleMembersDismissalState,
  type MembersDismissalState,
} from "../members-action-state";
import { dismissMembersBatchAction } from "../members-actions";
import type { MembersBatchView, MembersView } from "../members-view-model";
import { MembersRefresher } from "./members-refresher";

const exclusionKeys = {
  suppressed: "exclusions.suppressed",
  already_published: "exclusions.alreadyPublished",
  not_in_ready_pool: "exclusions.notReady",
} as const;
const batchCountKeys = {
  pending_enrichment: "batchCounts.pending",
  email_eligible: "batchCounts.eligible",
  linkedin_only: "batchCounts.linkedinOnly",
  blocked: "batchCounts.blocked",
  enrolled: "batchCounts.enrolled",
  completed: "batchCounts.completed",
} as const;

function BatchDetails({ batch }: { batch: MembersBatchView }) {
  const t = useTranslations("Product.Outreach.members");
  const format = useFormatter();
  const date = format.dateTime(new Date(batch.confirmedAt), {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  });
  return (
    <div className="min-w-0 space-y-2 break-words">
      <p className="font-medium">
        {t("batchPublished", {
          published: batch.publishedCount,
          excluded: batch.exclusions.length,
        })}
      </p>
      <p className="type-caption text-muted-foreground">
        {batch.publishedByName === null
          ? t("batchUnattributed", { date })
          : t("batchBy", { date, name: batch.publishedByName })}
      </p>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 type-caption text-muted-foreground">
        {batch.counts.map(({ status, count }) => (
          <li key={status}>{t(batchCountKeys[status], { count })}</li>
        ))}
      </ul>
      {batch.exclusions.length > 0 ? (
        <ul
          aria-label={t("notPublished")}
          className="space-y-1 rounded-lg bg-muted p-3 type-caption"
        >
          {batch.exclusions.map((item) => (
            <li key={item.candidacyId} className="flex flex-wrap gap-x-2">
              <span className="font-medium">
                {item.fullName ?? t("candidateUnavailable")}
              </span>
              <span>{t(exclusionKeys[item.reason])}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const dismissalErrorKeys = {
  invalid_request: "dismissal.invalid",
  unavailable: "dismissal.unavailable",
  not_found: "dismissal.notFound",
  archived: "dismissal.archived",
  actor_forbidden: "dismissal.forbidden",
} as const;

export function LatestMembersBatch({
  batch,
  roleId,
  onDismissed,
}: {
  batch: MembersBatchView;
  roleId: string;
  onDismissed: (batchId: string) => void;
}) {
  const t = useTranslations("Product.Outreach.members");
  const [state, action, pending] = useActionState(
    async (previous: MembersDismissalState, formData: FormData) => {
      const result = await dismissMembersBatchAction(previous, formData);
      if (result.status === "success") onDismissed(result.batchId);
      return result;
    },
    idleMembersDismissalState,
  );
  const dismissed = state.status === "success" && state.batchId === batch.id;
  if (dismissed || batch.dismissed) return null;
  return (
    <aside
      aria-label={t("latestBatch")}
      className="min-w-0 space-y-3 rounded-lg border border-info/20 bg-info/5 p-3"
    >
      <h4 className="type-label font-medium">{t("latestBatch")}</h4>
      <BatchDetails batch={batch} />
      <form
        action={action}
        className="space-y-2"
        data-members-mutation
        aria-busy={pending}
      >
        <input type="hidden" name="roleId" value={roleId} />
        <input type="hidden" name="batchId" value={batch.id} />
        <Button
          type="submit"
          variant="outline"
          size="sm"
          className="h-auto min-h-7 max-w-full min-w-0 py-1 whitespace-normal"
          disabled={pending}
        >
          <span className="min-w-0 break-words">
            {pending ? t("dismissing") : t("dismissBatch")}
          </span>
        </Button>
        {state.status === "error" ? (
          <p role="alert" className="type-caption text-destructive">
            {t(dismissalErrorKeys[state.code])}
          </p>
        ) : null}
      </form>
    </aside>
  );
}

export function MembersHistory({ view }: { view: MembersView }) {
  const t = useTranslations("Product.Outreach.members");
  const format = useFormatter();
  const [batchesOpen, setBatchesOpen] = useState(false);
  const [exportsOpen, setExportsOpen] = useState(false);
  return (
    <div className="min-w-0 divide-y rounded-lg border">
      <Collapsible open={batchesOpen} onOpenChange={setBatchesOpen}>
        <CollapsibleTrigger
          render={
            <Button
              variant="ghost"
              className="h-auto w-full justify-between p-3 whitespace-normal"
            />
          }
        >
          <span>{t("batches")}</span>
          <ChevronDownIcon
            aria-hidden="true"
            className={batchesOpen ? "rotate-180" : undefined}
          />
        </CollapsibleTrigger>
        <CollapsibleContent className="px-3 pb-3">
          {view.batches.status === "unavailable" ? (
            <div className="space-y-2">
              <p>{t("batchesUnavailable")}</p>
              <MembersRefresher retry announce={false} />
            </div>
          ) : view.batches.value.length === 0 ? (
            <p className="text-muted-foreground">{t("noBatches")}</p>
          ) : (
            <ul className="space-y-4">
              {view.batches.value.map((batch) => (
                <li
                  key={batch.id}
                  className="border-t pt-3 first:border-0 first:pt-0"
                >
                  <BatchDetails batch={batch} />
                </li>
              ))}
            </ul>
          )}
        </CollapsibleContent>
      </Collapsible>
      <Collapsible open={exportsOpen} onOpenChange={setExportsOpen}>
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
            className={exportsOpen ? "rotate-180" : undefined}
          />
        </CollapsibleTrigger>
        <CollapsibleContent className="px-3 pb-3">
          {view.exports.status === "unavailable" ? (
            <div className="space-y-2">
              <p>{t("exportsUnavailable")}</p>
              <MembersRefresher retry announce={false} />
            </div>
          ) : view.exports.value.length === 0 ? (
            <p className="text-muted-foreground">{t("noExports")}</p>
          ) : (
            <ul className="space-y-3">
              {view.exports.value.map((item) => (
                <li key={item.id} className="space-y-1 break-words">
                  <p>{t("exportRows", { count: item.rowCount })}</p>
                  <p className="type-caption text-muted-foreground">
                    {item.createdByName === null
                      ? t("batchUnattributed", {
                          date: format.dateTime(new Date(item.createdAt), {
                            dateStyle: "medium",
                            timeStyle: "short",
                            timeZone: "UTC",
                          }),
                        })
                      : t("batchBy", {
                          name: item.createdByName,
                          date: format.dateTime(new Date(item.createdAt), {
                            dateStyle: "medium",
                            timeStyle: "short",
                            timeZone: "UTC",
                          }),
                        })}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
