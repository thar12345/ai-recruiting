import type { MarketCompanyListingOrigin } from "@provena/application";

/**
 * Why a listing day was not stored: a request the form could not have made, a day in the future
 * or before 1900, the company changing under the Member (a Member, news or the daily pass
 * changed it since the page was read), a company that does not exist, or the database being out of
 * reach.
 */
export type MarketCompanyListingErrorCode =
  "invalid" | "date_out_of_range" | "conflict" | "not_found" | "unavailable";

/** What the company holds, and the lock version the next request must name, as decimal text. */
export type MarketCompanyListingCurrent = Readonly<{
  listedOn: string | null;
  origin: MarketCompanyListingOrigin | null;
  lockVersion: string;
}>;

export type MarketCompanyListingActionState =
  | Readonly<{ status: "idle" }>
  /** `current` is set for a conflict only: what the company holds now. */
  | Readonly<{
      status: "error";
      code: MarketCompanyListingErrorCode;
      current: MarketCompanyListingCurrent | null;
    }>
  | Readonly<{
      status: "success";
      outcome: "set" | "cleared" | "unchanged";
      listedOn: string | null;
      lockVersion: string;
    }>;

export const idleMarketCompanyListingActionState = Object.freeze({
  status: "idle",
} as const satisfies MarketCompanyListingActionState);
