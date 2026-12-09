import { z } from "zod";

import { candidateCompensationSchema } from "./compensation.ts";

export const candidateCompensationModelOutputSchema = z.strictObject({
  estimate: candidateCompensationSchema.nullable(),
});

const range = {
  additionalProperties: false,
  properties: {
    min: { type: "integer", minimum: 0, maximum: 100_000_000 },
    max: { type: "integer", minimum: 0, maximum: 100_000_000 },
  },
  required: ["min", "max"],
  type: "object",
} as const;

const component = {
  anyOf: [
    {
      additionalProperties: false,
      properties: {
        status: { type: "string", enum: ["estimated"] },
        range,
        confidence: { type: "integer", enum: [1, 2, 3, 4, 5] },
        confidenceReason: {
          type: "string",
          enum: [
            "role_and_market_clear",
            "limited_history",
            "role_scope_unclear",
            "location_unknown",
            "component_assumptions",
          ],
        },
      },
      required: ["status", "range", "confidence", "confidenceReason"],
      type: "object",
    },
    {
      additionalProperties: false,
      properties: {
        status: { type: "string", enum: ["unavailable"] },
        reason: {
          type: "string",
          enum: [
            "current_role_unknown",
            "insufficient_information",
            "currency_unknown",
            "component_unknown",
          ],
        },
      },
      required: ["status", "reason"],
      type: "object",
    },
  ],
} as const;

/** The runtime schema also verifies intervals, total arithmetic and confidence ordering. */
export const candidateCompensationModelOutputJsonSchema = {
  additionalProperties: false,
  properties: {
    estimate: {
      anyOf: [
        { type: "null" },
        {
          additionalProperties: false,
          properties: {
            schemaVersion: { type: "integer", enum: [1] },
            currency: { type: "string", pattern: "^[A-Z]{3}$" },
            currentRole: {
              additionalProperties: false,
              properties: {
                employer: { type: "string", minLength: 1, maxLength: 300 },
                title: { type: "string", minLength: 1, maxLength: 300 },
              },
              required: ["employer", "title"],
              type: "object",
            },
            base: component,
            bonus: component,
            equity: component,
            total: component,
          },
          required: [
            "schemaVersion",
            "currency",
            "currentRole",
            "base",
            "bonus",
            "equity",
            "total",
          ],
          type: "object",
        },
      ],
    },
  },
  required: ["estimate"],
  type: "object",
} as const;
