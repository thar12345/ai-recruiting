"use client";

import { useId, useState, useTransition, type RefObject } from "react";

import { triageEdgeTags, type TriageEdgeTag } from "@provena/domain";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";

import type {
  TagTriageThreadActionState,
  TagTriageThreadInput,
} from "../triage-action-state";
import {
  triageDirtyAttribute,
  triageMutationAttribute,
} from "./triage-page-props";

const detailMaxLength = 500;
const addressMaxLength = 320;
const addressPattern = /^[^\s@]+@[^\s@]+$/u;

export type TriageTagDraft = Readonly<{
  alternateAddress: string | null;
  detail: string | null;
  type: TriageEdgeTag | null;
}>;

export type TriageTagSubmission = Pick<
  TagTriageThreadInput,
  "alternateAddress" | "detail" | "type"
>;

type Translate = ReturnType<typeof useTranslations<"Product.Triage">>;

type FieldErrors = Readonly<{
  address: string | null;
  detail: string | null;
  form: string | null;
}>;

const noErrors: FieldErrors = { address: null, detail: null, form: null };

function refusalErrors(
  state: TagTriageThreadActionState,
  t: Translate,
): FieldErrors {
  if (state.status !== "error") return noErrors;
  switch (state.code) {
    case "invalid_tag":
      return { ...noErrors, address: t("thread.tag.addressInvalid") };
    case "invalid":
      return { ...noErrors, form: t("errors.invalid") };
    case "not_enabled":
      return { ...noErrors, form: t("errors.notEnabled") };
    case "not_found":
      return { ...noErrors, form: t("errors.notFound") };
    default:
      return { ...noErrors, form: t("errors.unavailable") };
  }
}

function TagForm({
  draft,
  onCancel,
  onSubmit,
}: {
  draft: TriageTagDraft;
  onCancel: () => void;
  onSubmit: (
    submission: TriageTagSubmission,
  ) => Promise<TagTriageThreadActionState>;
}) {
  const t = useTranslations("Product.Triage");
  const name = useId();
  const detailId = useId();
  const detailErrorId = useId();
  const addressId = useId();
  const addressErrorId = useId();
  const [type, setType] = useState<TriageEdgeTag | null>(draft.type);
  const [detail, setDetail] = useState(draft.detail ?? "");
  const [address, setAddress] = useState(draft.alternateAddress ?? "");
  const [errors, setErrors] = useState<FieldErrors>(noErrors);
  const [pending, startSaving] = useTransition();
  const changed =
    type !== draft.type ||
    detail !== (draft.detail ?? "") ||
    address !== (draft.alternateAddress ?? "");

  function submit() {
    if (type === null || pending) return;
    const trimmedDetail = detail.trim();
    const trimmedAddress = address.trim();
    const next: FieldErrors = {
      address:
        type === "alternate_email" &&
        (trimmedAddress.length > addressMaxLength ||
          !addressPattern.test(trimmedAddress))
          ? t("thread.tag.addressInvalid")
          : null,
      detail:
        trimmedDetail.length > detailMaxLength
          ? t("thread.tag.detailTooLong", { max: detailMaxLength })
          : null,
      form: null,
    };
    setErrors(next);
    if (next.address !== null || next.detail !== null) return;
    startSaving(async () => {
      const state = await onSubmit({
        alternateAddress: type === "alternate_email" ? trimmedAddress : null,
        detail: trimmedDetail.length === 0 ? null : trimmedDetail,
        type,
      });
      setErrors(refusalErrors(state, t));
    });
  }

  return (
    <form
      className="flex flex-col gap-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      {...{ [triageDirtyAttribute]: changed ? "true" : undefined }}
    >
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 type-label">{t("thread.tag.typeLabel")}</legend>
        {triageEdgeTags.map((tag) => (
          <label className="flex items-center gap-2 type-control" key={tag}>
            <input
              checked={type === tag}
              className="size-4 accent-primary"
              name={name}
              onChange={() => setType(tag)}
              type="radio"
              value={tag}
            />
            {t(`tagNames.option.${tag}`)}
          </label>
        ))}
      </fieldset>
      {type === "alternate_email" ? (
        <div className="flex flex-col gap-1">
          <Label className="type-label" htmlFor={addressId}>
            {t("thread.tag.address")}
          </Label>
          <Input
            aria-describedby={
              errors.address === null ? undefined : addressErrorId
            }
            aria-invalid={errors.address === null ? undefined : true}
            autoComplete="off"
            id={addressId}
            inputMode="email"
            onChange={(event) => setAddress(event.target.value)}
            type="email"
            value={address}
          />
          {errors.address === null ? null : (
            <p className="type-caption text-destructive" id={addressErrorId}>
              {errors.address}
            </p>
          )}
        </div>
      ) : null}
      <div className="flex flex-col gap-1">
        <Label className="type-label" htmlFor={detailId}>
          {t("thread.tag.detail")}
        </Label>
        <Input
          aria-describedby={errors.detail === null ? undefined : detailErrorId}
          aria-invalid={errors.detail === null ? undefined : true}
          id={detailId}
          onChange={(event) => setDetail(event.target.value)}
          value={detail}
        />
        {errors.detail === null ? null : (
          <p className="type-caption text-destructive" id={detailErrorId}>
            {errors.detail}
          </p>
        )}
      </div>
      {errors.form === null ? null : (
        <p className="type-caption text-destructive" role="alert">
          {errors.form}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          disabled={pending}
          onClick={onCancel}
          size="sm"
          type="button"
          variant="outline"
        >
          {t("thread.tag.cancel")}
        </Button>
        <Button
          aria-busy={pending ? true : undefined}
          disabled={type === null || pending}
          size="sm"
          type="submit"
          {...{ [triageMutationAttribute]: "" }}
        >
          {pending ? t("thread.tag.saving") : t("thread.tag.save")}
        </Button>
      </div>
    </form>
  );
}

/**
 * §L's popover. It opens from the overflow menu or TS30's Change tag, which
 * the menu closing would unmount, so it anchors to an inert point beside the
 * overflow and hands focus back to whichever control opened it.
 */
export function TagPopover({
  draft,
  onOpenChange,
  onSubmit,
  open,
  returnFocusRef,
}: {
  draft: TriageTagDraft;
  onOpenChange: (open: boolean) => void;
  onSubmit: (
    submission: TriageTagSubmission,
  ) => Promise<TagTriageThreadActionState>;
  open: boolean;
  returnFocusRef: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations("Product.Triage");
  return (
    <Popover onOpenChange={onOpenChange} open={open}>
      <PopoverTrigger
        aria-hidden="true"
        className="pointer-events-none block size-0"
        nativeButton={false}
        render={<span />}
        tabIndex={-1}
      />
      <PopoverContent align="end" finalFocus={returnFocusRef}>
        <PopoverHeader>
          <PopoverTitle className="type-overlay-title">
            {t("thread.tag.title")}
          </PopoverTitle>
        </PopoverHeader>
        {open ? (
          <TagForm
            draft={draft}
            onCancel={() => onOpenChange(false)}
            onSubmit={onSubmit}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
