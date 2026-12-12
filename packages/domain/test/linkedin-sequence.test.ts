import { describe, expect, it } from "vitest";
import {
  renderLinkedInSequenceCopy,
  validateLinkedInSequenceCopy,
  type LinkedInSequenceCopy,
} from "../src/linkedin-sequence.ts";

const copy: LinkedInSequenceCopy = {
  connectionNote: "Hi {first_name}, I'm {sender_first_name}.",
  recruitingMessage:
    "As {sender_title} at {company_name}, let's discuss {role_title}.",
};
const values = {
  "{company_name}": "Example",
  "{first_name}": "Sam",
  "{role_title}": "Engineer",
  "{sender_first_name}": "Alex",
  "{sender_title}": "CTO",
};

describe("LinkedIn sequence copy", () => {
  it("renders all five shared variables", () => {
    expect(renderLinkedInSequenceCopy(copy, values)).toEqual({
      copy: {
        connectionNote: "Hi Sam, I'm Alex.",
        recruitingMessage: "As CTO at Example, let's discuss Engineer.",
      },
      ok: true,
    });
  });

  it("requires only referenced values", () => {
    expect(
      renderLinkedInSequenceCopy(
        { connectionNote: "Hello", recruitingMessage: "Interested?" },
        {},
      ),
    ).toMatchObject({ ok: true });
    expect(renderLinkedInSequenceCopy(copy, {})).toMatchObject({
      ok: false,
      refusals: expect.arrayContaining([
        {
          code: "variable_missing",
          field: "connectionNote",
          token: "{first_name}",
        },
      ]),
    });
  });

  it.each(["{sender_name}", "{{first_name}}", "{first_name", "first_name}"])(
    "refuses an unsupported or malformed token %s",
    (connectionNote) => {
      expect(
        validateLinkedInSequenceCopy({ ...copy, connectionNote }),
      ).not.toEqual([]);
    },
  );

  it("rejects blank fields and markup without changing reviewed content", () => {
    expect(
      validateLinkedInSequenceCopy({
        connectionNote: " \n ",
        recruitingMessage: "<p>Hello</p>",
      }),
    ).toEqual([
      { code: "empty", field: "connectionNote" },
      { code: "markup_refused", field: "recruitingMessage" },
    ]);
  });

  it("measures draft limits in UTF-16 units", () => {
    const valid = {
      connectionNote: "😀".repeat(150),
      recruitingMessage: "a".repeat(8_000),
    };
    expect(validateLinkedInSequenceCopy(valid)).toEqual([]);
    expect(
      validateLinkedInSequenceCopy({
        connectionNote: `${valid.connectionNote}a`,
        recruitingMessage: `${valid.recruitingMessage}a`,
      }),
    ).toEqual([
      {
        characterCount: 301,
        code: "too_long",
        field: "connectionNote",
        maximumCharacters: 300,
      },
      {
        characterCount: 8_001,
        code: "too_long",
        field: "recruitingMessage",
        maximumCharacters: 8_000,
      },
    ]);
  });

  it("validates expanded lengths without truncating or changing templates", () => {
    expect(
      renderLinkedInSequenceCopy(copy, {
        ...values,
        "{first_name}": "x".repeat(300),
      }),
    ).toMatchObject({
      ok: false,
      refusals: expect.arrayContaining([
        expect.objectContaining({ code: "too_long", field: "connectionNote" }),
      ]),
    });
    expect(copy.connectionNote).toBe(
      "Hi {first_name}, I'm {sender_first_name}.",
    );
  });

  it("preserves literal replacement metacharacters", () => {
    expect(
      renderLinkedInSequenceCopy(copy, { ...values, "{first_name}": "$&" }),
    ).toMatchObject({
      copy: { connectionNote: "Hi $&, I'm Alex." },
      ok: true,
    });
  });

  it.each([null, "", " \n"])(
    "refuses a missing referenced value %s",
    (value) => {
      expect(
        renderLinkedInSequenceCopy(copy, { ...values, "{first_name}": value }),
      ).toMatchObject({
        ok: false,
        refusals: expect.arrayContaining([
          {
            code: "variable_missing",
            field: "connectionNote",
            token: "{first_name}",
          },
        ]),
      });
    },
  );

  it.each(["{company_name}", "<b>Sam</b>"])(
    "rejects unsafe merge input %s",
    (value) => {
      expect(
        renderLinkedInSequenceCopy(copy, { ...values, "{first_name}": value }),
      ).toMatchObject({
        ok: false,
        refusals: expect.arrayContaining([
          {
            code: "variable_invalid",
            field: "connectionNote",
            token: "{first_name}",
          },
        ]),
      });
    },
  );
});
