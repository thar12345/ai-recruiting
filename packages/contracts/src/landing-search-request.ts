import { z } from "zod";

const line = (maximum: number) =>
  z
    .string()
    .trim()
    .max(maximum)
    .refine((value) => !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value));
const requiredLine = (maximum: number) =>
  line(maximum).refine((value) => value.length > 0);

export const landingSearchRequestSchema = z.strictObject({
  name: requiredLine(100),
  email: z
    .email()
    .max(254)
    .transform((value) => value.toLowerCase()),
  company: requiredLine(120),
  website: line(250).refine((value) => {
    if (value === "") return true;
    const url = URL.parse(value);
    return (
      url !== null &&
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.username === "" &&
      url.password === ""
    );
  }),
  role: requiredLine(120),
  stage: z.enum(["Pre-seed / Seed", "Series A", "Series B", "Series C+"]),
  timing: z.enum(["As soon as possible", "In 1–3 months", "In 3+ months"]),
  location: line(120),
  notes: z
    .string()
    .trim()
    .max(800)
    .refine((value) => !value.includes("\u0000")),
});

export const landingSearchSubmissionSchema = z.strictObject({
  requestId: z.uuidv4(),
  request: landingSearchRequestSchema,
});

export type LandingSearchRequest = z.infer<typeof landingSearchRequestSchema>;
