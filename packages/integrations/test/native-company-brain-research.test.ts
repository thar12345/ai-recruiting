import { companyBrainResearchSectionNames } from "@provena/contracts";
import {
  companyBrainSections,
  groundCompanyBrainResearch,
} from "@provena/domain";
import { describe, expect, it } from "vitest";

import { parseNativeCompanyBrainResearch } from "../src/company-brain/native-company-brain-research.js";

// Synthetic native citation structure, modelled on documented Responses metadata.
const url = "https://northstar.example/about";
const marker = `([source](${url}))`;
function document(
  body = `- Builds workflow tools. ${marker}`,
  section = "what_they_do",
) {
  return companyBrainResearchSectionNames
    .map((key) => `## ${key}\n${key === section ? body : "Unknown"}`)
    .join("\n\n");
}
function annotation(
  text: string,
  citation = marker,
  overrides: Record<string, unknown> = {},
) {
  const start = text.indexOf(citation);
  return {
    type: "url_citation",
    url,
    title: "Synthetic source",
    start_index: start,
    end_index: start + citation.length,
    ...overrides,
  };
}
function part(text: string, annotations: unknown[] = [annotation(text)]) {
  return { type: "output_text", text, annotations };
}
function message(content: unknown[]) {
  return { type: "message", role: "assistant", status: "completed", content };
}
function response(
  text = document(),
  annotations: unknown[] = [annotation(text)],
  extra: Record<string, unknown> = {},
) {
  return {
    status: "completed",
    error: null,
    incomplete_details: null,
    output: [
      {
        type: "web_search_call",
        status: "completed",
        action: { type: "search", sources: [] },
      },
      message([part(text, annotations)]),
    ],
    ...extra,
  };
}

describe("native Company Brain section projection", () => {
  it("uses native metadata URLs and removes only the rendered citation span", () => {
    const parsed = parseNativeCompanyBrainResearch(response());
    expect(parsed).toMatchObject({
      ok: true,
      output: {
        what_they_do: {
          coverage: "supported",
          items: [{ text: "Builds workflow tools.", source_urls: [url] }],
        },
        founders_and_team: { coverage: "unknown", items: [] },
      },
      consultedSources: [{ title: "Synthetic source", url }],
    });
  });

  it("retains a trimmed provider title for the existing source display", () => {
    const text = document();
    expect(
      parseNativeCompanyBrainResearch(
        response(text, [
          annotation(text, marker, { title: "  Synthetic source title  " }),
        ]),
      ),
    ).toMatchObject({
      ok: true,
      consultedSources: [{ title: "Synthetic source title", url }],
    });
  });

  it.each(["", " \t\n ", "x".repeat(301), "🚀".repeat(301), "ﬃ".repeat(101)])(
    "keeps valid citations with blank or overlong titles using the existing fallback %#",
    (title) => {
      const text = document();
      expect(
        parseNativeCompanyBrainResearch(
          response(text, [annotation(text, marker, { title })]),
        ),
      ).toMatchObject({ ok: true, consultedSources: [{ title: null, url }] });
    },
  );

  it("measures the title limit in Unicode characters", () => {
    const text = document();
    const title = "🚀".repeat(300);
    expect(
      parseNativeCompanyBrainResearch(
        response(text, [annotation(text, marker, { title })]),
      ),
    ).toMatchObject({ ok: true, consultedSources: [{ title, url }] });
  });

  it("keeps the first useful provider title across canonical duplicates and later fallbacks", () => {
    const text = document();
    const parsed = parseNativeCompanyBrainResearch(
      response(text, [
        annotation(text, marker, {
          title: " ",
          url: "https://NORTHSTAR.EXAMPLE:443/about",
        }),
        annotation(text, marker, { title: "  First useful title  " }),
        annotation(text, marker, { title: "Later alternative title" }),
        annotation(text, marker, { title: "" }),
      ]),
    );
    expect(parsed).toMatchObject({
      ok: true,
      consultedSources: [{ title: "First useful title", url }],
      output: { what_they_do: { items: [{ source_urls: [url] }] } },
    });
    if (!parsed.ok) return;
    expect(
      groundCompanyBrainResearch(
        parsed.output,
        parsed.consultedSources,
        companyBrainSections,
      ),
    ).toMatchObject({ ok: true });
  });

  it("preserves Unicode, adjacent punctuation, and multiple source URLs on one citation span", () => {
    const text = document(
      `- 🚀 Builds café tools${marker}, with clear ownership.`,
    );
    const parsed = parseNativeCompanyBrainResearch(
      response(text, [
        annotation(text),
        annotation(text, marker, {
          url: "https://northstar.example/engineering",
        }),
      ]),
    );
    expect(parsed).toMatchObject({
      ok: true,
      output: {
        what_they_do: {
          items: [
            {
              text: "🚀 Builds café tools, with clear ownership.",
              source_urls: [url, "https://northstar.example/engineering"],
            },
          ],
        },
      },
    });
  });

  it("accepts wrapped flat bullets without losing their citation association", () => {
    const text = document(
      `- Builds workflow tools\nfor accounting teams. ${marker}`,
    );
    expect(parseNativeCompanyBrainResearch(response(text))).toMatchObject({
      ok: true,
      output: {
        what_they_do: {
          items: [{ text: "Builds workflow tools for accounting teams." }],
        },
      },
    });
  });

  it("keeps each text part's annotation offsets local when joining messages", () => {
    const first = `## what_they_do\n- 🚀 Builds workflow tools. ${marker}`;
    const second = companyBrainResearchSectionNames
      .slice(1)
      .map((key) => `## ${key}\nUnknown`)
      .join("\n\n");
    const parsed = parseNativeCompanyBrainResearch(
      response("", [], {
        output: [
          {
            type: "web_search_call",
            status: "completed",
            action: { type: "search" },
          },
          message([part(first, [annotation(first)])]),
          message([part(second, [])]),
        ],
      }),
    );
    expect(parsed).toMatchObject({
      ok: true,
      output: {
        what_they_do: { items: [{ text: "🚀 Builds workflow tools." }] },
      },
    });
  });

  it("accepts honest unknown coverage with a completed empty search", () => {
    const text = companyBrainResearchSectionNames
      .map((key) => `## ${key}\nUnknown`)
      .join("\n\n");
    expect(parseNativeCompanyBrainResearch(response(text, []))).toMatchObject({
      ok: true,
      consultedSources: [],
    });
  });

  it.each([
    document().replace("## founders_and_team\nUnknown", ""),
    document() + "\n## what_they_do\nUnknown",
    document().replace("## competitors", "## unknown_section"),
    document().replace("## what_they_do", "# what_they_do"),
    document(`Unknown\n- A claim. ${marker}`),
    document(`- Claim. ${marker}\nUnknown`),
    document(`- Claim. ${marker}\n  - Nested claim.`),
    document(`- ${"x".repeat(1_501)} ${marker}`),
  ])(
    "rejects malformed or overlong section content %# without truncation",
    (text) => {
      expect(parseNativeCompanyBrainResearch(response(text))).toMatchObject({
        ok: false,
      });
    },
  );

  it("rejects more than ten bullets and duplicate bullets", () => {
    for (const count of [2, 11]) {
      const text = document(
        Array.from(
          { length: count },
          (_, index) =>
            `- ${count === 2 ? "Same" : `Claim ${index}`} ${marker}`,
        ).join("\n"),
      );
      const annotations = [
        ...text.matchAll(
          /\(\[source\]\(https:\/\/northstar\.example\/about\)\)/gu,
        ),
      ].map((match) => ({
        ...annotation(text),
        start_index: match.index,
        end_index: match.index + marker.length,
      }));
      expect(
        parseNativeCompanyBrainResearch(response(text, annotations)),
      ).toMatchObject({ ok: false, errorCode: "company_brain_output_invalid" });
    }
  });

  it.each([
    { url: "https://127.0.0.1/private" },
    { url: "javascript:alert(1)" },
    { url: 4 },
    { title: null },
    { start_index: -1 },
    { start_index: 0.5 },
    { end_index: Number.MAX_SAFE_INTEGER },
    { end_index: 0 },
  ])("rejects malformed native citation metadata %#", (change) => {
    const text = document();
    expect(
      parseNativeCompanyBrainResearch(
        response(text, [annotation(text, marker, change)]),
      ),
    ).toMatchObject({ ok: false, errorCode: "company_brain_sources_invalid" });
  });

  it("never accepts model-written links or invented citation tokens without native annotations", () => {
    expect(
      parseNativeCompanyBrainResearch(response(document(), [])),
    ).toMatchObject({ ok: false, errorCode: "company_brain_sources_invalid" });
  });

  it("refuses handwritten URLs even when the bullet also has a genuine citation", () => {
    const text = document(
      `- Claim from https://invented.example/claim. ${marker}`,
    );
    expect(parseNativeCompanyBrainResearch(response(text))).toMatchObject({
      ok: false,
      errorCode: "company_brain_sources_invalid",
    });
  });

  it("rejects overlapping citation ranges instead of guessing which text to remove", () => {
    const text = document();
    const outer = annotation(text);
    const inner = {
      ...outer,
      start_index: outer.start_index + 1,
      end_index: outer.end_index - 1,
    };
    expect(
      parseNativeCompanyBrainResearch(response(text, [outer, inner])),
    ).toMatchObject({ ok: false, errorCode: "company_brain_sources_invalid" });
  });

  it("rejects more than five distinct citation URLs for a bullet", () => {
    const text = document();
    const annotations = Array.from({ length: 6 }, (_, index) =>
      annotation(text, marker, {
        url: `https://northstar.example/source-${index}`,
      }),
    );
    expect(
      parseNativeCompanyBrainResearch(response(text, annotations)),
    ).toMatchObject({ ok: false, errorCode: "company_brain_output_invalid" });
  });

  it("validates citation offsets against each original content part", () => {
    const first = `## what_they_do\n- First claim. ${marker}`;
    const second =
      `## customers_and_business_model\n- 🚀 Second claim. ${marker}\n\n` +
      companyBrainResearchSectionNames
        .slice(2)
        .map((key) => `## ${key}\nUnknown`)
        .join("\n\n");
    const output = [
      {
        type: "web_search_call",
        status: "completed",
        action: { type: "search" },
      },
      message([
        part(first, [annotation(first)]),
        part(second, [annotation(second)]),
      ]),
    ];
    expect(
      parseNativeCompanyBrainResearch(response("", [], { output })),
    ).toMatchObject({
      ok: true,
      output: {
        what_they_do: { items: [{ text: "First claim." }] },
        customers_and_business_model: { items: [{ text: "🚀 Second claim." }] },
      },
    });
    expect(
      parseNativeCompanyBrainResearch(
        response("", [], {
          output: [
            output[0],
            message([
              part(first, [annotation(first)]),
              part(second, [
                annotation(second, marker, {
                  start_index: first.length + second.indexOf(marker),
                  end_index:
                    first.length + second.indexOf(marker) + marker.length,
                }),
              ]),
            ]),
          ],
        }),
      ),
    ).toMatchObject({ ok: false, errorCode: "company_brain_sources_invalid" });
  });

  it("does not borrow a neighboring bullet's citation", () => {
    const text = document(`- Uncited claim.\n- Cited claim. ${marker}`);
    expect(parseNativeCompanyBrainResearch(response(text))).toMatchObject({
      ok: false,
      errorCode: "company_brain_sources_invalid",
    });
  });

  it("rejects citation spans crossing bullet boundaries or covering substantive claim text", () => {
    const text = document(`- First claim.\n- Second claim. ${marker}`);
    expect(
      parseNativeCompanyBrainResearch(
        response(text, [
          annotation(text, marker, {
            start_index: text.indexOf("First"),
            end_index: text.indexOf(marker) + marker.length,
          }),
        ]),
      ),
    ).toMatchObject({ ok: false, errorCode: "company_brain_sources_invalid" });
  });

  it("rejects misplaced citations in unknown sections and uncited extra text", () => {
    const text = document() + `\n${marker}`;
    expect(
      parseNativeCompanyBrainResearch(
        response(text, [
          annotation(text),
          annotation(text, marker, {
            start_index: text.lastIndexOf(marker),
            end_index: text.length,
          }),
        ]),
      ),
    ).toMatchObject({ ok: false });
  });

  it.each(["incomplete", "failed"])(
    "rejects an overall %s response",
    (status) => {
      expect(
        parseNativeCompanyBrainResearch(response(document(), [], { status })),
      ).toMatchObject({ ok: false });
    },
  );

  it.each(["open_page", "find_in_page"])(
    "accepts a completed %s partial refresh without another search",
    (type) => {
      const text = document();
      const parsed = parseNativeCompanyBrainResearch(
        response(text, [], {
          output: [
            {
              type: "web_search_call",
              status: "completed",
              action: { type, url, pattern: "workflow" },
            },
            message([part(text, [annotation(text)])]),
          ],
        }),
      );
      expect(parsed).toMatchObject({
        ok: true,
        consultedSources: [{ title: "Synthetic source", url }],
      });
      if (!parsed.ok) return;
      expect(
        groundCompanyBrainResearch(
          parsed.output,
          parsed.consultedSources,
          companyBrainSections,
        ),
      ).toMatchObject({ ok: true });
    },
  );

  it.each([
    { type: "open_page", url: "http://127.0.0.1/private" },
    { type: "find_in_page", url: "javascript:alert(1)" },
    { type: "open_page", url: null },
    { type: "find_in_page", url: 4 },
    { type: "unknown_action", url },
  ])(
    "does not treat an unsafe or unrecognized action as completed research %#",
    (action) => {
      const text = document();
      expect(
        parseNativeCompanyBrainResearch(
          response(text, [], {
            output: [
              { type: "web_search_call", status: "completed", action },
              message([part(text, [annotation(text)])]),
            ],
          }),
        ),
      ).toMatchObject({
        ok: false,
        errorCode: "company_brain_sources_invalid",
      });
    },
  );

  it("coalesces canonical-equivalent native URLs before validating and grounding the bullet", () => {
    const text = document();
    const parsed = parseNativeCompanyBrainResearch(
      response(text, [
        annotation(text, marker, {
          url: "https://NORTHSTAR.EXAMPLE:443/about",
        }),
        annotation(text),
      ]),
    );
    expect(parsed).toMatchObject({
      ok: true,
      output: { what_they_do: { items: [{ source_urls: [url] }] } },
      consultedSources: [{ title: "Synthetic source", url }],
    });
    if (!parsed.ok) return;
    expect(
      groundCompanyBrainResearch(
        parsed.output,
        parsed.consultedSources,
        companyBrainSections,
      ),
    ).toMatchObject({ ok: true });
  });

  it("requires completed messages and a completed recognized web action", () => {
    const text = document();
    for (const output of [
      [message([part(text, [annotation(text)])])],
      [
        {
          type: "web_search_call",
          status: "in_progress",
          action: { type: "search" },
        },
        message([part(text, [annotation(text)])]),
      ],
      [
        {
          type: "web_search_call",
          status: "completed",
          action: { type: "search" },
        },
        { ...message([part(text, [annotation(text)])]), status: "incomplete" },
      ],
    ])
      expect(
        parseNativeCompanyBrainResearch(response(text, [], { output })),
      ).toMatchObject({ ok: false });
  });
});
