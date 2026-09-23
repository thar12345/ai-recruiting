"use client";

import {
  useActionState,
  useId,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import { useTranslations } from "next-intl";
import { CircleAlertIcon, SearchIcon, UserPlusIcon } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  idleSlackChannelActionState,
  type SlackChannelActionState,
  type SlackDirectoryPerson,
  type SlackDirectorySearchResult,
} from "@/features/companies/slack-channel-action-state";
import {
  requestSlackChannelMemberAction,
  searchSlackDirectoryAction,
} from "@/features/companies/slack-channel-actions";
import { slackDirectoryMaximumQueryLength } from "@/features/companies/slack-directory";

export type SlackAddPersonDialogProps = Readonly<{
  channelId: string;
  companyId: string;
  companyName: string;
  companySlug: string;
  defaultOpen?: boolean;
  /**
   * False until a client-side team is on the channel: there is no directory
   * to search, so the control is offered disabled with that reason.
   */
  directorySearchable: boolean;
  /** Called once the invitation is recorded; a refusal stays in the dialog. */
  onRequested?: (state: SlackChannelActionState) => void;
  /** Injected in tests; production searches through the Server Action. */
  search?: (
    input: Readonly<{ companyId: string; query: string }>,
  ) => Promise<SlackDirectorySearchResult>;
}>;

type SearchState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "searching" }>
  | SlackDirectorySearchResult;

/**
 * OS6. The search is submitted, never typed through to Slack: each submit
 * asks the server, which filters a listing it holds for a minute. Results
 * are radio inputs so the choice is one labelled, keyboard-operable control.
 */
export function SlackAddPersonDialog({
  channelId,
  companyId,
  companyName,
  companySlug,
  defaultOpen = false,
  directorySearchable,
  onRequested,
  search = searchSlackDirectoryAction,
}: SlackAddPersonDialogProps) {
  const common = useTranslations("Product.Common");
  const t = useTranslations("Product.Company.slack.addPerson");
  const errors = useTranslations("Product.Company.slack.errors");
  const fieldId = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchState>({ status: "idle" });
  const [selected, setSelected] = useState<string | null>(null);
  const [chooseFirst, setChooseFirst] = useState(false);
  const [, startSearch] = useTransition();
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );

  const [state, submit, pending] = useActionState(
    async (previous: SlackChannelActionState, formData: FormData) => {
      const result = await requestSlackChannelMemberAction(previous, formData);
      if (result.status === "success") {
        setIdempotencyKey(crypto.randomUUID());
        setOpen(false);
        onRequested?.(result);
      }
      return result;
    },
    idleSlackChannelActionState,
  );

  function changeOpen(nextOpen: boolean) {
    setOpen(nextOpen);
    if (nextOpen) {
      setQuery("");
      setResults({ status: "idle" });
      setSelected(null);
      setChooseFirst(false);
    }
  }

  function runSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setResults({ status: "searching" });
    setSelected(null);
    startSearch(async () => {
      let result: SlackDirectorySearchResult;
      try {
        result = await search({ companyId, query });
      } catch {
        result = { status: "unavailable" };
      }
      setResults(result);
    });
  }

  function guardSubmit(event: FormEvent<HTMLFormElement>) {
    if (selected !== null) return;
    event.preventDefault();
    setChooseFirst(true);
  }

  const people: readonly SlackDirectoryPerson[] =
    results.status === "ok" ? results.people : [];

  if (!directorySearchable) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          type="button"
          disabled
          aria-describedby={`${fieldId}-nobody`}
        >
          <UserPlusIcon data-icon="inline-start" aria-hidden="true" />
          {t("title", { company: companyName })}
        </Button>
        <span
          id={`${fieldId}-nobody`}
          className="text-sm text-muted-foreground"
        >
          {t("nobodyJoined", { company: companyName })}
        </span>
      </div>
    );
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger render={<Button size="sm" variant="outline" />}>
        <UserPlusIcon data-icon="inline-start" aria-hidden="true" />
        {t("title", { company: companyName })}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg" closeLabel={common("close")}>
        <DialogHeader>
          <DialogTitle>{t("title", { company: companyName })}</DialogTitle>
          <DialogDescription>
            {t("description", { company: companyName })}
          </DialogDescription>
        </DialogHeader>

        <form
          role="search"
          className="flex flex-col gap-2"
          onSubmit={runSearch}
        >
          <Field>
            <FieldLabel htmlFor={`${fieldId}-query`}>
              {t("search", { company: companyName })}
            </FieldLabel>
            <div className="flex gap-2">
              <Input
                id={`${fieldId}-query`}
                autoComplete="off"
                maxLength={slackDirectoryMaximumQueryLength}
                onChange={(event) => setQuery(event.target.value)}
                type="search"
                value={query}
              />
              <Button
                type="submit"
                variant="outline"
                disabled={results.status === "searching"}
              >
                <SearchIcon data-icon="inline-start" aria-hidden="true" />
                {t("searchAction")}
              </Button>
            </div>
          </Field>
        </form>

        <form
          action={submit}
          className="flex flex-col gap-4"
          onSubmit={guardSubmit}
        >
          <input type="hidden" name="channelId" value={channelId} />
          <input type="hidden" name="companySlug" value={companySlug} />
          <input
            type="hidden"
            name="idempotencyKey"
            value={idempotencyKey}
            readOnly
          />
          <fieldset
            className="flex min-w-0 flex-col gap-1"
            aria-describedby={`${fieldId}-status`}
          >
            <legend className="type-caption font-semibold text-muted-foreground">
              {t("results")}
            </legend>
            <p
              id={`${fieldId}-status`}
              className="text-sm text-muted-foreground"
              aria-live="polite"
            >
              {results.status === "idle"
                ? t("prompt")
                : results.status === "searching"
                  ? t("searching")
                  : results.status === "ok"
                    ? people.length === 0
                      ? t("empty")
                      : null
                    : results.status === "not_connected"
                      ? t("notConnected")
                      : results.status === "not_configured"
                        ? errors("not-configured")
                        : t("unavailable", { company: companyName })}
            </p>
            {people.length === 0 ? null : (
              <ul className="flex max-h-64 min-w-0 flex-col divide-y divide-border overflow-y-auto rounded-lg border">
                {people.map((person) => {
                  const inputId = `${fieldId}-person-${person.userId}`;
                  return (
                    <li key={person.userId} className="min-w-0">
                      <label
                        htmlFor={inputId}
                        className="flex min-w-0 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted has-focus-visible:bg-muted"
                      >
                        <input
                          type="radio"
                          id={inputId}
                          name="externalUserId"
                          value={person.userId}
                          checked={selected === person.userId}
                          onChange={() => {
                            setSelected(person.userId);
                            setChooseFirst(false);
                          }}
                          disabled={pending}
                        />
                        <span className="flex min-w-0 flex-col">
                          <span className="text-sm font-medium wrap-anywhere">
                            {person.name}
                          </span>
                          <span className="text-sm wrap-anywhere text-muted-foreground">
                            {person.title ?? t("noTitle")}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            {chooseFirst ? (
              <FieldError role="alert">{t("choose")}</FieldError>
            ) : null}
          </fieldset>

          {state.status === "error" ? (
            <Alert variant="destructive" role="alert">
              <CircleAlertIcon aria-hidden="true" />
              <AlertDescription>{errors(state.code)}</AlertDescription>
            </Alert>
          ) : null}

          <DialogFooter>
            <DialogClose render={<Button variant="outline" type="button" />}>
              {common("cancel")}
            </DialogClose>
            <Button type="submit" disabled={pending || people.length === 0}>
              {t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
