import { z } from "zod";

const line = (maximum: number) =>
  z
    .string()
    .trim()
    .max(maximum)
    .refine((value) => !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value));
const requiredLine = (maximum: number) =>
  line(maximum).refine((value) => value.length > 0);

const searchBriefSchema = z.strictObject({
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

const waitlistSignupSchema = z
  .strictObject({
    name: searchBriefSchema.shape.name.optional(),
    email: searchBriefSchema.shape.email,
    website: searchBriefSchema.shape.website
      .refine(
        (value) =>
          value === "" ||
          (!value.includes("\\") &&
            /^https?:\/\/(?:\[[\da-f:.]+\]|[^@/:?#\s]+)(?::\d{1,5})?(?:[/?#].*)?$/i.test(
              value,
            )),
      )
      .optional(),
  })
  .transform(({ website, ...contact }) => ({
    ...contact,
    ...(website ? { website } : {}),
  }));

export const landingSearchRequestSchema = z.union([
  waitlistSignupSchema,
  searchBriefSchema,
]);

export const landingSearchSubmissionSchema = z.strictObject({
  requestId: z.uuidv4(),
  request: landingSearchRequestSchema,
});

export type LandingSearchRequest = z.infer<typeof landingSearchRequestSchema>;
