import type {
  SourcingResolveCallContext,
  SourcingResolveCompaniesOutcome,
  SourcingResolvePort,
  SourcingSuggestValuesOutcome,
} from "@provena/application";
import type { SourcingResolveKind } from "@provena/contracts";

/**
 * F8 (PRO-258). A deterministic fake `SourcingResolvePort`: "Ramp" resolves
 * to one synthetic company id, "Robinhood" to another, and any other name is
 * unresolvable -- the workflow integration proof for the resolve tool drives
 * this through a real `createSourcingChatToolExecutor`, never through a
 * hand-rolled tool-call shortcut.
 */
export const fakeResolvedCompanies = Object.freeze({
  Ramp: Object.freeze({
    companyId: 900_101,
    domain: "ramp.example",
    name: "Ramp",
  }),
  Robinhood: Object.freeze({
    companyId: 900_202,
    domain: "robinhood.example",
    name: "Robinhood",
  }),
});

export class FakeSourcingResolve implements SourcingResolvePort {
  readonly provider = "crust" as const;
  readonly resolveCalls: (readonly string[])[] = [];
  readonly suggestCalls: (readonly [string, string])[] = [];

  resolveCompanies = async (
    names: readonly string[],
    _context: SourcingResolveCallContext,
  ): Promise<SourcingResolveCompaniesOutcome> => {
    void _context;
    this.resolveCalls.push(names);
    return Object.freeze({
      outcome: "answered" as const,
      results: names.map((name) => {
        const known = (
          fakeResolvedCompanies as Record<
            string,
            (typeof fakeResolvedCompanies)[keyof typeof fakeResolvedCompanies]
          >
        )[name];
        return Object.freeze({
          droppedCount: 0,
          matches:
            known === undefined
              ? []
              : [Object.freeze({ ...known, confidence: 1 })],
          query: name,
        });
      }),
    });
  };

  suggestValues = async (
    kind: Exclude<SourcingResolveKind, "company">,
    query: string,
    _context: SourcingResolveCallContext,
  ): Promise<SourcingSuggestValuesOutcome> => {
    void _context;
    this.suggestCalls.push([kind, query]);
    return Object.freeze({
      outcome: "answered" as const,
      results: [Object.freeze({ field: kind, suggestions: [] })],
    });
  };
}
