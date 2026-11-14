import type {
  SourcingChatAgentOutcome,
  SourcingChatAgentPort,
  SourcingChatAgentRequest,
  SourcingChatTurnFailureCode,
} from "@provena/application";
import { syntheticModelUsage } from "./model-usage.ts";

/**
 * What the fake sourcing chat agent returns, named by what it decided rather
 * than by which field carries it, following `campaign-copy-fakes.ts`.
 */
export type SourcingChatFakeScenario =
  /** A fixed valid spec and reply, as the real canned agent would answer. */
  | "canned"
  /** A first-turn clarifying question: `spec` is null, nothing changes. */
  | "question"
  /** Well-formed JSON that `sourcingSearchSpecSchema` rejects. */
  | "schema_violation"
  /** Drives the real `request.tools.executeRound` with one `resolve(company,
   * ["Ramp"])` call, then returns a spec whose `past_company` filter carries
   * the id the executor actually grounded -- F8's provider-free proof that
   * the whole tool loop, not a shortcut, produced the persisted id. */
  | "resolves"
  /** Drives one `preview_people` call against a fixed title-filter spec,
   * then answers with that exact same spec -- F9's provider-free proof that
   * a kept preview's compiled filters equal the final saved spec's own. */
  | "previews"
  /** Drives one `explore_values(current_title, "founding")` call, then
   * answers with a title filter built from the exact values the tool
   * returned -- F10's provider-free proof that the agent's real vocabulary
   * lookup, not a guess, produced the persisted filter. */
  | "explores"
  /** Drives one `find_companies` call with a headcount-growth filter, then
   * answers with a `past_company` filter carrying the exact ids and
   * canonical names the tool returned -- F11's provider-free proof that the
   * whole tool loop, not a shortcut, produced the persisted company ids. */
  | "finds_companies"
  /** Drives one hosted `web_search` round through `recordHostedRound`, then
   * one real `resolve(company, ["Mercury"])` call, then answers with a
   * `past_company` filter carrying the id the resolve call actually
   * grounded -- F12's provider-free proof that a web-found name only
   * becomes a company id after this turn's own resolve call, never from the
   * search alone. */
  | "searches_web"
  /** An analysis turn's answer: a verdict and one suggestion that adds a
   * job-fit judgement requirement, as the real agent returns it (the flat
   * predicate shape the model-facing schema sends). PRO-467's provider-free
   * proof of the whole analysis path. */
  | "analyzes"
  | Readonly<{
      errorCode: SourcingChatTurnFailureCode;
      kind: "failure";
      retryable: boolean;
    }>;

const cannedSpec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze([
        "Founding Account Executive",
        "Account Executive",
      ]),
    }),
  ]),
  ranking: Object.freeze([
    Object.freeze({
      kind: "signal",
      signal: "title_match",
      text: null,
      weight: "high",
    }),
  ]),
  sort: "stable",
});

function output(
  scenario: Exclude<
    SourcingChatFakeScenario,
    | { kind: "failure" }
    | "resolves"
    | "previews"
    | "explores"
    | "finds_companies"
    | "searches_web"
    | "analyzes"
  >,
): unknown {
  switch (scenario) {
    case "canned":
      return cannedSpec;
    case "question":
      return null;
    case "schema_violation":
      // `sort` is outside the closed vocabulary the schema accepts.
      return Object.freeze({
        filters: Object.freeze([]),
        ranking: Object.freeze([]),
        sort: "not_a_real_sort",
      });
  }
}

const noChange = {
  addValues: null,
  definition: null,
  filterField: null,
  filterMode: null,
  preference: null,
  removePreferenceSignal: null,
  removePreferenceText: null,
  removeRequirementId: null,
  removeValues: null,
  requirement: null,
};

/** What an "analyzes" scenario answers, in the model's own flat shape. */
const cannedAnalysis = () => ({
  suggestions: [
    {
      change: {
        ...noChange,
        requirement: {
          allowance: { max: null, min: null },
          id: "sells-for-a-living",
          label: "Current work is selling",
          origin: "agent",
          rule: {
            companyIds: null,
            definitionId: null,
            kind: "judgement",
            max: null,
            min: null,
            minMonths: null,
            quantifier: null,
            scope: null,
            text: "Is their current job selling or acquiring customers? A sales role with selling history counts; adjacent work counts partly; engineering, product or finance do not, even if the title or team carries the keyword.",
            value: null,
            values: null,
          },
        },
      },
      impact: "narrows" as const,
      kind: "add_requirement" as const,
      title: "Check that their current work is selling",
      why: "A title word does not show the work, so the pool also holds people who do something else.",
    },
  ],
  summary:
    "The search is too broad: the title filter matches the word, not the work.",
  verdict: "too_broad" as const,
});

/** The fixed spec a "previews" scenario tests and then saves unchanged. */
const previewedSpec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Founding Account Executive"]),
    }),
  ]),
  ranking: Object.freeze([]),
  sort: "stable",
});

/** The spec a "finds_companies" scenario builds once the tool's real
 * companies are known: a `past_company` filter naming exactly the ids and
 * canonical names the tool returned. */
function foundCompaniesSpec(
  companies: readonly Readonly<{ companyId: number; name: string }>[],
): unknown {
  return Object.freeze({
    filters: Object.freeze([
      Object.freeze({
        companyIds: Object.freeze(
          companies.map((company) => company.companyId),
        ),
        field: "past_company",
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        values: Object.freeze(companies.map((company) => company.name)),
      }),
    ]),
    ranking: Object.freeze([]),
    sort: "stable",
  });
}

/** The spec an "explores" scenario builds once the tool's real values are
 * known: a title filter naming exactly the values the tool returned. */
function exploredSpec(values: readonly string[]): unknown {
  return Object.freeze({
    filters: Object.freeze([
      Object.freeze({
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        values: Object.freeze([...values]),
      }),
    ]),
    ranking: Object.freeze([]),
    sort: "stable",
  });
}

/** The spec a "resolves" scenario returns, once `companyId` is known: one
 * `past_company` filter grounded through the real tool loop. */
function resolvedSpec(companyId: number, companyName: string): unknown {
  return Object.freeze({
    filters: Object.freeze([
      Object.freeze({
        companyIds: Object.freeze([companyId]),
        field: "past_company",
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        values: Object.freeze([companyName]),
      }),
    ]),
    ranking: Object.freeze([]),
    sort: "stable",
  });
}

/** Deterministic fake used only through explicit test composition. */
export class FakeSourcingChatAgent implements SourcingChatAgentPort {
  readonly requests: SourcingChatAgentRequest[] = [];
  #scenario: SourcingChatFakeScenario;

  constructor(scenario: SourcingChatFakeScenario = "canned") {
    this.#scenario = scenario;
  }

  setScenario(scenario: SourcingChatFakeScenario): void {
    this.#scenario = scenario;
  }

  respond: SourcingChatAgentPort["respond"] = async (request) => {
    this.requests.push(request);
    const scenario = this.#scenario;
    if (typeof scenario === "object") {
      return Object.freeze({
        errorCode: scenario.errorCode,
        outcome: "failed" as const,
        retryable: scenario.retryable,
      });
    }

    if (scenario === "analyzes") {
      return Object.freeze({
        analysis: cannedAnalysis(),
        inputTokenCount: 0,
        outcome: "analyzed" as const,
        outputTokenCount: 0,
        usage: syntheticModelUsage(0, 0),
      }) satisfies SourcingChatAgentOutcome;
    }

    if (scenario === "resolves") {
      if (request.tools === null) {
        return Object.freeze({
          errorCode: "configuration_unavailable" as const,
          outcome: "failed" as const,
          retryable: false,
        });
      }
      const callId = "fake-resolve-call-1";
      const outputs = await request.tools.executeRound([
        Object.freeze({
          callId,
          name: "resolve",
          rawArguments: JSON.stringify({ kind: "company", queries: ["Ramp"] }),
        }),
      ]);
      if (outputs.outcome === "stale") {
        return Object.freeze({
          errorCode: "provider_unavailable" as const,
          outcome: "failed" as const,
          retryable: true,
        });
      }
      const parsed = JSON.parse(
        outputs.outputs.find((entry) => entry.callId === callId)?.output ??
          "{}",
      ) as {
        untrustedToolResult?: {
          results?: readonly {
            matches?: readonly { companyId: number; name: string }[];
          }[];
        };
      };
      const match =
        parsed.untrustedToolResult?.results?.[0]?.matches?.[0] ?? null;
      return Object.freeze({
        assumptions: Object.freeze([]),
        inputTokenCount: 0,
        outcome: "drafted" as const,
        outputTokenCount: 0,
        usage: syntheticModelUsage(0, 0),
        questions: null,
        reply:
          match === null
            ? "I could not find that company."
            : `I set up a search for people who worked at ${match.name}.`,
        spec: match === null ? null : resolvedSpec(match.companyId, match.name),
      }) satisfies SourcingChatAgentOutcome;
    }

    if (scenario === "previews") {
      if (request.tools === null) {
        return Object.freeze({
          errorCode: "configuration_unavailable" as const,
          outcome: "failed" as const,
          retryable: false,
        });
      }
      const callId = "fake-preview-call-1";
      const outputs = await request.tools.executeRound([
        Object.freeze({
          callId,
          name: "preview_people",
          rawArguments: JSON.stringify({ sample: 5, spec: previewedSpec }),
        }),
      ]);
      if (outputs.outcome === "stale") {
        return Object.freeze({
          errorCode: "provider_unavailable" as const,
          outcome: "failed" as const,
          retryable: true,
        });
      }
      const parsed = JSON.parse(
        outputs.outputs.find((entry) => entry.callId === callId)?.output ??
          "{}",
      ) as { untrustedToolResult?: { matchCount?: number | null } };
      const matchCount = parsed.untrustedToolResult?.matchCount ?? null;
      return Object.freeze({
        assumptions: Object.freeze([]),
        inputTokenCount: 0,
        outcome: "drafted" as const,
        outputTokenCount: 0,
        usage: syntheticModelUsage(0, 0),
        questions: null,
        reply:
          matchCount === null
            ? "I set up a search for founding account executives."
            : `I set up a search for founding account executives -- about ${String(matchCount)} people match.`,
        spec: previewedSpec,
      }) satisfies SourcingChatAgentOutcome;
    }

    if (scenario === "explores") {
      if (request.tools === null) {
        return Object.freeze({
          errorCode: "configuration_unavailable" as const,
          outcome: "failed" as const,
          retryable: false,
        });
      }
      const callId = "fake-explore-call-1";
      const outputs = await request.tools.executeRound([
        Object.freeze({
          callId,
          name: "explore_values",
          rawArguments: JSON.stringify({
            field: "current_title",
            query: "founding",
          }),
        }),
      ]);
      if (outputs.outcome === "stale") {
        return Object.freeze({
          errorCode: "provider_unavailable" as const,
          outcome: "failed" as const,
          retryable: true,
        });
      }
      const parsed = JSON.parse(
        outputs.outputs.find((entry) => entry.callId === callId)?.output ??
          "{}",
      ) as { untrustedToolResult?: { values?: readonly string[] } };
      const values = parsed.untrustedToolResult?.values ?? [];
      return Object.freeze({
        assumptions: Object.freeze([]),
        inputTokenCount: 0,
        outcome: "drafted" as const,
        outputTokenCount: 0,
        usage: syntheticModelUsage(0, 0),
        questions: null,
        reply:
          values.length === 0
            ? "I could not find a real title for that."
            : `I set up a search for these exact titles: ${values.join(", ")}.`,
        spec: values.length === 0 ? null : exploredSpec(values),
      }) satisfies SourcingChatAgentOutcome;
    }

    if (scenario === "finds_companies") {
      if (request.tools === null) {
        return Object.freeze({
          errorCode: "configuration_unavailable" as const,
          outcome: "failed" as const,
          retryable: false,
        });
      }
      const callId = "fake-find-companies-call-1";
      const outputs = await request.tools.executeRound([
        Object.freeze({
          callId,
          name: "find_companies",
          rawArguments: JSON.stringify({
            filters: [
              {
                field: "headcount_growth_12m",
                max: null,
                min: "100",
                values: null,
              },
            ],
            limit: 10,
          }),
        }),
      ]);
      if (outputs.outcome === "stale") {
        return Object.freeze({
          errorCode: "provider_unavailable" as const,
          outcome: "failed" as const,
          retryable: true,
        });
      }
      const parsed = JSON.parse(
        outputs.outputs.find((entry) => entry.callId === callId)?.output ??
          "{}",
      ) as {
        untrustedToolResult?: {
          companies?: readonly { companyId: number; name: string }[];
        };
      };
      const companies = parsed.untrustedToolResult?.companies ?? [];
      return Object.freeze({
        assumptions: Object.freeze([
          "Defined high-growth as at least 100% year-over-year headcount growth.",
        ]),
        inputTokenCount: 0,
        outcome: "drafted" as const,
        outputTokenCount: 0,
        usage: syntheticModelUsage(0, 0),
        questions: null,
        reply:
          companies.length === 0
            ? "I could not find companies matching that."
            : `I found companies with at least 100% headcount growth: ${companies.map((company) => company.name).join(", ")}.`,
        spec: companies.length === 0 ? null : foundCompaniesSpec(companies),
      }) satisfies SourcingChatAgentOutcome;
    }

    if (scenario === "searches_web") {
      if (request.tools === null || request.tools.hostedWebSearch === null) {
        return Object.freeze({
          errorCode: "configuration_unavailable" as const,
          outcome: "failed" as const,
          retryable: false,
        });
      }
      const hostedResult = await request.tools.recordHostedRound({
        sources: Object.freeze([
          Object.freeze({
            title: "YC W21 batch",
            url: "https://www.ycombinator.com/companies?batch=W21",
          }),
        ]),
        webSearchCalls: 1,
      });
      if (hostedResult.outcome === "stale") {
        return Object.freeze({
          errorCode: "provider_unavailable" as const,
          outcome: "failed" as const,
          retryable: true,
        });
      }
      const callId = "fake-searches-web-resolve-call-1";
      const outputs = await request.tools.executeRound([
        Object.freeze({
          callId,
          name: "resolve",
          rawArguments: JSON.stringify({
            kind: "company",
            queries: ["Mercury"],
          }),
        }),
      ]);
      if (outputs.outcome === "stale") {
        return Object.freeze({
          errorCode: "provider_unavailable" as const,
          outcome: "failed" as const,
          retryable: true,
        });
      }
      const parsed = JSON.parse(
        outputs.outputs.find((entry) => entry.callId === callId)?.output ??
          "{}",
      ) as {
        untrustedToolResult?: {
          results?: readonly {
            matches?: readonly { companyId: number; name: string }[];
          }[];
        };
      };
      const match =
        parsed.untrustedToolResult?.results?.[0]?.matches?.[0] ?? null;
      return Object.freeze({
        assumptions: Object.freeze([
          "Searched the web for the YC W21 batch, then resolved the named company.",
        ]),
        inputTokenCount: 0,
        outcome: "drafted" as const,
        outputTokenCount: 0,
        usage: syntheticModelUsage(0, 0),
        questions: null,
        reply:
          match === null
            ? "I could not find that company."
            : `I searched the web for the YC W21 batch and resolved ${match.name}.`,
        spec: match === null ? null : resolvedSpec(match.companyId, match.name),
      }) satisfies SourcingChatAgentOutcome;
    }

    return Object.freeze({
      assumptions:
        scenario === "question"
          ? Object.freeze(["The request did not say full-time or contract."])
          : Object.freeze([]),
      inputTokenCount: 0,
      outcome: "drafted" as const,
      outputTokenCount: 0,
      usage: syntheticModelUsage(0, 0),
      questions: null,
      reply:
        scenario === "question"
          ? "Should this include contractors, or full-time only?"
          : "A fake agent answered this turn.",
      spec: output(scenario),
    }) satisfies SourcingChatAgentOutcome;
  };
}
