import { describe, expect, it } from "vitest";

import {
  canonicalHeyReachExportRequestV1,
  checksumHeyReachExportRequestV1,
  heyReachCsvV1Columns,
  heyReachExportFileNameV1,
  parseHeyReachExportRequest,
  parseHeyReachExportScope,
  renderHeyReachCsvV1,
  type HeyReachCsvV1Row,
  type HeyReachExportRequest,
} from "../src/index.js";

const roleId = "11111111-1111-4111-8111-111111111111";
const batchId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const idempotencyKey = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("immutable export request identity", () => {
  it("accepts only the four exact scopes", () => {
    expect(parseHeyReachExportScope({ kind: "campaign" })).toEqual({
      kind: "campaign",
    });
    expect(
      parseHeyReachExportScope({
        batchId: batchId.toUpperCase(),
        kind: "batch",
      }),
    ).toEqual({ kind: "batch", batchId });
    expect(
      parseHeyReachExportScope({ kind: "member", membershipId: batchId }),
    ).toEqual({ kind: "member", membershipId: batchId });
    expect(
      parseHeyReachExportScope({
        kind: "export",
        exportId: batchId.toUpperCase(),
      }),
    ).toEqual({ kind: "export", exportId: batchId });
    for (const scope of [
      null,
      [],
      { kind: "all" },
      { kind: "export", exportId: "bad" },
      { kind: "export", exportId: batchId, batchId },
      { kind: "campaign", batchId },
      { kind: "member", batchId },
      { kind: "batch", batchId: "" },
      { kind: "batch", batchId, email: "synthetic@example.com" },
    ])
      expect(parseHeyReachExportScope(scope)).toBeNull();
  });

  it("pins role/scope/version independently of key, current membership set and artifact identity", async () => {
    const request: HeyReachExportRequest = {
      roleId,
      scope: { kind: "batch", batchId },
      idempotencyKey,
    };
    const canonical = `{"formatVersion":1,"roleId":"${roleId}","scope":{"batchId":"${batchId}","kind":"batch"}}`;
    expect(canonicalHeyReachExportRequestV1(request)).toBe(canonical);
    // Fixed SHA-256 vector computed independently from the literal UTF-8 bytes.
    expect(await checksumHeyReachExportRequestV1(request)).toBe(
      "b499ff4c382122651ae781f96872098d496fde8003bcad91567840ef61d709c2",
    );
    expect(
      await checksumHeyReachExportRequestV1({
        ...request,
        idempotencyKey: batchId,
      }),
    ).toBe(await checksumHeyReachExportRequestV1(request));
    for (const changed of [
      { ...request, roleId: batchId },
      { ...request, scope: { kind: "export", exportId: batchId } as const },
      { ...request, scope: { kind: "campaign" } as const },
      { ...request, scope: { kind: "member", membershipId: batchId } as const },
    ])
      expect(await checksumHeyReachExportRequestV1(changed)).not.toBe(
        await checksumHeyReachExportRequestV1(request),
      );
    expect(
      parseHeyReachExportRequest({ ...request, artifactId: batchId }),
    ).toBeNull();
    expect(parseHeyReachExportRequest({ ...request, members: [] })).toBeNull();
    expect(
      parseHeyReachExportRequest({ ...request, formatVersion: 2 }),
    ).toBeNull();
  });
});

// A separate reader validates record/cell boundaries rather than repeating renderer quoting decisions.
function readCsv(source: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let n = 0; n < source.length; n += 1) {
    const char = source[n];
    if (char === '"') {
      if (quoted && source[n + 1] === '"') {
        cell += '"';
        n += 1;
      } else quoted = !quoted;
    } else if (!quoted && char === ",") {
      row.push(cell);
      cell = "";
    } else if (!quoted && char === "\r" && source[n + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      n += 1;
    } else cell += char;
  }
  expect(quoted).toBe(false);
  expect(cell).toBe("");
  expect(row).toEqual([]);
  return rows;
}

describe("HeyReach CSV v1", () => {
  const base: HeyReachCsvV1Row = {
    firstName: "Synthetic",
    lastName: "Person",
    linkedinUrl: "linkedin.com/in/fixture-person",
    company: null,
    position: null,
    location: null,
  };

  it("uses exactly six ordered columns, CRLF, empty optionals and no BOM", () => {
    const csv = renderHeyReachCsvV1([base]);
    expect(csv).toBe(
      "first_name,last_name,linkedin_url,company,position,location\r\nSynthetic,Person,linkedin.com/in/fixture-person,,,\r\n",
    );
    expect(readCsv(csv)[0]).toEqual([...heyReachCsvV1Columns]);
    expect(renderHeyReachCsvV1([])).toBe(
      "first_name,last_name,linkedin_url,company,position,location\r\n",
    );
  });

  it("round-trips special cells and UTF-8 without changing any row boundary", () => {
    const cells = [
      "",
      "ordinary",
      ",",
      '"',
      "\r",
      "\n",
      "\r\n",
      'said "hello",\r\nagain',
      "Élodie 東京 🧪",
      "=literal",
      " padded ",
    ];
    for (const left of cells)
      for (const right of cells) {
        const rows = [
          {
            ...base,
            firstName: left,
            lastName: right,
            company: left,
            position: right,
            location: left,
          },
          base,
        ];
        const csv = renderHeyReachCsvV1(rows);
        const roundTrip = new TextDecoder().decode(
          new TextEncoder().encode(csv),
        );
        expect(roundTrip).toBe(csv);
        expect(readCsv(roundTrip)).toEqual([
          [...heyReachCsvV1Columns],
          [left, right, base.linkedinUrl, left, right, left],
          [base.firstName, base.lastName, base.linkedinUrl, "", "", ""],
        ]);
      }
  });

  it("rejects extra contact/provider fields rather than serializing them", () => {
    const unexpectedContact = { ...base, email: "synthetic@example.com" };
    expect(() => renderHeyReachCsvV1([unexpectedContact])).toThrow(
      "Invalid HeyReach CSV row",
    );
    expect(() => renderHeyReachCsvV1([{ ...base, linkedinUrl: "" }])).toThrow(
      "Invalid HeyReach CSV row",
    );
  });
});

describe("HeyReach export attachment name", () => {
  const createdAt = new Date("2026-09-07T11:32:53.000Z");

  it("slugs a stored Role title to dated lowercase ASCII", () => {
    expect(
      heyReachExportFileNameV1("Senior Engineer, Growth", createdAt),
    ).toEqual("heyreach-senior-engineer-growth-2026-09-07.csv");
    expect(heyReachExportFileNameV1("Ingénieur Séniör", createdAt)).toEqual(
      "heyreach-ingenieur-senior-2026-09-07.csv",
    );
  });

  it("cannot close the quoted filename or add a header through a title", () => {
    expect(heyReachExportFileNameV1('x"; injected=true', createdAt)).toEqual(
      "heyreach-x-injected-true-2026-09-07.csv",
    );
    for (const hostile of ['a"b', "a\r\nb", "a/../b", "a;b=c"])
      expect(heyReachExportFileNameV1(hostile, createdAt)).toMatch(
        /^heyreach-[a-z0-9-]*-2026-09-07\.csv$/u,
      );
  });

  it("falls back rather than emitting an empty or unbounded slug", () => {
    expect(heyReachExportFileNameV1("", createdAt)).toEqual(
      "heyreach-role-2026-09-07.csv",
    );
    expect(heyReachExportFileNameV1("!!!", createdAt)).toEqual(
      "heyreach-role-2026-09-07.csv",
    );
    expect(heyReachExportFileNameV1("a".repeat(200), createdAt)).toEqual(
      `heyreach-${"a".repeat(80)}-2026-09-07.csv`,
    );
  });
});

it("binds regeneration identity to the prior export", () => {
  expect(
    canonicalHeyReachExportRequestV1({
      roleId,
      idempotencyKey,
      scope: { kind: "export", exportId: batchId },
    }),
  ).toBe(
    `{"formatVersion":1,"roleId":"${roleId}","scope":{"exportId":"${batchId}","kind":"export"}}`,
  );
});
