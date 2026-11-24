"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { CalendarCheckIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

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
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

import {
  idleMarketCompanyListingActionState,
  type MarketCompanyListingActionState,
  type MarketCompanyListingErrorCode,
} from "../market-signals-action-state";
import { setMarketCompanyListedOnAction } from "../market-signals-actions";
import type { MarketListingView } from "../market-signals-state";
import { MarketSignalSourceLink } from "./market-signal-source-link";
import { useMarketDay, useMarketMoment } from "./use-market-day";

const earliestListingDay = "1900-01-01";

/**
 * What the form works from: the page's listing, or what the company held at the last answer, which
 * names the lock version the next request must. `basedOn` is the page's lock version when the
 * answer came, so a page that refreshed since holds fresher news than the answer.
 */
type Held = Readonly<{
  listedOn: string | null;
  lockVersion: string;
}>;
type Known = Held & Readonly<{ basedOn: string }>;

type Intent = "set" | "clear";

/**
 * The company's listing day and the one write of these screens. The text says who decided the day:
 * a news source (with its page), a Member (and when), or nobody. A button opens a dialog with one
 * date field, bounded to the first day of 1900 and today (UTC), which saves the day, or says the
 * company is not listed. A stale page gets the company's current day back with a message and saves
 * on a second confirmation, and a save keeps the lock version it was answered with, so a second
 * save before the page has refreshed is not taken for a conflict. A request keeps one idempotency key for as long as its answer is
 * unknown, so pressing Save again after a failure repeats it instead of making a second one. The
 * score and the signals follow at the next daily refresh, and the page says so.
 */
export function MarketCompanyListing({
  listing,
  marketCompanyId,
  todayUtc,
}: Readonly<{
  listing: MarketListingView;
  marketCompanyId: string;
  todayUtc: string;
}>) {
  const t = useTranslations("Product.MarketSignals.listing");
  const common = useTranslations("Product.Common");
  const shell = useTranslations("Product.Shell");
  const day = useMarketDay();
  const moment = useMarketMoment();
  const router = useRouter();
  const fieldId = useId();
  const messageId = useId();
  const hintId = `${fieldId}-hint`;
  const heading = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const message = useRef<HTMLParagraphElement>(null);
  const keys = useRef(new Map<string, string>());
  const saved = useRef(false);
  const lastIntent = useRef<Intent>("set");

  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [known, setKnown] = useState<Known | null>(null);
  const [value, setValue] = useState(listing.listedOn ?? "");
  const [error, setError] = useState<MarketCompanyListingErrorCode | null>(
    null,
  );
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const [focus, setFocus] = useState<{
    nonce: number;
    target: "input" | "message";
  } | null>(null);
  const focusNonce = useRef(0);

  // Focus moves after the message or the field has rendered, not before.
  useEffect(() => {
    if (focus === null) return;
    (focus.target === "message" ? message : input).current?.focus();
  }, [focus]);

  function moveFocus(target: "input" | "message") {
    focusNonce.current += 1;
    setFocus({ nonce: focusNonce.current, target });
  }

  const held: Held =
    known !== null && known.basedOn === listing.lockVersion ? known : listing;
  const hasDay = held.listedOn !== null;
  const fieldInvalid = error === "invalid" || error === "date_out_of_range";

  function reset() {
    setKnown(null);
    setError(null);
    setValue(listing.listedOn ?? "");
  }

  async function submit(intent: Intent) {
    if (pending) return;
    lastIntent.current = intent;
    if (intent === "set" && value === "") {
      setError("invalid");
      moveFocus("input");
      return;
    }
    const requestId = `${intent}|${intent === "set" ? value : ""}|${held.lockVersion}`;
    const key = keys.current.get(requestId) ?? crypto.randomUUID();
    keys.current.set(requestId, key);
    const formData = new FormData();
    formData.set("marketCompanyId", marketCompanyId);
    formData.set("intent", intent);
    if (intent === "set") formData.set("listedOn", value);
    formData.set("expectedLockVersion", held.lockVersion);
    formData.set("idempotencyKey", key);
    setPending(true);
    setError(null);
    let state: MarketCompanyListingActionState;
    try {
      state = await setMarketCompanyListedOnAction(
        idleMarketCompanyListingActionState,
        formData,
      );
    } catch {
      state = { code: "unavailable", current: null, status: "error" };
    }
    setPending(false);
    if (state.status === "idle") return;
    if (state.status === "success" || state.code !== "unavailable") {
      keys.current.delete(requestId);
    }
    if (state.status === "success") {
      saved.current = true;
      setKnown({
        basedOn: listing.lockVersion,
        listedOn: state.listedOn,
        lockVersion: state.lockVersion,
      });
      setValue(state.listedOn ?? "");
      setAnnouncement(state.listedOn === null ? t("savedCleared") : t("saved"));
      setOpen(false);
      router.refresh();
      return;
    }
    setError(state.code);
    if (state.code === "conflict" && state.current !== null) {
      setKnown({
        basedOn: listing.lockVersion,
        listedOn: state.current.listedOn,
        lockVersion: state.current.lockVersion,
      });
      setValue(state.current.listedOn ?? "");
      moveFocus("message");
    } else if (state.code === "invalid" || state.code === "date_out_of_range") {
      moveFocus("input");
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit("set");
  }

  const origin = listing.origin;
  const setByName = listing.setByName ?? shell("memberFallback");
  const status =
    origin === "news" && listing.listedOn !== null
      ? t("newsSource", { date: day(listing.listedOn) })
      : origin === "member" && listing.setAt !== null
        ? listing.listedOn === null
          ? t("memberCleared", {
              name: setByName,
              when: moment(listing.setAt),
            })
          : t("memberSet", {
              date: day(listing.listedOn),
              name: setByName,
              when: moment(listing.setAt),
            })
        : t("none");

  return (
    <section
      aria-labelledby={`${fieldId}-title`}
      className="flex min-w-0 flex-col gap-3"
    >
      <h2
        className="type-section-title outline-none"
        id={`${fieldId}-title`}
        ref={heading}
        tabIndex={-1}
      >
        {t("title")}
      </h2>
      <p className="type-body break-words">
        {status}{" "}
        {origin === "news" &&
        listing.sourceUrl !== null &&
        listing.publisher !== null ? (
          <MarketSignalSourceLink
            publisher={listing.publisher}
            url={listing.sourceUrl}
          />
        ) : null}
      </p>
      {listing.refreshPending ? (
        <p className="type-caption text-muted-foreground">
          {t("pendingRefresh")}
        </p>
      ) : null}
      <p className="type-body text-muted-foreground" role="status">
        {announcement}
      </p>
      <div>
        <Dialog
          onOpenChange={(next) => {
            if (pending) return;
            setOpen(next);
            if (next) {
              saved.current = false;
              setAnnouncement(null);
            }
            if (!next) reset();
          }}
          open={open}
        >
          <DialogTrigger render={<Button type="button" variant="outline" />}>
            <CalendarCheckIcon data-icon="inline-start" aria-hidden="true" />
            {listing.listedOn === null ? t("markListed") : t("changeDate")}
          </DialogTrigger>
          <DialogContent
            aria-busy={pending}
            className="sm:max-w-md"
            closeLabel={common("close")}
            finalFocus={() => (saved.current ? heading.current : true)}
          >
            <DialogHeader>
              <DialogTitle>{t("dialogTitle")}</DialogTitle>
              <DialogDescription>{t("dialogDescription")}</DialogDescription>
            </DialogHeader>
            <form
              className="flex flex-col gap-4"
              noValidate
              onSubmit={handleSubmit}
            >
              <Field data-invalid={fieldInvalid}>
                <FieldLabel htmlFor={`${fieldId}-day`}>
                  {t("dateLabel")}
                </FieldLabel>
                <Input
                  aria-describedby={[hintId, fieldInvalid ? messageId : ""]
                    .join(" ")
                    .trim()}
                  aria-invalid={fieldInvalid}
                  id={`${fieldId}-day`}
                  max={todayUtc}
                  min={earliestListingDay}
                  name="listedOn"
                  onChange={(event) => setValue(event.target.value)}
                  ref={input}
                  required
                  type="date"
                  value={value}
                />
                <FieldDescription id={hintId}>{t("dateHint")}</FieldDescription>
              </Field>
              {error === null ? null : (
                <p
                  className="type-body text-destructive outline-none"
                  id={messageId}
                  ref={message}
                  role="alert"
                  tabIndex={-1}
                >
                  {t(`errors.${error}`)}
                </p>
              )}
              {error === "unavailable" || error === "not_found" ? (
                <div>
                  <Button
                    disabled={pending}
                    onClick={() =>
                      error === "not_found"
                        ? router.refresh()
                        : void submit(lastIntent.current)
                    }
                    type="button"
                    variant="outline"
                  >
                    {t("tryAgain")}
                  </Button>
                </div>
              ) : null}
              <DialogFooter>
                <DialogClose
                  render={<Button type="button" variant="outline" />}
                >
                  {t("cancel")}
                </DialogClose>
                {hasDay ? (
                  <Button
                    disabled={pending}
                    onClick={() => void submit("clear")}
                    type="button"
                    variant="outline"
                  >
                    {t("markNotListed")}
                  </Button>
                ) : null}
                <Button disabled={pending} type="submit">
                  {t("save")}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </section>
  );
}
