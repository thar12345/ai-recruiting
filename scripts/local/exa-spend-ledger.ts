import {
  unknownExaCallMetadata,
  type ExaSourcingRunSearchOutcome,
  type ExaSourcingRunSearchPort,
  type SourcingCompanyLookupOutcome,
  type SourcingCompanyLookupPort,
} from "@provena/application";
import {
  sourcingQueryPlanProjectedCostMicroUsd,
  sourcingQueryPlanMaximumResultsPerVariant,
} from "@provena/contracts";

/**
 * PRO-490 (D10). The per-session Exa dollar ledger a canary or a recording
 * holds. Every Exa call of the session passes through it: a call is projected
 * at the contract price before it is sent, refused when the session's spent,
 * outstanding and projected dollars would pass the cap, and charged at the
 * provider's reported cost afterwards. The ledger fails closed: a call whose
 * cost is unreported is charged its projection, never zero, and a refused call
 * reaches no provider.
 *
 * The default cap is five dollars. Only an explicit `--exa-cap-usd` flag the
 * owner passes changes it.
 */

export const defaultExaSessionCapMicroUsd = 5_000_000;

/** The code a refusal is recorded under in a canary invocation, the evidence
 * file and the recorder's failure line. At the port it reads as
 * `provider_credits_exhausted` with `dispatched: false`, the closest code of
 * the production union, which has no budget member of its own. */
export const exaBudgetExhaustedCode = "exa_budget_exhausted" as const;

/** What one company lookup is projected at: a search of up to ten results. */
export const exaCompanyLookupProjectedMicroUsd =
  sourcingQueryPlanProjectedCostMicroUsd({ variants: [{ numResults: 1 }] });

export interface ExaReservation {
  readonly projectedMicroUsd: number;
}

export interface ExaSpendLedger {
  readonly capMicroUsd: number;
  /** Dollars reserved for calls not yet settled. */
  readonly outstandingMicroUsd: () => number;
  /** Reserves `projectedMicroUsd`; null (and one refusal counted) when spent
   * plus outstanding plus the projection would pass the cap. */
  readonly reserve: (projectedMicroUsd: number) => ExaReservation | null;
  /** Calls refused so far. */
  readonly refusals: () => number;
  /** Charges the reservation the reported cost, or its projection when none
   * was reported; a reservation settles once. Returns the amount charged. */
  readonly settle: (
    reservation: ExaReservation,
    actualMicroUsd: number | null,
  ) => number;
  /** Releases a reservation whose call never reached the provider. */
  readonly release: (reservation: ExaReservation) => void;
  readonly spentMicroUsd: () => number;
}

function validAmount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

export function createExaSpendLedger(
  capMicroUsd: number = defaultExaSessionCapMicroUsd,
): ExaSpendLedger {
  if (!Number.isSafeInteger(capMicroUsd) || capMicroUsd <= 0) {
    throw new Error("The Exa spend cap must be a positive whole micro-dollar.");
  }
  let spent = 0;
  let outstanding = 0;
  let refused = 0;
  const open = new WeakSet<ExaReservation>();
  return Object.freeze({
    capMicroUsd,
    outstandingMicroUsd: () => outstanding,
    refusals: () => refused,
    release: (reservation: ExaReservation) => {
      if (!open.delete(reservation)) return;
      outstanding -= reservation.projectedMicroUsd;
    },
    reserve: (projectedMicroUsd: number) => {
      if (
        !validAmount(projectedMicroUsd) ||
        spent + outstanding + projectedMicroUsd > capMicroUsd
      ) {
        refused += 1;
        return null;
      }
      outstanding += projectedMicroUsd;
      const reservation: ExaReservation = Object.freeze({ projectedMicroUsd });
      open.add(reservation);
      return reservation;
    },
    settle: (reservation: ExaReservation, actualMicroUsd: number | null) => {
      if (!open.delete(reservation)) return 0;
      outstanding -= reservation.projectedMicroUsd;
      const charged =
        actualMicroUsd !== null && validAmount(actualMicroUsd)
          ? actualMicroUsd
          : reservation.projectedMicroUsd;
      spent += charged;
      return charged;
    },
    spentMicroUsd: () => spent,
  });
}

/** Micro-dollars an Exa people search of `numResults` is projected at. */
export function exaPeopleSearchProjectedMicroUsd(numResults: number): number {
  return sourcingQueryPlanProjectedCostMicroUsd({
    variants: [
      {
        numResults: Math.min(
          Math.max(1, Math.trunc(numResults)),
          sourcingQueryPlanMaximumResultsPerVariant,
        ),
      },
    ],
  });
}

const refusedMetadata = unknownExaCallMetadata;

/**
 * Gates the paid lookup immediately in front of the provider. The outcome of a
 * refused lookup is `provider_credits_exhausted` with `dispatched: false`.
 * `onCost` hears each dispatched call's charged dollars.
 */
export function ledgerGatedCompanyLookup(
  inner: SourcingCompanyLookupPort,
  ledger: ExaSpendLedger,
  onCost?: (chargedMicroUsd: number) => void,
): SourcingCompanyLookupPort {
  return Object.freeze({
    lookup: async (
      request: Parameters<SourcingCompanyLookupPort["lookup"]>[0],
      context: Parameters<SourcingCompanyLookupPort["lookup"]>[1],
    ): Promise<SourcingCompanyLookupOutcome> => {
      const reservation = ledger.reserve(exaCompanyLookupProjectedMicroUsd);
      if (reservation === null) {
        return Object.freeze({
          dispatched: false as const,
          errorCode: "provider_credits_exhausted" as const,
          metadata: refusedMetadata,
          outcome: "failed" as const,
          retryable: false,
        });
      }
      let outcome: SourcingCompanyLookupOutcome;
      try {
        outcome = await inner.lookup(request, context);
      } catch (error) {
        // A thrown call may have been sent: keep the projection charged.
        const charged = ledger.settle(reservation, null);
        onCost?.(charged);
        throw error;
      }
      if (outcome.outcome === "failed" && !outcome.dispatched) {
        ledger.release(reservation);
        return outcome;
      }
      const charged = ledger.settle(reservation, outcome.metadata.costMicroUsd);
      onCost?.(charged);
      return outcome;
    },
    provider: inner.provider,
  });
}

/** The same gate for the people search a scan page issues. */
export function ledgerGatedPeopleSearch(
  inner: ExaSourcingRunSearchPort,
  ledger: ExaSpendLedger,
  onCost?: (chargedMicroUsd: number) => void,
): ExaSourcingRunSearchPort {
  return Object.freeze({
    provider: inner.provider,
    search: async (
      request: Parameters<ExaSourcingRunSearchPort["search"]>[0],
      context: Parameters<ExaSourcingRunSearchPort["search"]>[1],
    ): Promise<ExaSourcingRunSearchOutcome> => {
      const reservation = ledger.reserve(
        exaPeopleSearchProjectedMicroUsd(request.numResults),
      );
      if (reservation === null) {
        return Object.freeze({
          dispatched: false as const,
          errorCode: "provider_credits_exhausted" as const,
          metadata: refusedMetadata,
          outcome: "failed" as const,
          retryable: false,
        });
      }
      let outcome: ExaSourcingRunSearchOutcome;
      try {
        outcome = await inner.search(request, context);
      } catch (error) {
        const charged = ledger.settle(reservation, null);
        onCost?.(charged);
        throw error;
      }
      if (outcome.outcome === "failed" && !outcome.dispatched) {
        ledger.release(reservation);
        return outcome;
      }
      const charged = ledger.settle(reservation, outcome.metadata.costMicroUsd);
      onCost?.(charged);
      return outcome;
    },
  });
}

// ---------------------------------------------------------------------------
// The override flag
// ---------------------------------------------------------------------------

export type ExaCapFlagResult =
  | Readonly<{
      /** The arguments without the flag and its value. */
      args: readonly string[];
      /** Null when the flag was absent: the default cap applies. */
      capMicroUsd: number | null;
      ok: true;
    }>
  | Readonly<{ message: string; ok: false }>;

const capValuePattern = /^(?:0|[1-9][0-9]{0,3})(?:\.[0-9]{1,6})?$/u;

/**
 * Takes `--exa-cap-usd <dollars>` out of an argument list. It is the only way
 * to change the session cap; a missing, repeated, zero or malformed value is
 * refused rather than defaulted.
 */
export function extractExaCapUsdFlag(
  args: readonly string[],
): ExaCapFlagResult {
  const index = args.indexOf("--exa-cap-usd");
  if (index === -1) {
    return Object.freeze({ args, capMicroUsd: null, ok: true });
  }
  if (args.indexOf("--exa-cap-usd", index + 1) !== -1) {
    return Object.freeze({
      message: "--exa-cap-usd may be given once.",
      ok: false,
    });
  }
  const value = args[index + 1];
  if (value === undefined || !capValuePattern.test(value)) {
    return Object.freeze({
      message:
        "--exa-cap-usd needs a dollar amount greater than zero, such as 5 or 7.5.",
      ok: false,
    });
  }
  const capMicroUsd = Math.round(Number(value) * 1_000_000);
  if (capMicroUsd <= 0) {
    return Object.freeze({
      message: "--exa-cap-usd needs a dollar amount greater than zero.",
      ok: false,
    });
  }
  return Object.freeze({
    args: Object.freeze([...args.slice(0, index), ...args.slice(index + 2)]),
    capMicroUsd,
    ok: true,
  });
}

export function formatExaUsd(microUsd: number): string {
  return `$${(microUsd / 1_000_000).toFixed(3)}`;
}
