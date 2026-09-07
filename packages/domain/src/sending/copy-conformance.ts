import type { CampaignBodyModel } from "../campaign-copy/body.ts";

/** Synthetic vectors shared by the application, real sanitizer and web preview executors. */
export const sendingCopyConformanceContext = Object.freeze({
  firstName: "Priya",
  lastName: "Nair",
  title: "Talent Partner",
  companyName: "Warp & Co",
  roleTitle: "Senior SDR",
});

export type SendingCopyConformanceCase = Readonly<{
  name: string;
  source: string;
  model: CampaignBodyModel;
  providerBodyWithoutClosing: string;
  previewText: string;
}>;

export const sendingCopyConformanceCases: readonly SendingCopyConformanceCase[] =
  Object.freeze([
    Object.freeze({
      name: "all five registered variables in paragraph text",
      source:
        "<p>Hi {first_name}, {sender_first_name} here, {sender_title} at {company_name}, about {role_title}.</p>",
      model: Object.freeze([
        {
          kind: "paragraph" as const,
          children: Object.freeze([
            {
              kind: "text" as const,
              text: "Hi {first_name}, {sender_first_name} here, {sender_title} at {company_name}, about {role_title}.",
            },
          ]),
        },
      ]),
      providerBodyWithoutClosing:
        "<p>Hi {{firstName}}, Priya here, Talent Partner at Warp &amp; Co, about Senior SDR.</p>",
      previewText:
        "Hi Sample, Priya here, Talent Partner at Warp & Co, about Senior SDR.",
    }),
    Object.freeze({
      name: "resolved link text with the exact authored HTTPS target",
      source:
        '<p><a href="https://warp.example/roles?team=one&amp;from=copy">{role_title} &amp; {first_name}</a></p>',
      model: Object.freeze([
        {
          kind: "paragraph" as const,
          children: Object.freeze([
            {
              kind: "link" as const,
              href: "https://warp.example/roles?team=one&from=copy",
              children: Object.freeze([
                { kind: "text" as const, text: "{role_title} & {first_name}" },
              ]),
            },
          ]),
        },
      ]),
      providerBodyWithoutClosing:
        '<p><a href="https://warp.example/roles?team=one&amp;from=copy">Senior SDR &amp; {{firstName}}</a></p>',
      previewText: "Senior SDR & Sample",
    }),
    Object.freeze({
      name: "list items, breaks and escaped company facts",
      source:
        "<ul><li>{company_name}<br />One &amp; two</li><li>{sender_title}</li></ul>",
      model: Object.freeze([
        {
          kind: "list" as const,
          items: Object.freeze([
            {
              children: Object.freeze([
                { kind: "text" as const, text: "{company_name}" },
                { kind: "break" as const },
                { kind: "text" as const, text: "One & two" },
              ]),
            },
            {
              children: Object.freeze([
                { kind: "text" as const, text: "{sender_title}" },
              ]),
            },
          ]),
        },
      ]),
      providerBodyWithoutClosing:
        "<ul><li>Warp &amp; Co<br />One &amp; two</li><li>Talent Partner</li></ul>",
      previewText: "Warp & CoOne & twoTalent Partner",
    }),
  ]);
