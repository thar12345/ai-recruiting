import type {
  ApplyMarketCompanySignalsCommand,
  ApplyMarketCompanySignalsResult,
  MarketSignalCompanyInputs,
  MarketSignalPort,
  MarketSignalReadQuery,
  MarketSignalReadResult,
} from "@provena/application";
import {
  emptyMarketCompanyEnrichmentFacts,
  type MarketCompanyEnrichmentFacts,
  type MarketFundingFact,
  type MarketHeadcountPoint,
  type MarketSignalChangeKind,
  type MarketSignalChangeReason,
  type MarketSignalRecord,
  type MarketSignalRules,
} from "@provena/domain";

/**
 * PRO-655. An in-memory `MarketSignalPort` that answers as the database doors do: it reads
 * the companies that are due, fences an evaluation on a fingerprint, the day and the rules,
 * and writes the signals, the change log and the score together. It trusts the derivation it
 * is given (the doors' consistency checks are proven in pgTAP) and only takes the states and
 * the live set as stated. `touch` changes what a company's evaluation would have read, as a
 * refresh job recording an answer does, and `setRules` changes the policy.
 */
export type FakeMarketSignalChange = Readonly<{
  signalId: string;
  change: MarketSignalChangeKind;
  reason: MarketSignalChangeReason;
  changedOn: string;
}>;

type MutableSignal = {
  -readonly [K in keyof MarketSignalRecord]: MarketSignalRecord[K];
};

type FakeCompany = {
  id: string;
  trackingStatus: "tracked" | "dormant";
  listedOn: string | null;
  points: MarketHeadcountPoint[];
  funding: MarketFundingFact | null;
  enrichment: MarketCompanyEnrichmentFacts;
  signals: MutableSignal[];
  score: number | null;
  scoredOn: string | null;
  version: number;
};

export type FakeMarketSignalCompanySeed = Readonly<{
  id: string;
  trackingStatus?: "tracked" | "dormant";
  listedOn?: string | null;
  points?: readonly MarketHeadcountPoint[];
  funding?: MarketFundingFact | null;
  enrichment?: MarketCompanyEnrichmentFacts;
  signals?: readonly MarketSignalRecord[];
  score?: number | null;
  scoredOn?: string | null;
}>;

export class FakeMarketSignalStore implements MarketSignalPort {
  readonly reads: MarketSignalReadQuery[] = [];
  readonly applies: ApplyMarketCompanySignalsCommand[] = [];
  readonly changes: FakeMarketSignalChange[] = [];
  private readonly companies = new Map<string, FakeCompany>();
  /** Runs before an apply is checked, as a write that lands between a read and its apply does. */
  beforeApply: ((marketCompanyId: string) => void) | null = null;

  constructor(
    private asOf: string,
    private rules: MarketSignalRules,
    private readonly policyVersionId = "a5000000-0000-4000-8000-000000000001",
  ) {}

  addCompany(seed: FakeMarketSignalCompanySeed): void {
    this.companies.set(seed.id, {
      enrichment: seed.enrichment ?? emptyMarketCompanyEnrichmentFacts,
      funding: seed.funding ?? null,
      id: seed.id,
      listedOn: seed.listedOn ?? null,
      points: [...(seed.points ?? [])],
      score: seed.score ?? null,
      scoredOn: seed.scoredOn ?? null,
      signals: (seed.signals ?? []).map((signal) => ({ ...signal })),
      trackingStatus: seed.trackingStatus ?? "tracked",
      version: 0,
    });
  }

  /** What a refresh job recording an answer does to the inputs of a company. */
  touch(
    id: string,
    change: Partial<
      Pick<FakeCompany, "points" | "funding" | "enrichment">
    > = {},
  ) {
    const company = this.require(id);
    if (change.points !== undefined) company.points = [...change.points];
    if (change.funding !== undefined) company.funding = change.funding;
    if (change.enrichment !== undefined) company.enrichment = change.enrichment;
    company.version += 1;
  }

  setRules(rules: MarketSignalRules): void {
    this.rules = rules;
  }

  setDay(asOf: string): void {
    this.asOf = asOf;
  }

  signalsOf(id: string): readonly MarketSignalRecord[] {
    return this.require(id).signals.map((signal) => ({ ...signal }));
  }

  scoreOf(
    id: string,
  ): Readonly<{ score: number | null; scoredOn: string | null }> {
    const company = this.require(id);
    return { score: company.score, scoredOn: company.scoredOn };
  }

  changesOf(signalId: string): readonly FakeMarketSignalChange[] {
    return this.changes.filter((change) => change.signalId === signalId);
  }

  private require(id: string): FakeCompany {
    const company = this.companies.get(id);
    if (company === undefined) throw new Error("unknown fake company");
    return company;
  }

  private fingerprint(company: FakeCompany): string {
    return company.version.toString(16).padStart(32, "0");
  }

  private isDue(company: FakeCompany): boolean {
    return (
      (company.trackingStatus === "tracked" ||
        (company.trackingStatus === "dormant" && company.score !== 0)) &&
      company.scoredOn !== this.asOf
    );
  }

  private inputsOf(company: FakeCompany): MarketSignalCompanyInputs {
    return {
      enrichment: company.enrichment,
      funding: company.funding,
      inputFingerprint: this.fingerprint(company),
      listedOn: company.listedOn,
      marketCompanyId: company.id,
      points: company.points,
      signals: company.signals.map((signal) => ({ ...signal })),
      trackingStatus: company.trackingStatus,
    };
  }

  readMarketSignalInputs = async (
    query: MarketSignalReadQuery,
  ): Promise<MarketSignalReadResult> => {
    this.reads.push(query);
    const day = {
      asOf: this.asOf,
      policyVersionId: this.policyVersionId,
      rules: this.rules,
    };
    if (query.marketCompanyId !== null) {
      const company = this.companies.get(query.marketCompanyId);
      if (company === undefined) return { outcome: "not_found" };
      return {
        ...day,
        companies: [this.inputsOf(company)],
        hasMore: false,
        outcome: "read",
        remainingCount: 0,
      };
    }
    if (query.limit === null || query.limit < 1 || query.limit > 50) {
      return { outcome: "invalid_request" };
    }
    const due = [...this.companies.values()]
      .filter((company) => this.isDue(company))
      .sort((left, right) => left.id.localeCompare(right.id));
    const after = query.afterId;
    const page = due.filter((company) => after === null || company.id > after);
    return {
      ...day,
      companies: page
        .slice(0, query.limit)
        .map((company) => this.inputsOf(company)),
      hasMore: page.length > query.limit,
      outcome: "read",
      remainingCount: due.length,
    };
  };

  applyMarketCompanySignals = async (
    command: ApplyMarketCompanySignalsCommand,
  ): Promise<ApplyMarketCompanySignalsResult> => {
    this.applies.push(command);
    const company = this.companies.get(command.marketCompanyId);
    if (company === undefined) return { outcome: "not_found" };
    this.beforeApply?.(company.id);
    if (command.asOf !== this.asOf) return { outcome: "expired" };
    if (command.inputFingerprint !== this.fingerprint(company)) {
      return { outcome: "stale" };
    }
    if (
      command.policyVersionId !== this.policyVersionId ||
      JSON.stringify(command.rules) !== JSON.stringify(this.rules)
    ) {
      return { outcome: "policy_changed" };
    }

    const { derivation } = command;
    const previousLive = new Set(
      company.signals
        .filter((signal) => signal.isLive)
        .map((signal) => signal.id),
    );
    const endedBy = new Map<string, MarketSignalChangeReason>();
    const finalLive = new Set(derivation.liveSignalIds);
    const today = command.asOf;

    if (company.trackingStatus === "dormant") {
      for (const signal of company.signals) {
        if (signal.origin === "data_rule" && signal.endedOn === null) {
          signal.endedOn = today;
          endedBy.set(signal.id, "company_dormant");
        }
      }
    }
    for (const rule of derivation.rules) {
      const open = company.signals.find(
        (signal) =>
          signal.kind === rule.kind &&
          signal.functionKey === rule.functionKey &&
          signal.origin === "data_rule" &&
          signal.endedOn === null,
      );
      if (rule.state === "true") {
        if (open !== undefined && open.dedupeKey === rule.dedupeKey) {
          open.strength = rule.strength;
          open.lastConfirmedOn = today;
          finalLive.add(open.id);
          continue;
        }
        if (open !== undefined) {
          open.endedOn = today;
          endedBy.set(open.id, "no_longer_true");
        }
        const earlier = company.signals.find(
          (signal) => signal.dedupeKey === rule.dedupeKey,
        );
        if (earlier !== undefined) {
          earlier.endedOn = null;
          earlier.strength = rule.strength;
          earlier.lastConfirmedOn = today;
          finalLive.add(earlier.id);
        } else {
          const id = `${company.id.slice(0, 24)}${String(company.signals.length).padStart(12, "0")}`;
          company.signals.push({
            dedupeKey: rule.dedupeKey,
            endedOn: null,
            functionKey: rule.functionKey,
            id,
            isLive: false,
            kind: rule.kind,
            lastConfirmedOn: today,
            occurredOn: rule.occurredOn,
            origin: "data_rule",
            strength: rule.strength,
          });
          finalLive.add(id);
        }
      } else if (open !== undefined && rule.state !== "unknown") {
        open.endedOn = today;
        endedBy.set(
          open.id,
          rule.state === "false" ? "no_longer_true" : "data_stale",
        );
      }
    }

    let gained = 0;
    let lost = 0;
    for (const signal of company.signals) {
      const was = previousLive.has(signal.id);
      const now = finalLive.has(signal.id);
      signal.isLive = now;
      if (was === now) continue;
      if (now) {
        const everChanged = this.changes.some(
          (change) => change.signalId === signal.id,
        );
        this.changes.push({
          change: "gained",
          changedOn: today,
          reason:
            signal.origin === "data_rule"
              ? "rule_true"
              : everChanged
                ? "fade_extended"
                : "recorded",
          signalId: signal.id,
        });
        gained += 1;
      } else {
        this.changes.push({
          change: "lost",
          changedOn: today,
          reason:
            company.trackingStatus === "dormant"
              ? "company_dormant"
              : (endedBy.get(signal.id) ?? "faded"),
          signalId: signal.id,
        });
        lost += 1;
      }
    }
    company.score = derivation.score;
    company.scoredOn = today;
    company.version += 1;
    return {
      gainedCount: gained,
      lostCount: lost,
      opennessScore: derivation.score,
      outcome: "applied",
    };
  };
}
