"use client";

import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { V2EmptyState } from "@/features/v2/kit/v2-empty-state";
import { V2PageHeader } from "@/features/v2/kit/v2-page-header";
import { V2PillButton } from "@/features/v2/kit/v2-pill-button";
import { V2SearchField } from "@/features/v2/kit/v2-search-field";
import { useV2Shell } from "@/features/v2/shell/v2-shell-provider";

import {
  sampleCompanyCards,
  type SampleCompanyCard,
} from "../../sample-data/companies";
import type { CompaniesState } from "../companies-state";
import { matchesCompanySearch } from "../new-company-form";
import { CompanyCard } from "./company-card";
import { NewCompanyModal } from "./new-company-modal";

function visibleCards(
  state: CompaniesState,
  created: readonly SampleCompanyCard[],
): readonly SampleCompanyCard[] {
  if (state === "unavailable") return [];
  if (state === "empty") return created;
  return [...created, ...sampleCompanyCards];
}

/** The client companies as cards, with search and the New company form. */
export function CompaniesScreen({
  state,
}: Readonly<{ state: CompaniesState }>) {
  const t = useTranslations("V2.Companies");
  const create = useTranslations("Product.Companies.create");
  const empty = useTranslations("Product.Companies.empty");
  const unavailable = useTranslations("Product.Companies.unavailable");
  const { showToast } = useV2Shell();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const [created, setCreated] = useState<readonly SampleCompanyCard[]>([]);
  const [modalOpen, setModalOpen] = useState(false);

  const cards = visibleCards(state, created);
  const matching = cards.filter((card) => matchesCompanySearch(card, query));

  function renderBody() {
    if (state === "unavailable") {
      return (
        <V2EmptyState
          title={unavailable("title")}
          description={unavailable("description")}
        />
      );
    }
    if (cards.length === 0) {
      return (
        <V2EmptyState
          title={empty("title")}
          description={empty("description")}
        />
      );
    }
    if (matching.length === 0) {
      return (
        <V2EmptyState
          title={t("search.noResults.title")}
          description={t("search.noResults.description")}
        />
      );
    }
    return (
      <ul
        aria-label={t("grid.label")}
        className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 xl:grid-cols-3"
      >
        {matching.map((card) => (
          <CompanyCard key={card.key} card={card} />
        ))}
      </ul>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <V2PageHeader
        title={t("title")}
        actions={
          <V2PillButton
            ref={triggerRef}
            type="button"
            aria-haspopup="dialog"
            onClick={() => setModalOpen(true)}
          >
            <PlusIcon aria-hidden="true" />
            {create("trigger")}
          </V2PillButton>
        }
      />
      {cards.length === 0 ? null : (
        <V2SearchField
          label={t("search.label")}
          placeholder={t("search.placeholder")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="w-full max-w-80"
        />
      )}
      {renderBody()}
      <NewCompanyModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        existingCards={cards}
        onCreated={(card) => {
          setCreated((current) => [card, ...current]);
          showToast(t("create.toast", { name: card.name }));
        }}
      />
    </div>
  );
}
