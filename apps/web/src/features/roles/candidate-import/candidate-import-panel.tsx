"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import {
  candidateImportRepairableRowResolutions,
  type CandidateImportWorkspace,
} from "@provena/contracts/browser";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  candidateImportAction,
  repairCandidateImportRowAction,
} from "./candidate-import-actions";
import { idleCandidateImportActionState } from "./candidate-import-state";

const importStatusMessageKeys = Object.freeze({
  cancelled: "cancelled",
  dead_lettered: "needsAttention",
  failed: "failed",
  pending: "pending",
  processing: "processing",
  succeeded: "succeeded",
} as const);

export function CandidateImportPanel({
  commitIdempotencyKey,
  repairIdempotencyKeys,
  roleId,
  workspace,
}: Readonly<{
  commitIdempotencyKey: string;
  repairIdempotencyKeys: Readonly<Record<string, string>>;
  roleId: string;
  workspace: CandidateImportWorkspace;
}>) {
  const t = useTranslations("Product.Role.sourcing.importsLive");
  const router = useRouter();
  const [state, action, pending] = useActionState(
    candidateImportAction,
    idleCandidateImportActionState,
  );
  const [source, setSource] = useState<"candidate_csv" | "linkedin_urls">(
    "candidate_csv",
  );
  useEffect(() => {
    // A queued commit does not revalidate, so its confirmation is not held
    // behind the page render; this refresh brings in the new import and Run.
    if (state.status === "queued") router.refresh();
  }, [router, state]);
  return (
    <Card
      aria-labelledby="candidate-import-title"
      data-testid="candidate-import-panel"
    >
      <CardHeader>
        <CardTitle>
          <h2 id="candidate-import-title">{t("title")}</h2>
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <Alert variant="warning">
          <AlertTitle>{t("blockedTitle")}</AlertTitle>
          <AlertDescription>{t("blockedDescription")}</AlertDescription>
        </Alert>
        <a
          className="text-sm font-medium text-primary underline underline-offset-4"
          download
          href="/candidate-import-template.csv"
        >
          {t("template")}
        </a>
        <form
          action={action}
          className="space-y-4"
          // Preview is the first half of one submission. React's successful
          // action reset would erase the URL bytes and change the native select
          // before confirmation can revalidate their exact preview checksum.
          onReset={(event) => event.preventDefault()}
        >
          <input
            name="idempotencyKey"
            type="hidden"
            value={commitIdempotencyKey}
          />
          <input name="roleId" type="hidden" value={roleId} />
          <label className="flex flex-col gap-1 text-sm font-medium">
            {t("inputType")}
            <select
              className="h-9 rounded-md border bg-background px-3"
              name="source"
              onChange={(event) =>
                setSource(event.target.value as typeof source)
              }
              value={source}
            >
              <option value="candidate_csv">{t("csvOption")}</option>
              <option value="linkedin_urls">{t("urlsOption")}</option>
            </select>
          </label>
          {source === "candidate_csv" ? (
            <label className="flex flex-col gap-1 text-sm font-medium">
              {t("csvLabel")}
              <Input
                accept=".csv,text/csv"
                name="candidateFile"
                required
                type="file"
              />
            </label>
          ) : (
            <label className="flex flex-col gap-1 text-sm font-medium">
              {t("urlsLabel")}
              <Textarea name="candidateUrls" required rows={6} />
            </label>
          )}
          {state.status === "preview" ? (
            <div className="space-y-3 rounded-md border p-3">
              <p className="text-sm font-medium">{t("selection")}</p>
              <p className="text-xs text-muted-foreground">
                {t("budget", {
                  blocked: state.urlLookupBlockedCount,
                  lookup: state.lookupMaximumMilliCredits,
                  scoring: state.scoringAttemptCeiling,
                })}
              </p>
              {state.preview.globalIssues.length > 0 ? (
                <p className="text-sm text-destructive">
                  {t("fileIssues", {
                    issues: state.preview.globalIssues.join(", "),
                  })}
                </p>
              ) : null}
              <div className="max-h-72 space-y-2 overflow-auto">
                {state.preview.rows.map((row) => (
                  <label
                    className="flex items-start gap-2 rounded border p-2 text-sm"
                    key={row.rowNumber}
                  >
                    <input
                      defaultChecked={state.selectedRowNumbers.includes(
                        row.rowNumber,
                      )}
                      disabled={!row.selectable}
                      name="selectedRow"
                      type="checkbox"
                      value={row.rowNumber}
                    />
                    <span>
                      {t("row", {
                        candidate:
                          row.normalized.fullName ??
                          row.normalized.linkedInUrl ??
                          t("invalidRow"),
                        row: row.rowNumber,
                      })}
                      {row.issues.length > 0 ? (
                        <span className="block text-destructive">
                          {row.issues.join(", ")}
                        </span>
                      ) : null}
                    </span>
                  </label>
                ))}
              </div>
              <Button
                disabled={pending || state.preview.globalIssues.length > 0}
                formNoValidate
                name="intent"
                type="submit"
                value="commit"
              >
                {t("confirm")}
              </Button>
            </div>
          ) : null}
          {state.status === "error" ? (
            <p className="text-sm text-destructive">{t("error")}</p>
          ) : null}
          {state.status === "queued" ? (
            <p className="text-sm text-success">{t("queued")}</p>
          ) : null}
          <Button
            disabled={pending}
            name="intent"
            type="submit"
            value="preview"
          >
            {t("preview")}
          </Button>
        </form>

        <div className="space-y-3">
          <h3 className="text-sm font-semibold">{t("recent")}</h3>
          {workspace.imports.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("empty")}</p>
          ) : (
            workspace.imports.map((item) => (
              <div className="space-y-2 rounded-md border p-3" key={item.id}>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm">
                    {t("sourceSummary", {
                      count: item.rowCount,
                      source:
                        item.source === "candidate_csv"
                          ? t("sourceCsv")
                          : t("sourceUrls"),
                    })}
                  </span>
                  <Badge variant="secondary">
                    {t(`statuses.${importStatusMessageKeys[item.status]}`)}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {t("counts", {
                    accepted: item.succeededRowCount,
                    failed: item.failedRowCount,
                  })}
                </p>
                {item.rows
                  .filter((row) =>
                    candidateImportRepairableRowResolutions.some(
                      (resolution) => resolution === row.resolution,
                    ),
                  )
                  .map((row) => (
                    <div className="space-y-2" key={row.id}>
                      {(row.selectionChoices?.length ?? 0) > 0 ? (
                        <form
                          action={repairCandidateImportRowAction}
                          className="space-y-2 rounded border p-3"
                        >
                          <p className="text-sm font-medium">
                            {t("chooseMatch")}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {t("chooseMatchDescription")}
                          </p>
                          <input type="hidden" name="roleId" value={roleId} />
                          <input
                            type="hidden"
                            name="importId"
                            value={item.id}
                          />
                          <input
                            type="hidden"
                            name="importRowId"
                            value={row.id}
                          />
                          <input
                            type="hidden"
                            name="expectedRevision"
                            value={row.revision}
                          />
                          <input
                            type="hidden"
                            name="idempotencyKey"
                            value={repairIdempotencyKeys[row.id]}
                          />
                          <input
                            type="hidden"
                            name="sourceReceiptId"
                            value={row.selectionChoices?.[0]?.receiptId}
                          />
                          <input
                            type="hidden"
                            name="reason"
                            value="Selected the intended candidate from stored matches."
                          />
                          {Object.entries(row.normalized).map(
                            ([name, value]) => (
                              <input
                                key={name}
                                type="hidden"
                                name={name}
                                value={value ?? ""}
                              />
                            ),
                          )}
                          {row.selectionChoices?.map((choice) => (
                            <label
                              className="flex items-start gap-2 text-sm"
                              key={choice.providerPersonId}
                            >
                              <input
                                type="radio"
                                name="providerPersonId"
                                value={choice.providerPersonId}
                                required
                              />
                              <span>
                                {t("matchLabel", {
                                  name: choice.fullName,
                                  title:
                                    choice.title ?? t("matchFieldUnavailable"),
                                  company:
                                    choice.company ??
                                    t("matchFieldUnavailable"),
                                })}
                              </span>
                            </label>
                          ))}
                          <Button type="submit" variant="outline">
                            {t("useMatch")}
                          </Button>
                        </form>
                      ) : null}
                      <form
                        action={repairCandidateImportRowAction}
                        className="grid gap-2 rounded bg-muted/40 p-2 md:grid-cols-2"
                        key={row.id}
                      >
                        <input
                          name="expectedRevision"
                          type="hidden"
                          value={row.revision}
                        />
                        <input
                          name="idempotencyKey"
                          type="hidden"
                          value={repairIdempotencyKeys[row.id]}
                        />
                        <input name="importId" type="hidden" value={item.id} />
                        <input
                          name="importRowId"
                          type="hidden"
                          value={row.id}
                        />
                        <label className="text-xs">
                          {t("linkedInUrl")}
                          <Input
                            name="linkedInUrl"
                            defaultValue={row.normalized.linkedInUrl ?? ""}
                          />
                        </label>
                        <input
                          name="location"
                          type="hidden"
                          value={row.normalized.location ?? ""}
                        />
                        <label className="text-xs">
                          {t("fullName")}
                          <Input
                            defaultValue={row.normalized.fullName ?? ""}
                            name="fullName"
                          />
                        </label>
                        <label className="text-xs">
                          {t("company")}
                          <Input
                            defaultValue={row.normalized.company ?? ""}
                            name="company"
                          />
                        </label>
                        <label className="text-xs">
                          {t("titleField")}
                          <Input
                            defaultValue={row.normalized.title ?? ""}
                            name="title"
                          />
                        </label>
                        <label className="text-xs">
                          {t("evidence")}
                          <Input
                            defaultValue={row.normalized.profileText ?? ""}
                            name="profileText"
                          />
                        </label>
                        <label className="text-xs md:col-span-2">
                          {t("reason")}
                          <Input maxLength={1000} name="reason" required />
                        </label>
                        <input name="roleId" type="hidden" value={roleId} />
                        <Button
                          className="md:col-span-2"
                          type="submit"
                          variant="outline"
                        >
                          {t("retry")}
                        </Button>
                      </form>
                    </div>
                  ))}
              </div>
            ))
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export function CandidateImportPanelSkeleton() {
  const t = useTranslations("Product.Role.sourcing.importsLive");
  return (
    <Card
      aria-busy="true"
      aria-labelledby="candidate-import-loading-title"
      className="h-56 animate-pulse"
    >
      <CardHeader>
        <CardTitle>
          <h2 id="candidate-import-loading-title">{t("loading")}</h2>
        </CardTitle>
      </CardHeader>
    </Card>
  );
}
