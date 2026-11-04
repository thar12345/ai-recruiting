"use client";

import type { CompanyBrainSectionSnapshot } from "@provena/application";
import {
  companyBrainLegacySections,
  type CompanyBrainEditSnapshot,
  type CompanyBrainSection,
} from "@provena/domain";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  idleCompanyBrainEditActionState,
  type CompanyBrainEditActionState,
} from "@/features/company-brain/company-brain-edit-action-state";
import { editCompanyBrainAction } from "@/features/company-brain/company-brain-actions";

const labels = Object.freeze({
  competitor: "competitors",
  customers_and_business_model: "customersBusinessModel",
  technology_and_engineering: "technologyEngineering",
  growth_and_momentum: "growthMomentum",
  founders_and_team: "foundersTeam",
  selling_point: "sellPoints",
  stage_and_funding: "stageFunding",
  talent_source: "talentPool",
  what_they_do: "whatTheyDo",
} as const satisfies Record<CompanyBrainSection, string>);

type DraftItem = { clientKey: string; itemId: string | null; text: string };
type DraftSection = {
  editReason: string;
  items: DraftItem[];
  section: CompanyBrainSection;
};

function initialDraft(
  sections: readonly CompanyBrainSectionSnapshot[],
): DraftSection[] {
  return sections.map((section) => ({
    editReason: "",
    items: section.items.map((item) => ({
      clientKey: item.itemId,
      itemId: item.itemId,
      text: item.text,
    })),
    section: section.section,
  }));
}

function sectionChanged(
  original: CompanyBrainSectionSnapshot,
  draft: DraftSection,
): boolean {
  return (
    original.items.length !== draft.items.length ||
    draft.items.some((item, index) => {
      const current = original.items[index];
      return (
        current === undefined ||
        current.itemId !== item.itemId ||
        current.text !== item.text
      );
    })
  );
}

function errorMessage(
  state: CompanyBrainEditActionState,
  t: ReturnType<typeof useTranslations<"Product.Company.brain.editor">>,
): string | null {
  if (state.status !== "error") return null;
  return t(`errors.${state.code}`);
}

export function CompanyBrainEditor({
  companyId,
  companySlug,
  expectedCurrentVersionId,
  expectedLockVersion,
  sections,
}: Readonly<{
  companyId: string;
  companySlug: string;
  expectedCurrentVersionId: string;
  expectedLockVersion: number;
  sections: readonly CompanyBrainSectionSnapshot[];
}>) {
  const t = useTranslations("Product.Company.brain.editor");
  const sectionT = useTranslations("Product.Company.brain.sections");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => initialDraft(sections));
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );
  const [state, action, pending] = useActionState(
    editCompanyBrainAction,
    idleCompanyBrainEditActionState,
  );
  const focusable = useRef(new Map<string, HTMLElement>());
  const pendingFocusKey = useRef<string | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const changed = useMemo(
    () =>
      draft.map((section, index) => sectionChanged(sections[index]!, section)),
    [draft, sections],
  );
  const validReasons = draft.every(
    (section, index) => !changed[index] || section.editReason.trim().length > 0,
  );
  const snapshot: CompanyBrainEditSnapshot = draft.map((section, index) => ({
    coverage: section.items.length > 0 ? "supported" : "unknown",
    editReason: changed[index] ? section.editReason : null,
    items: section.items.map(({ itemId, text }) => ({ itemId, text })),
    section: section.section,
  }));

  useEffect(() => {
    const key = pendingFocusKey.current;
    if (key === null) return;
    pendingFocusKey.current = null;
    focusable.current.get(key)?.focus();
  }, [draft]);

  useEffect(() => {
    if (state.status === "error") errorRef.current?.focus();
  }, [state]);

  function focusRef(key: string) {
    return (element: HTMLElement | null) => {
      if (element === null) focusable.current.delete(key);
      else focusable.current.set(key, element);
    };
  }

  function updateSection(index: number, next: DraftSection) {
    setDraft((current) =>
      current.map((section, sectionIndex) =>
        sectionIndex === index ? next : section,
      ),
    );
  }

  if (!editing) {
    return (
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          setDraft(initialDraft(sections));
          setIdempotencyKey(crypto.randomUUID());
          setEditing(true);
        }}
      >
        {t("edit")}
      </Button>
    );
  }

  const error = errorMessage(state, t);
  return (
    <form action={action} className="flex flex-col gap-5">
      <input name="companyId" type="hidden" value={companyId} />
      <input name="companySlug" type="hidden" value={companySlug} />
      <input
        name="expectedCurrentVersionId"
        type="hidden"
        value={expectedCurrentVersionId}
      />
      <input
        name="expectedLockVersion"
        type="hidden"
        value={expectedLockVersion}
      />
      <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
      <input name="snapshot" type="hidden" value={JSON.stringify(snapshot)} />
      {draft.map((section, sectionIndex) => {
        if (section.section === "talent_source") return null;
        const label = sectionT(labels[section.section]);
        return (
          <fieldset
            className="flex flex-col gap-3"
            disabled={pending}
            key={section.section}
          >
            <legend className="type-table-heading font-semibold tracking-table-heading text-muted-foreground uppercase">
              {label}
            </legend>
            {section.items.length === 0 ? (
              <p className="text-muted-foreground">{t("empty")}</p>
            ) : null}
            {section.items.map((item, itemIndex) => (
              <div className="flex items-start gap-2" key={item.clientKey}>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <Label htmlFor={`brain-${section.section}-${itemIndex}`}>
                    {t("itemLabel", {
                      index: String(itemIndex + 1),
                      section: label,
                    })}
                  </Label>
                  <Textarea
                    id={`brain-${section.section}-${itemIndex}`}
                    maxLength={1_500}
                    ref={focusRef(item.clientKey)}
                    value={item.text}
                    onChange={(event) =>
                      updateSection(sectionIndex, {
                        ...section,
                        items: section.items.map((entry, index) =>
                          index === itemIndex
                            ? { ...entry, text: event.target.value }
                            : entry,
                        ),
                      })
                    }
                  />
                  <span className="type-caption text-muted-foreground">
                    {t("counter", { count: item.text.length, max: 1_500 })}
                  </span>
                </div>
                <div className="flex gap-1 pt-6">
                  <Button
                    aria-label={t("moveUp", {
                      item: String(itemIndex + 1),
                      section: label,
                    })}
                    disabled={itemIndex === 0}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      const items = [...section.items];
                      [items[itemIndex - 1], items[itemIndex]] = [
                        items[itemIndex]!,
                        items[itemIndex - 1]!,
                      ];
                      updateSection(sectionIndex, { ...section, items });
                    }}
                  >
                    <ArrowUpIcon />
                  </Button>
                  <Button
                    aria-label={t("moveDown", {
                      item: String(itemIndex + 1),
                      section: label,
                    })}
                    disabled={itemIndex === section.items.length - 1}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      const items = [...section.items];
                      [items[itemIndex], items[itemIndex + 1]] = [
                        items[itemIndex + 1]!,
                        items[itemIndex]!,
                      ];
                      updateSection(sectionIndex, { ...section, items });
                    }}
                  >
                    <ArrowDownIcon />
                  </Button>
                  <Button
                    aria-label={t("remove", {
                      item: String(itemIndex + 1),
                      section: label,
                    })}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      pendingFocusKey.current =
                        section.items[itemIndex + 1]?.clientKey ??
                        section.items[itemIndex - 1]?.clientKey ??
                        section.section;
                      updateSection(sectionIndex, {
                        ...section,
                        items: section.items.filter(
                          (_, index) => index !== itemIndex,
                        ),
                      });
                    }}
                  >
                    <XIcon />
                  </Button>
                </div>
              </div>
            ))}
            {section.items.length <
            (sections.length === companyBrainLegacySections.length &&
            (section.section === "what_they_do" ||
              section.section === "stage_and_funding")
              ? 1
              : 10) ? (
              <Button
                className="self-start"
                ref={focusRef(section.section)}
                type="button"
                variant="outline"
                onClick={() => {
                  const clientKey = crypto.randomUUID();
                  pendingFocusKey.current = clientKey;
                  updateSection(sectionIndex, {
                    ...section,
                    items: [
                      ...section.items,
                      {
                        clientKey,
                        itemId: null,
                        text: "",
                      },
                    ],
                  });
                }}
              >
                <PlusIcon />
                {t("add", { section: label })}
              </Button>
            ) : null}
            {changed[sectionIndex] ? (
              <div className="flex flex-col gap-1">
                <Label htmlFor={`brain-reason-${section.section}`}>
                  {t("reasonLabel", { section: label })}
                </Label>
                <Textarea
                  id={`brain-reason-${section.section}`}
                  maxLength={500}
                  required
                  value={section.editReason}
                  onChange={(event) =>
                    updateSection(sectionIndex, {
                      ...section,
                      editReason: event.target.value,
                    })
                  }
                />
                <p className="type-caption text-muted-foreground">
                  {t("reasonHint")}
                </p>
              </div>
            ) : null}
          </fieldset>
        );
      })}
      <div aria-live="polite">
        {error === null ? null : (
          <p className="text-destructive" ref={errorRef} tabIndex={-1}>
            {error}
          </p>
        )}
        {state.status === "success" ? (
          <p>{t("success", { version: state.versionNumber })}</p>
        ) : null}
      </div>
      <div className="flex gap-2">
        <Button
          disabled={pending || !changed.some(Boolean) || !validReasons}
          type="submit"
        >
          {pending ? t("saving") : t("save")}
        </Button>
        <Button
          disabled={pending}
          type="button"
          variant="outline"
          onClick={() => {
            setDraft(initialDraft(sections));
            setEditing(false);
          }}
        >
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
