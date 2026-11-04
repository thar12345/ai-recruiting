"use client";

import { useActionState, useId, useRef } from "react";

import { CircleAlertIcon, LoaderCircleIcon, UserPlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { linkedInImportMaximumUrls } from "@provena/domain";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  idleLinkedInImportActionState,
  type LinkedInImportActionErrorCode,
  type LinkedInImportActionState,
} from "@/features/roles/linkedin-import-action-state";
import { importLinkedInProfilesAction } from "@/features/roles/linkedin-import-actions";
import type { LinkedInImportRowDisplay } from "@/features/roles/linkedin-import-view-model";
import type { SourcingImportEntryView } from "@/features/roles/sourcing-view-model";

import {
  CandidateCardsComponent,
  EarlierRunCards,
} from "./candidate-cards-component";
import type { ChatComponentCards } from "./chat-component";
import { TryAgainButton } from "./components/run-status";
import { useSourcingPollHold } from "./sourcing-status-poller";

const errorKeys = {
  "checklist-required": "errors.checklistRequired",
  conflict: "errors.conflict",
  "import-active": "errors.importActive",
  invalid: "errors.invalid",
  locked: "errors.locked",
  "not-approved": "errors.notApproved",
  "not-found": "errors.notFound",
  "role-brain-not-approved": "errors.roleBrainNotApproved",
  "role-inactive": "errors.roleInactive",
  "role-locked": "errors.roleLocked",
  unavailable: "errors.unavailable",
} as const satisfies Record<LinkedInImportActionErrorCode, string>;

/**
 * Why an import request was refused, in words. A refused paste names each
 * refused line; any other refusal is one sentence. Nothing was stored for
 * either, so the Member's draft is still theirs to correct.
 */
export function ImportRefusal({
  state,
}: Readonly<{ state: LinkedInImportActionState }>) {
  const t = useTranslations("Product.Role.sourcing.components.import");
  if (state.status === "error") {
    return (
      <Alert role="alert" variant="destructive">
        <CircleAlertIcon aria-hidden="true" />
        <AlertDescription>{t(errorKeys[state.code])}</AlertDescription>
      </Alert>
    );
  }
  if (state.status !== "rejected") return null;
  return (
    <Alert role="alert" variant="destructive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertDescription>
        {state.empty ? (
          <p>{t("validation.empty")}</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {state.rejections.map((rejection, index) => (
              <li key={`${rejection.line}-${index}`}>
                {rejection.reason === "over_limit"
                  ? t("validation.overLimit", {
                      line: rejection.line,
                      max: linkedInImportMaximumUrls,
                    })
                  : t("validation.invalidLine", { line: rejection.line })}
              </li>
            ))}
          </ul>
        )}
      </AlertDescription>
    </Alert>
  );
}

function ReasonText({ row }: Readonly<{ row: LinkedInImportRowDisplay }>) {
  const t = useTranslations("Product.Role.sourcing.components.import");
  const { detail } = row;
  if (detail.kind === "failure") return t(`failed.${detail.key}`);
  if (detail.kind === "outcome") return t(`outcome.${detail.key}`);
  return null;
}

/** Why the chat cannot start an import now; the words are `retryBlocked.*`. */
export type ImportRetryBlockedReason =
  "busy" | "importActive" | "notApproved" | "readOnly";

/**
 * One LinkedIn import in the chat: what became of the URLs, then the people it
 * made candidates as cards the Member approves or rejects. An import writes no
 * status turn, so its cards hang on none and a decision is stored with the page
 * it was read on. A URL that was not imported is a line with its reason in
 * words; the failed ones can be sent again as a new import, and a person who
 * already succeeded is left as they are.
 */
export function ImportEntry({
  cards,
  cardsMode,
  entry,
  retryBlockedReason,
  roleId,
}: Readonly<{
  cards: ChatComponentCards | undefined;
  /** `eager`: the page read this import's cards. `lazy`: an older import,
   * whose cards are read when the Member opens its group. */
  cardsMode: "eager" | "lazy";
  entry: SourcingImportEntryView;
  /** Why the chat cannot start an import now, or null when it can: another
   * import is running, the Role's approval has moved on from the chat's
   * current proposal, the agent is answering, or the chat is read-only. */
  retryBlockedReason: ImportRetryBlockedReason | null;
  roleId: string;
}>) {
  const t = useTranslations("Product.Role.sourcing.components.import");
  const tCards = useTranslations("Product.Role.sourcing.components.cards");
  const retryHintId = useId();
  const idempotencyKey = useRef<string | null>(null);
  const [state, retryAction, pending] = useActionState(
    async (
      previous: LinkedInImportActionState,
      formData: FormData,
    ): Promise<LinkedInImportActionState> => {
      // One key per attempt: a repeated press replays the same request.
      idempotencyKey.current ??= crypto.randomUUID();
      formData.set("idempotencyKey", idempotencyKey.current);
      const result = await importLinkedInProfilesAction(previous, formData);
      if (result.status === "queued") idempotencyKey.current = null;
      return result;
    },
    idleLinkedInImportActionState,
  );
  useSourcingPollHold(pending);

  // The scoring repair names the run's latest evaluation job, which only the
  // cards the page read carry.
  const runCards = cards?.data[entry.runId];
  const repairJobId =
    runCards?.status === "ready" ? runCards.run.evaluationJobId : undefined;
  const listed = entry.rows.filter((row) => row.detail.kind !== "imported");
  const retryCount = entry.retryUrls.length;
  const date = new Date(entry.createdAt);

  return (
    <section
      aria-label={t("sectionLabel", { runNumber: entry.runNumber })}
      className="flex min-w-0 flex-col gap-3"
      data-slot="import-entry"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <p className="type-label">{t("title")}</p>
        <p className="type-caption text-muted-foreground">
          {entry.importedByName === null
            ? t("sourceNoName", { date })
            : t("source", { date, name: entry.importedByName })}
        </p>
        <p className="type-caption text-muted-foreground" role="status">
          {entry.inFlight
            ? t("progress", {
                settled: entry.settledCount,
                total: entry.rowCount,
              })
            : t("summary", {
                alreadyInRole: entry.summary.alreadyInRoleCount,
                failed: entry.summary.failedCount,
                imported: entry.summary.importedCount,
                suppressed: entry.summary.suppressedCount,
              })}
        </p>
      </div>

      {entry.scoringIncomplete ? (
        <div className="flex flex-col items-start gap-2">
          <p className="type-caption text-muted-foreground" role="status">
            {t("judgingIncomplete")}
          </p>
          {repairJobId === undefined || cards === undefined ? null : (
            <TryAgainButton
              evaluationJobId={repairJobId}
              repair
              roleId={roleId}
              runId={entry.runId}
              threadId={entry.strategyId}
            />
          )}
        </div>
      ) : null}

      {!entry.showsCards ? null : cardsMode === "eager" ? (
        <CandidateCardsComponent
          data={cards?.data[entry.runId]}
          env={cards?.env}
          turnId={null}
          watchRun={false}
        />
      ) : (
        <EarlierRunCards
          env={cards?.env}
          label={tCards("headingImport", {
            count: entry.summary.importedCount,
          })}
          run={{
            runId: entry.runId,
            runNumber: entry.runNumber,
            turnId: null,
            undecidedCount: entry.summary.importedCount,
          }}
          turnId={null}
        />
      )}

      {listed.length === 0 ? null : (
        <ul
          aria-label={t("listLabel")}
          className="m-0 flex list-none flex-col gap-2 p-0"
        >
          {listed.map((row) => (
            <li className="flex min-w-0 flex-col" key={row.rowNumber}>
              <span className="type-caption break-all">
                {row.profileAddress}
              </span>
              <span className="type-caption text-muted-foreground">
                <ReasonText row={row} />
              </span>
            </li>
          ))}
        </ul>
      )}

      {entry.inFlight || retryCount === 0 ? null : (
        <form action={retryAction} className="flex flex-col items-start gap-2">
          <input name="roleId" type="hidden" value={roleId} />
          <input name="threadId" type="hidden" value={entry.strategyId} />
          <input name="urls" type="hidden" value={entry.retryUrls.join("\n")} />
          <Button
            aria-busy={pending}
            className="min-h-11 lg:min-h-0"
            aria-describedby={
              retryBlockedReason === null ? undefined : retryHintId
            }
            disabled={pending || retryBlockedReason !== null}
            size="sm"
            type="submit"
            variant="outline"
          >
            {pending ? (
              <LoaderCircleIcon
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
                data-icon="inline-start"
              />
            ) : (
              <UserPlusIcon aria-hidden="true" data-icon="inline-start" />
            )}
            {pending ? t("retrying") : t("retry", { count: retryCount })}
          </Button>
          {retryBlockedReason === null ? null : (
            <p className="type-caption text-muted-foreground" id={retryHintId}>
              {t(`retryBlocked.${retryBlockedReason}`)}
            </p>
          )}
          <ImportRefusal state={state} />
        </form>
      )}
    </section>
  );
}
