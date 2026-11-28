import type { TriageInboxCursor, TriageInboxScope } from "@provena/application";
import { triageInboxTabs, type TriageInboxTab } from "@provena/domain";
import type { Route } from "next";
import { z } from "zod";

/**
 * The Triage route's address. Selection, tab and filters live in the URL so a
 * refresh never moves them and `?thread=` survives a reload. Scope is written
 * only when the Member changes it: an absent scope takes My roles (T18), and
 * nothing remembers the choice elsewhere. The Show more cursor is a structured
 * object and never enters the URL; it crosses the Server Action boundary
 * instead, through `parseTriageInboxCursor`.
 */

export const triageSearchParamNames = Object.freeze({
  companyId: "company",
  reviewId: "review",
  roleId: "role",
  scope: "scope",
  search: "q",
  showClosed: "closed",
  tab: "tab",
  threadId: "thread",
} as const);

export type TriageSearchQuery = Readonly<{
  companyId: string | null;
  /**
   * A pending LinkedIn review in Unmatched, by its observation id. A review is
   * not a conversation, so it and `threadId` never select together: an open
   * thread wins.
   */
  reviewId: string | null;
  roleId: string | null;
  /** Null takes the T18 default. */
  scope: TriageInboxScope | null;
  search: string | null;
  showClosed: boolean;
  /** Null lets a deep-linked thread choose its own tab. */
  tab: TriageInboxTab | null;
  /** Kept even when malformed, so a bad deep link draws TS54, not TS1. */
  threadId: string | null;
}>;

export type TriageSearchParams = Readonly<
  Record<string, string | readonly string[] | undefined>
>;

export const emptyTriageSearchQuery: TriageSearchQuery = Object.freeze({
  companyId: null,
  reviewId: null,
  roleId: null,
  scope: null,
  search: null,
  showClosed: false,
  tab: null,
  threadId: null,
});

/** `load_triage_inbox` refuses a longer search, counted after trimming. */
export const triageSearchMaxLength = 200;

/** A thread id is a UUID; anything longer cannot name one. */
const threadIdMaxLength = 64;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const scopes: readonly TriageInboxScope[] = Object.freeze([
  "my_roles",
  "all_roles",
]);

/** A repeated parameter is ambiguous, so it counts as absent. */
function single(value: string | readonly string[] | undefined): string | null {
  return typeof value === "string" ? value : null;
}

function readTab(value: string | null): TriageInboxTab | null {
  return (
    triageInboxTabs.find((tab): tab is TriageInboxTab => tab === value) ?? null
  );
}

function readScope(value: string | null): TriageInboxScope | null {
  return scopes.find((scope) => scope === value) ?? null;
}

/** An unreadable filter id is dropped rather than refused by the read. */
function readId(value: string | null): string | null {
  return value !== null && uuidPattern.test(value) ? value.toLowerCase() : null;
}

function readSearch(value: string | null): string | null {
  const search = [...(value?.trim() ?? "")];
  return search.length === 0
    ? null
    : search.slice(0, triageSearchMaxLength).join("").trim();
}

function readThreadId(value: string | null): string | null {
  const threadId = value?.trim() ?? "";
  return threadId.length === 0 ? null : threadId.slice(0, threadIdMaxLength);
}

export function parseTriageSearchParams(
  params: TriageSearchParams,
): TriageSearchQuery {
  const read = (name: keyof typeof triageSearchParamNames) =>
    single(params[triageSearchParamNames[name]]);
  const threadId = readThreadId(read("threadId"));
  return Object.freeze({
    companyId: readId(read("companyId")),
    reviewId: threadId === null ? readThreadId(read("reviewId")) : null,
    roleId: readId(read("roleId")),
    scope: readScope(read("scope")),
    search: readSearch(read("search")),
    showClosed: read("showClosed") === "1",
    tab: readTab(read("tab")),
    threadId,
  });
}

/**
 * The address of a Triage view. Defaults are omitted, so the sidebar's plain
 * `/triage` and a query with nothing set are the same address.
 */
export function triageHref(query: Partial<TriageSearchQuery> = {}): Route {
  const full = { ...emptyTriageSearchQuery, ...query };
  const params = new URLSearchParams();
  if (full.tab !== null) params.set(triageSearchParamNames.tab, full.tab);
  if (full.scope !== null) params.set(triageSearchParamNames.scope, full.scope);
  if (full.companyId !== null) {
    params.set(triageSearchParamNames.companyId, full.companyId);
  }
  if (full.roleId !== null) {
    params.set(triageSearchParamNames.roleId, full.roleId);
  }
  const search = full.search?.trim() ?? "";
  if (search.length > 0) params.set(triageSearchParamNames.search, search);
  if (full.showClosed) params.set(triageSearchParamNames.showClosed, "1");
  if (full.threadId !== null) {
    params.set(triageSearchParamNames.threadId, full.threadId);
  } else if (full.reviewId !== null) {
    params.set(triageSearchParamNames.reviewId, full.reviewId);
  }
  const encoded = params.toString();
  return (encoded.length === 0 ? "/triage" : `/triage?${encoded}`) as Route;
}

const timestampText = z
  .string()
  .max(64)
  .refine((value) => !Number.isNaN(Date.parse(value)));
const cursorId = z.string().regex(uuidPattern);

const cursorSchema = z.strictObject({
  companyId: cursorId.nullable(),
  conversationId: cursorId,
  groupLastActivityAt: timestampText,
  lastInboundAt: timestampText,
  roleId: cursorId.nullable(),
  unread: z.boolean(),
});

/**
 * A cursor the browser sends back for Show more. It must be the shape the read
 * issued; the database adapter still refuses one that drifted.
 */
export function parseTriageInboxCursor(
  value: unknown,
): TriageInboxCursor | null {
  const parsed = cursorSchema.safeParse(value);
  return parsed.success ? Object.freeze(parsed.data) : null;
}
