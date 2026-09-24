"use client";

import type { TriageInboxScope } from "@provena/application";
import { FilterIcon, RefreshCwIcon, SearchIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  startTransition,
  useEffect,
  useId,
  useOptimistic,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Combobox,
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
} from "@/components/ui/combobox";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

import {
  triageHref,
  triageSearchMaxLength,
  type TriageSearchQuery,
} from "../triage-search-params";
import {
  triageDirtyAttribute,
  type TriageFilterOptionsData,
} from "./triage-page-props";
import { useTriageRefresher } from "./triage-refresher";

const scopes: readonly TriageInboxScope[] = ["my_roles", "all_roles"];

/** Typing settles for this long before the list follows the search. */
export const triageSearchDebounceMs = 400;

export type ListControlsProps = Readonly<{
  filterOptions: TriageFilterOptionsData;
  query: TriageSearchQuery;
  /** The scope the reads resolved to, so T18's fallback shows as chosen. */
  scope: TriageInboxScope;
}>;

type FilterItem =
  | Readonly<{
      companyId: string;
      companyName: string;
      kind: "company";
    }>
  | Readonly<{
      companyId: string;
      companyName: string;
      kind: "role";
      roleId: string;
      roleTitle: string;
    }>;

const filterItemClass = {
  company: "font-semibold",
  role: "pl-5",
} as const satisfies Record<FilterItem["kind"], string>;

type FilterGroup = Readonly<{ items: readonly FilterItem[]; value: string }>;

function filterGroups(
  options: TriageFilterOptionsData,
  scope: TriageInboxScope,
): readonly FilterGroup[] {
  if (options.status !== "ready") return [];
  return options.companies.flatMap((company) => {
    const roles = company.roles.filter(
      (role) => scope === "all_roles" || role.assignedToActor,
    );
    if (roles.length === 0) return [];
    const base = {
      companyId: company.companyId,
      companyName: company.companyName,
    };
    return [
      {
        items: [
          { ...base, kind: "company" as const },
          ...roles.map((role) => ({
            ...base,
            kind: "role" as const,
            roleId: role.roleId,
            roleTitle: role.roleTitle,
          })),
        ],
        value: company.companyId,
      },
    ];
  });
}

type Navigate = (query: Partial<TriageSearchQuery>) => void;

function useNavigate(query: TriageSearchQuery) {
  const { listPending, navigateList } = useTriageRefresher();
  const navigate: Navigate = (change) => {
    navigateList(triageHref({ ...query, ...change }));
  };
  return { navigate, pending: listPending };
}

function ScopeSelect({
  navigate,
  scope,
}: Readonly<{ navigate: Navigate; scope: TriageInboxScope }>) {
  const t = useTranslations("Product.Triage.controls.scope");
  const items = scopes.map((value) => ({ label: t(value), value }));
  return (
    <Select
      items={items}
      value={scope}
      onValueChange={(value) => {
        const next = scopes.find((candidate) => candidate === value);
        if (next !== undefined && next !== scope) {
          // A narrower scope can hide the chosen Company or Role, so the filter
          // goes with the change rather than naming nothing.
          navigate({ companyId: null, roleId: null, scope: next });
        }
      }}
    >
      <SelectTrigger aria-label={t("label")}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        <SelectGroup>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

function CompanyRoleFilter({
  filterOptions,
  navigate,
  query,
  scope,
}: Readonly<{
  filterOptions: TriageFilterOptionsData;
  navigate: Navigate;
  query: TriageSearchQuery;
  scope: TriageInboxScope;
}>) {
  const t = useTranslations("Product.Triage.controls.filter");
  const inputRef = useRef<HTMLInputElement>(null);
  const focusInputOnMount = useRef(false);
  const selected = query.companyId !== null || query.roleId !== null;

  useEffect(() => {
    if (!selected && focusInputOnMount.current) {
      focusInputOnMount.current = false;
      inputRef.current?.focus();
    }
  }, [selected]);

  if (selected) {
    const company =
      filterOptions.status === "ready"
        ? filterOptions.companies.find(
            (candidate) =>
              candidate.companyId === query.companyId ||
              candidate.roles.some((role) => role.roleId === query.roleId),
          )
        : undefined;
    const role = company?.roles.find(
      (candidate) => candidate.roleId === query.roleId,
    );
    // The options read can fail, or land without the filtered Company: the
    // filter is still active, so the chip says that rather than falling back
    // to the field's own label, which reads as an unfilled placeholder.
    const name =
      company === undefined
        ? null
        : role === undefined
          ? company.companyName
          : t("chipRole", {
              company: company.companyName,
              role: role.roleTitle,
            });
    return (
      <span
        data-slot="triage-filter-chip"
        className="inline-flex h-8 max-w-full min-w-0 items-center gap-1 rounded-lg bg-secondary pr-1 pl-2.5 type-control font-semibold text-secondary-foreground"
      >
        <span className="min-w-0 truncate">{name ?? t("chipUnnamed")}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={
            name === null ? t("chipClearUnnamed") : t("chipClear", { name })
          }
          onClick={() => {
            focusInputOnMount.current = true;
            navigate({ companyId: null, roleId: null });
          }}
        >
          <XIcon aria-hidden="true" />
        </Button>
      </span>
    );
  }

  const groups = filterGroups(filterOptions, scope);
  const itemLabel = (item: FilterItem) =>
    item.kind === "company"
      ? item.companyName
      : t("chipRole", { company: item.companyName, role: item.roleTitle });
  return (
    <Combobox
      items={groups}
      value={null}
      itemToStringLabel={itemLabel}
      itemToStringValue={(item: FilterItem) =>
        item.kind === "company" ? item.companyId : item.roleId
      }
      onValueChange={(item: FilterItem | null) => {
        if (item === null) return;
        navigate(
          item.kind === "company"
            ? { companyId: item.companyId, roleId: null }
            : { companyId: item.companyId, roleId: item.roleId },
        );
      }}
    >
      <ComboboxInput
        ref={inputRef}
        aria-label={t("label")}
        className="w-48"
        clearLabel={t("label")}
        placeholder={t("placeholder")}
        triggerLabel={t("label")}
      />
      <ComboboxContent className="min-w-60">
        <ComboboxEmpty>
          {filterOptions.status === "ready" ? t("empty") : t("unavailable")}
        </ComboboxEmpty>
        <ComboboxList>
          {(group: FilterGroup) => (
            <ComboboxGroup key={group.value} items={group.items}>
              <ComboboxLabel>{group.items[0]?.companyName}</ComboboxLabel>
              <ComboboxCollection>
                {(item: FilterItem) => (
                  <ComboboxItem
                    key={item.kind === "company" ? item.companyId : item.roleId}
                    value={item}
                    className={filterItemClass[item.kind]}
                  >
                    {item.kind === "company"
                      ? item.companyName
                      : item.roleTitle}
                  </ComboboxItem>
                )}
              </ComboboxCollection>
            </ComboboxGroup>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

function SearchField({
  navigate,
  query,
}: Readonly<{ navigate: Navigate; query: TriageSearchQuery }>) {
  const t = useTranslations("Product.Triage.controls.search");
  const id = useId();
  const committed = query.search ?? "";
  const [value, setValue] = useState(committed);
  const [lastCommitted, setLastCommitted] = useState(committed);
  const [focused, setFocused] = useState(false);
  const timer = useRef<number | null>(null);

  // The address changed without this field (Clear search, a tab link): follow it.
  if (committed !== lastCommitted) {
    setLastCommitted(committed);
    setValue(committed);
  }

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const commit = (next: string) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    const search = next.trim();
    if (search === committed) return;
    navigate({ search: search.length === 0 ? null : search });
  };

  return (
    <form
      className="min-w-0"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        commit(value);
      }}
    >
      <label htmlFor={id} className="sr-only">
        {t("label")}
      </label>
      <InputGroup className="w-56 max-w-full">
        <InputGroupAddon>
          <SearchIcon aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          id={id}
          type="search"
          autoComplete="off"
          maxLength={triageSearchMaxLength}
          placeholder={t("placeholder")}
          value={value}
          {...{
            [triageDirtyAttribute]:
              focused && value.trim() !== committed ? "true" : undefined,
          }}
          onBlur={() => setFocused(false)}
          onFocus={() => setFocused(true)}
          onChange={(event) => {
            const next = event.target.value;
            setValue(next);
            if (timer.current !== null) window.clearTimeout(timer.current);
            timer.current = window.setTimeout(
              () => commit(next),
              triageSearchDebounceMs,
            );
          }}
        />
      </InputGroup>
    </form>
  );
}

function ShowClosed({
  navigate,
  query,
}: Readonly<{ navigate: Navigate; query: TriageSearchQuery }>) {
  const t = useTranslations("Product.Triage.controls");
  const id = useId();
  // The address owns the value, but it changes only when the navigation
  // lands; the box shows the press until then, and falls back if abandoned.
  const [checked, setChecked] = useOptimistic(query.showClosed);
  return (
    <span className="inline-flex items-center gap-2">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(next) => {
          startTransition(() => {
            setChecked(next);
            navigate({ showClosed: next });
          });
        }}
      />
      <label htmlFor={id} className="type-control font-semibold">
        {t("showClosed")}
      </label>
    </span>
  );
}

function Controls({
  filterOptions,
  navigate,
  query,
  scope,
}: ListControlsProps & Readonly<{ navigate: Navigate }>) {
  return (
    <>
      <ScopeSelect navigate={navigate} scope={scope} />
      <CompanyRoleFilter
        filterOptions={filterOptions}
        navigate={navigate}
        query={query}
        scope={scope}
      />
      <SearchField navigate={navigate} query={query} />
      <ShowClosed navigate={navigate} query={query} />
    </>
  );
}

function RefreshButton() {
  const t = useTranslations("Product.Triage.controls");
  const { refreshNow } = useTriageRefresher();
  const [pending, startRefresh] = useTransition();
  return (
    <Button
      aria-label={t("refresh")}
      title={t("refresh")}
      disabled={pending}
      onClick={() => startRefresh(refreshNow)}
      size="icon-sm"
      type="button"
      variant="ghost"
    >
      <RefreshCwIcon
        aria-hidden="true"
        className={pending ? "animate-spin" : undefined}
      />
    </Button>
  );
}

/**
 * §A controls: scope, Company or Role, search and Show closed. Each change is an
 * address, so a refresh keeps it; scope is written only when chosen here. At
 * 768px and below they move behind one Filter button and its sheet.
 */
export function ListControls(props: ListControlsProps) {
  const t = useTranslations("Product.Triage.controls");
  const common = useTranslations("Product.Common");
  const { navigate, pending } = useNavigate(props.query);
  return (
    <div
      data-slot="triage-list-controls"
      aria-busy={pending}
      className="flex min-w-0 flex-wrap items-center gap-2"
    >
      <RefreshButton />
      <div className="hidden min-w-0 flex-wrap items-center gap-2 split:flex">
        <Controls {...props} navigate={navigate} />
      </div>
      <Sheet>
        <SheetTrigger
          render={
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="split:hidden"
            />
          }
        >
          <FilterIcon aria-hidden="true" data-icon="inline-start" />
          {t("filterButton")}
        </SheetTrigger>
        <SheetContent side="bottom" closeLabel={common("close")}>
          <SheetHeader>
            <SheetTitle>{t("filterSheet.title")}</SheetTitle>
            <SheetDescription>{t("filterSheet.description")}</SheetDescription>
          </SheetHeader>
          <div className="flex min-w-0 flex-col items-start gap-3 px-4 pb-6">
            <Controls {...props} navigate={navigate} />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
