import {
  marketNewsFunctionKeys,
  marketNewsResearchDetails,
  marketNewsResearchKinds,
} from "@provena/domain";
import { z } from "zod";

/**
 * PRO-656. What the market news research may return: dated events about companies, each with
 * the kind of event, the company it is about, the day it happened or was announced, the address
 * of a search result that reports it and a closed detail. The model never writes a person's
 * name, an article title, a quote or a summary, and never sets a strength: code maps the pair of
 * kind and detail to one (`marketNewsDetailStrengths` in `@provena/domain`). PRO-756 (prompt
 * version 2) adds `function`: the function a new head of a function leads, a closed list, and
 * null for every other event.
 *
 * The answer is read event by event. This schema is strict about keys, arrays and types, so an
 * answer that is not JSON of this shape is invalid as a whole, and lenient about the strings in
 * it, so an event whose kind is unknown, whose date is not a day or whose address is unusable is
 * dropped and counted by `groundMarketNewsEvents` while the other events of a paid answer stand.
 */

export const marketNewsResearchLimits = Object.freeze({
  domainLength: 253,
  eventsMaximum: 20,
  nameLength: 200,
  urlLength: 2_048,
});

const limits = marketNewsResearchLimits;

/** The shape of the days the schema asks for. Code still checks that the day exists. */
export const marketNewsResearchDatePattern = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u;

const eventSchema = z
  .object({
    company: z
      .object({ domain: z.string().nullable(), name: z.string() })
      .strict(),
    detail: z.string(),
    function: z.string().nullable(),
    kind: z.string(),
    occurredOn: z.string().nullable(),
    sourceUrl: z.string(),
  })
  .strict();

export const marketNewsResearchOutputSchema = z
  .object({ events: z.array(eventSchema).max(limits.eventsMaximum) })
  .strict();

export type MarketNewsResearchOutput = z.infer<
  typeof marketNewsResearchOutputSchema
>;

/**
 * JSON Schema persisted with prompt version 2 and sent unchanged to OpenAI in strict mode: every
 * key is required, nothing else is allowed, and a nullable day is `anyOf` a pattern string and
 * null. The zod schema above stays authoritative for what the provider returns.
 */
export const marketNewsResearchJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    events: {
      items: {
        additionalProperties: false,
        properties: {
          company: {
            additionalProperties: false,
            properties: {
              domain: {
                maxLength: limits.domainLength,
                minLength: 1,
                type: ["string", "null"],
              },
              name: {
                maxLength: limits.nameLength,
                minLength: 1,
                type: "string",
              },
            },
            required: ["name", "domain"],
            type: "object",
          },
          detail: { enum: [...marketNewsResearchDetails], type: "string" },
          function: {
            anyOf: [
              { enum: [...marketNewsFunctionKeys], type: "string" },
              { type: "null" },
            ],
          },
          kind: { enum: [...marketNewsResearchKinds], type: "string" },
          occurredOn: {
            anyOf: [
              {
                pattern: marketNewsResearchDatePattern.source,
                type: "string",
              },
              { type: "null" },
            ],
          },
          sourceUrl: {
            maxLength: limits.urlLength,
            minLength: 1,
            type: "string",
          },
        },
        required: [
          "kind",
          "company",
          "occurredOn",
          "sourceUrl",
          "detail",
          "function",
        ],
        type: "object",
      },
      maxItems: limits.eventsMaximum,
      type: "array",
    },
  },
  required: ["events"],
  type: "object",
} as const);

/**
 * What the request builder gives the adapter: the days the research covers and one subject. The
 * industry label and the company's name and domain are untrusted quoted data once they reach the
 * model, and nothing else about a company is sent.
 */
export type MarketNewsResearchInput = Readonly<{
  researchWindow: Readonly<{ from: string; to: string }>;
  subject:
    | Readonly<{ industry: string; scope: "industry" }>
    | Readonly<{
        company: Readonly<{ domain: string | null; name: string }>;
        scope: "company";
      }>;
}>;
