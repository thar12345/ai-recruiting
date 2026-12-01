import { describe, expect, it } from "vitest";

import {
  consentRequesterHosts,
  normalizeClientContactName,
  normalizeClientContactTitle,
  normalizeCompanyName,
  normalizeCompanyPrimaryDomain,
  suggestedCompanyDomain,
} from "../src/index.js";

describe("client contact fields", () => {
  it("cleans one line the way the database stores it", () => {
    expect(normalizeClientContactName("  Pat   Contact\t")).toStrictEqual({
      ok: true,
      value: "Pat Contact",
    });
    expect(normalizeClientContactTitle("ＣＴＯ")).toStrictEqual({
      ok: true,
      value: "CTO",
    });
    expect(normalizeClientContactName("A\nB")).toStrictEqual({
      ok: true,
      value: "A B",
    });
  });

  it("refuses blank, control, too long and non-text input", () => {
    for (const bad of [
      "",
      "   ",
      " ",
      "Pat\u0000Contact",
      "Pat\u0007Contact",
      "x".repeat(201),
      null,
      undefined,
      12,
      ["Pat"],
    ]) {
      expect(normalizeClientContactName(bad)).toStrictEqual({ ok: false });
      expect(normalizeClientContactTitle(bad)).toStrictEqual({ ok: false });
    }
    expect(normalizeClientContactTitle("x".repeat(200)).ok).toBe(true);
  });
});

describe("the company normalizers the consent step shares with Role intake", () => {
  it("exports the same name and domain rules", () => {
    expect(normalizeCompanyName("  Nova   Labs ")).toStrictEqual({
      ok: true,
      value: "Nova Labs",
    });
    expect(normalizeCompanyName("   ").ok).toBe(false);
    expect(normalizeCompanyPrimaryDomain("NOVA.example")).toStrictEqual({
      ok: true,
      value: "nova.example",
    });
    expect(normalizeCompanyPrimaryDomain("")).toStrictEqual({
      ok: true,
      value: null,
    });
    expect(normalizeCompanyPrimaryDomain("https://nova.example/x").ok).toBe(
      false,
    );
  });
});

describe("suggestedCompanyDomain", () => {
  it("suggests the lowercase domain of a work email", () => {
    expect(suggestedCompanyDomain("pat@Acme.Example")).toBe("acme.example");
    expect(suggestedCompanyDomain("pat@mail.acme.example")).toBe(
      "mail.acme.example",
    );
  });

  it("suggests nothing for a consumer mailbox provider", () => {
    for (const email of [
      "pat@gmail.com",
      "pat@GMAIL.com",
      "pat@googlemail.com",
      "pat@outlook.com",
      "pat@icloud.com",
      "pat@proton.me",
    ]) {
      expect(suggestedCompanyDomain(email)).toBeNull();
    }
  });

  it("suggests nothing for something that is not a hostname", () => {
    for (const bad of [
      "no-at-sign",
      "@acme.example",
      "pat@",
      "pat@localhost",
      "pat@10.0.0.1",
      "pat@acme..example",
      "pat@acme.example/path",
      null,
      undefined,
      4,
    ]) {
      expect(suggestedCompanyDomain(bad)).toBeNull();
    }
  });
});

describe("consentRequesterHosts", () => {
  it("names the redirect host for a registered client", () => {
    expect(
      consentRequesterHosts({
        clientKind: "dynamic",
        cimdClientId: null,
        redirectUri: "https://claude.ai/api/mcp/auth_callback",
      }),
    ).toStrictEqual({
      identifiedByHost: null,
      returnsTo: { kind: "host", host: "claude.ai" },
    });
  });

  it("names the host that identifies a metadata-document client", () => {
    expect(
      consentRequesterHosts({
        clientKind: "cimd",
        cimdClientId: "https://Assistant.Example/oauth/client.json",
        redirectUri: "https://CLAUDE.AI/cb",
      }),
    ).toStrictEqual({
      identifiedByHost: "assistant.example",
      returnsTo: { kind: "host", host: "claude.ai" },
    });
  });

  it("treats loopback redirects as an app on this device", () => {
    for (const redirectUri of [
      "http://localhost/callback",
      "http://localhost:53682/callback",
      "http://127.0.0.1:8080/cb",
      "http://[::1]:9000/cb",
      "http://LOCALHOST:1/cb",
    ]) {
      expect(
        consentRequesterHosts({
          clientKind: "dynamic",
          cimdClientId: null,
          redirectUri,
        }),
      ).toStrictEqual({
        identifiedByHost: null,
        returnsTo: { kind: "this_device" },
      });
    }
  });

  it("does not mistake a look-alike host for loopback", () => {
    for (const host of [
      "localhost.evil.com",
      "127.0.0.1.evil.com",
      "evil.com",
    ]) {
      expect(
        consentRequesterHosts({
          clientKind: "dynamic",
          cimdClientId: null,
          redirectUri: `https://${host}/cb`,
        })?.returnsTo,
      ).toStrictEqual({ kind: "host", host });
    }
    expect(
      consentRequesterHosts({
        clientKind: "dynamic",
        cimdClientId: null,
        redirectUri: "http://localhost.evil.com:8080/cb",
      })?.returnsTo,
    ).toStrictEqual({ kind: "host", host: "localhost.evil.com" });
  });

  it("shows a punycode host as the URL parser writes it", () => {
    expect(
      consentRequesterHosts({
        clientKind: "dynamic",
        cimdClientId: null,
        redirectUri: "https://clаude.ai/cb",
      })?.returnsTo,
    ).toStrictEqual({ kind: "host", host: "xn--clude-5ve.ai" });
  });

  it("refuses a redirect or document id that is not a URL", () => {
    expect(
      consentRequesterHosts({
        clientKind: "dynamic",
        cimdClientId: null,
        redirectUri: "not a url",
      }),
    ).toBeNull();
    expect(
      consentRequesterHosts({
        clientKind: "cimd",
        cimdClientId: null,
        redirectUri: "https://claude.ai/cb",
      }),
    ).toBeNull();
    expect(
      consentRequesterHosts({
        clientKind: "cimd",
        cimdClientId: "nope",
        redirectUri: "https://claude.ai/cb",
      }),
    ).toBeNull();
  });
});
