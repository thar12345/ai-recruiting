"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import type {
  ChatFocusCompany,
  ChatFocusOptions,
} from "@/features/chat/chat-focus-options-data";
import { searchChatFocusCompaniesAction } from "@/features/chat/chat-focus-search-actions";
import { chatFocusCompanyQueryMaximumLength } from "@/features/chat/chat-shell-view-model";

/** Long enough that one search follows a burst of typing rather than each key. */
const searchDebounceMilliseconds = 200;

type SearchStatus = "idle" | "searching" | "unavailable";

/**
 * The Company a chat is about. Before any typing it offers the Companies the
 * page loaded; typing searches every active Company on the server, so a
 * Company beyond that first page can still be reached. The focused Company
 * stays shown and, until a search replaces the list, selectable.
 */
export function CompanyFocusPicker({
  companyId,
  disabled,
  onChange,
  options,
}: Readonly<{
  companyId: string | null;
  disabled: boolean;
  onChange: (companyId: string | null) => void;
  options: ChatFocusOptions;
}>) {
  const t = useTranslations("Product.Chat.shell.focus");
  const [picked, setPicked] = useState<ChatFocusCompany | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<readonly ChatFocusCompany[] | null>(
    null,
  );
  const [status, setStatus] = useState<SearchStatus>("idle");

  const selected = selectedCompany(
    options,
    picked,
    companyId,
    t("companyUnnamed"),
  );
  const selectedName = selected?.name ?? "";
  // The text is controlled: left to itself the combobox puts the selected name
  // back whenever the options change, which erases a search under way. It
  // follows the selection, including one made by the Role picker.
  const [text, setText] = useState(selectedName);
  const [textFollows, setTextFollows] = useState(selectedName);
  if (textFollows !== selectedName) {
    setTextFollows(selectedName);
    setText(selectedName);
  }
  const initial =
    selected === null ||
    options.companies.some((company) => company.companyId === companyId)
      ? options.companies
      : [selected, ...options.companies];
  const items = results ?? initial;

  useEffect(() => {
    if (query === "") return;

    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const result = await searchChatFocusCompaniesAction(query);
          if (cancelled) return;
          if (result.status === "loaded") {
            setResults(result.companies);
            setStatus("idle");
          } else {
            setResults([]);
            setStatus("unavailable");
          }
        } catch {
          if (!cancelled) {
            setResults([]);
            setStatus("unavailable");
          }
        }
      })();
    }, searchDebounceMilliseconds);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  function showInitialCompanies() {
    setQuery("");
    setResults(null);
    setStatus("idle");
  }

  return (
    <Combobox
      disabled={disabled}
      filter={null}
      isItemEqualToValue={(item, value) => item.companyId === value.companyId}
      itemToStringLabel={(item) => item.name}
      itemToStringValue={(item) => item.companyId}
      inputValue={text}
      items={items}
      value={selected}
      onInputValueChange={(inputValue, details) => {
        setText(inputValue);
        if (details.reason !== "input-change") {
          showInitialCompanies();
          return;
        }
        const next = inputValue.trim();
        // Whitespace around the same text leaves the search effect idle, so
        // the loaded results must stay too rather than wait for a search that
        // never runs.
        if (next === query) return;
        setQuery(next);
        if (next === "") {
          setResults(null);
          setStatus("idle");
        } else {
          setResults([]);
          setStatus("searching");
        }
      }}
      onValueChange={(item) => {
        setPicked(item);
        onChange(item === null ? null : item.companyId);
      }}
    >
      <ComboboxInput
        aria-busy={status === "searching"}
        aria-label={t("company")}
        className="w-64 max-w-full min-w-0 rounded-md"
        clearLabel={t("clearCompany")}
        disabled={disabled}
        maxLength={chatFocusCompanyQueryMaximumLength}
        placeholder={t("anyCompany")}
        showClear
        triggerLabel={t("companyOptions")}
      />
      <ComboboxContent>
        <ComboboxEmpty>
          {status === "searching"
            ? t("companySearching")
            : status === "unavailable"
              ? t("companySearchUnavailable")
              : t("companyEmpty")}
        </ComboboxEmpty>
        <ComboboxList>
          {(item: ChatFocusCompany) => (
            <ComboboxItem key={item.companyId} value={item}>
              <span className="truncate">{item.name}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

/**
 * The focused Company with its name: from the loaded lists, from a Role that
 * names it, or from the search result the Member picked it from.
 */
function selectedCompany(
  options: ChatFocusOptions,
  picked: ChatFocusCompany | null,
  companyId: string | null,
  fallbackName: string,
): ChatFocusCompany | null {
  if (companyId === null) return null;
  const listed = options.companies.find(
    (company) => company.companyId === companyId,
  );
  if (listed !== undefined) return listed;
  if (picked?.companyId === companyId) return picked;
  const role = options.roles.find(
    (candidate) => candidate.companyId === companyId,
  );
  return {
    companyId,
    name: role === undefined ? fallbackName : role.companyName,
  };
}
