import type {
  CampaignCopyDraftFailureCode,
  CampaignCopyDraftOutcome,
  CampaignCopyDrafterPort,
} from "@provena/application";
import { syntheticModelUsage } from "./model-usage.ts";

/**
 * What the fake drafter returns, named by what the copy does rather than by
 * which field carries it.
 *
 * The failure scenario is an object so any error code reaches its state through
 * one path, and every grounded/ungrounded content scenario exists so a test can
 * reach a named refusal without hand-writing HTML that happens to trip it.
 */
export type CampaignCopyFakeScenario =
  /** Two grounded steps, the shape a first draft is expected to produce. */
  | "grounded"
  /** Three grounded steps, for a sequence with a second follow-up. */
  | "grounded_three_step"
  /** A link to a host neither the job description nor the Company carries. */
  | "invented_link"
  /** A salary figure, which no sequence may state. */
  | "compensation"
  /** A claim to have seen the recipient, which nothing has. */
  | "recipient_knowledge"
  /** A proper noun the sources lack: recorded, never refused. */
  | "unverified_span"
  /** A `<div>` and an `http:` link, so the shared policy refuses the body. */
  | "policy_refused"
  /** Well-formed JSON that the output schema rejects. */
  | "schema_violation"
  | Readonly<{
      errorCode: CampaignCopyDraftFailureCode;
      kind: "failure";
      retryable: boolean;
    }>;

const groundedBody =
  "<p>Warp is hiring a Staff Platform Engineer. The team owns the build" +
  ' system end to end.</p><p><a href="https://warp.example/careers">The' +
  " full brief</a> has the detail.</p>";

const followUpBody =
  "<p>Adding one line: the role reports into engineering leadership and" +
  " the scope is the whole toolchain.</p>";

const closingBody =
  "<p>Closing the loop here. Happy to leave it if the timing is wrong.</p>";

function step(dayOffset: number, subject: string | null, body: string) {
  return Object.freeze({
    body_html: body,
    day_offset: dayOffset,
    subject,
  });
}

function output(
  scenario: Exclude<CampaignCopyFakeScenario, { kind: "failure" }>,
): unknown {
  switch (scenario) {
    case "grounded":
      return Object.freeze({
        steps: Object.freeze([
          step(0, "Staff Platform Engineer at Warp", groundedBody),
          step(3, null, followUpBody),
        ]),
      });
    case "grounded_three_step":
      return Object.freeze({
        steps: Object.freeze([
          step(0, "Staff Platform Engineer at Warp", groundedBody),
          step(3, null, followUpBody),
          step(7, null, closingBody),
        ]),
      });
    case "invented_link":
      return Object.freeze({
        steps: Object.freeze([
          step(
            0,
            "Staff Platform Engineer at Warp",
            '<p>Details are <a href="https://unconsulted.example/role">here</a>.</p>',
          ),
          step(3, null, followUpBody),
        ]),
      });
    case "compensation":
      return Object.freeze({
        steps: Object.freeze([
          step(
            0,
            "Staff Platform Engineer at Warp",
            "<p>The band for this one is $220,000 base.</p>",
          ),
          step(3, null, followUpBody),
        ]),
      });
    case "recipient_knowledge":
      return Object.freeze({
        steps: Object.freeze([
          step(
            0,
            "Staff Platform Engineer at Warp",
            "<p>I saw your work at another company and thought of this.</p>",
          ),
          step(3, null, followUpBody),
        ]),
      });
    case "unverified_span":
      return Object.freeze({
        steps: Object.freeze([
          step(
            0,
            "Staff Platform Engineer at Warp",
            "<p>The team is backed by Synthetic Ventures and has 40 engineers.</p>",
          ),
          step(3, null, followUpBody),
        ]),
      });
    case "policy_refused":
      return Object.freeze({
        steps: Object.freeze([
          step(
            0,
            "Staff Platform Engineer at Warp",
            '<div>Read <a href="http://warp.example/careers">this</a>.</div>',
          ),
          step(3, null, followUpBody),
        ]),
      });
    case "schema_violation":
      return Object.freeze({
        steps: Object.freeze([
          step(0, "Only one step, which the schema forbids", groundedBody),
        ]),
      });
  }
}

/** Deterministic fake used only through explicit test composition. */
export class FakeCampaignCopyDrafter implements CampaignCopyDrafterPort {
  readonly requests: Parameters<CampaignCopyDrafterPort["draft"]>[0][] = [];
  #scenario: CampaignCopyFakeScenario;

  constructor(scenario: CampaignCopyFakeScenario = "grounded") {
    this.#scenario = scenario;
  }

  setScenario(scenario: CampaignCopyFakeScenario): void {
    this.#scenario = scenario;
  }

  draft: CampaignCopyDrafterPort["draft"] = async (request) => {
    this.requests.push(request);
    const scenario = this.#scenario;
    if (typeof scenario === "object") {
      return Object.freeze({
        errorCode: scenario.errorCode,
        outcome: "failed" as const,
        retryable: scenario.retryable,
      });
    }

    return Object.freeze({
      inputTokenCount: 24,
      outcome: "succeeded" as const,
      output: output(scenario),
      outputTokenCount: 61,
      usage: syntheticModelUsage(24, 61),
    }) satisfies CampaignCopyDraftOutcome;
  };
}
