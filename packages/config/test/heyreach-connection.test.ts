import { describe, expect, it } from "vitest";
import {
  parseWebServerEnv,
  parseWorkflowsEnv,
} from "../src/internal/runtime-env.ts";
import {
  assertWebDeploymentBoundary,
  assertWorkflowsDeploymentBoundary,
} from "../src/internal/environment-boundary.ts";
import {
  hostedWebEnv,
  hostedWorkflowsEnv,
  localWebEnv,
  localWorkflowsEnv,
} from "./fixtures.ts";

for (const [name, parse, hosted, local] of [
  ["web", parseWebServerEnv, hostedWebEnv, localWebEnv],
  ["workflows", parseWorkflowsEnv, hostedWorkflowsEnv, localWorkflowsEnv],
] as const) {
  describe(`${name} HeyReach connection configuration`, () => {
    it("preserves a canonical workspace identifier without numeric conversion", () => {
      expect(
        parse({ ...hosted, HEYREACH_WORKSPACE_ID: "123456" })
          .heyReachWorkspaceId,
      ).toBe("123456");
      expect(
        parse({ ...hosted, HEYREACH_WORKSPACE_ID: "" }).heyReachWorkspaceId,
      ).toBeUndefined();
    });
    it.each(["0", "-1", "01", "1.0", " 1", "1 ", "workspace"])(
      "refuses invalid workspace scope %s",
      (value) => {
        expect(() =>
          parse({ ...hosted, HEYREACH_WORKSPACE_ID: value }),
        ).toThrow(/HEYREACH_WORKSPACE_ID/u);
      },
    );
    it.each([undefined, ""])(
      "defaults an absent or blank gate %s to disabled",
      (value) => {
        expect(
          parse({ ...hosted, HEYREACH_CONNECTION_ENABLED: value })
            .heyReachConnectionEnabled,
        ).toBe(false);
      },
    );
    it("requires exactly 1 for enabled and keeps status credentials available while disabled", () => {
      expect(
        parse({ ...hosted, HEYREACH_CONNECTION_ENABLED: "1" })
          .heyReachConnectionEnabled,
      ).toBe(true);
      const config = parse({
        ...hosted,
        HEYREACH_API_KEY: "synthetic-heyreach-key",
        HEYREACH_CONNECTION_ENABLED: "",
      });
      expect(config.heyReachApiKey).toBe("synthetic-heyreach-key");
      expect(config.heyReachConnectionEnabled).toBe(false);
    });
    it.each(["true", "0", " 1", "1 ", "false"])(
      "rejects non-exact gate %s",
      (value) => {
        expect(() =>
          parse({ ...hosted, HEYREACH_CONNECTION_ENABLED: value }),
        ).toThrow(/HEYREACH_CONNECTION_ENABLED/u);
      },
    );
    it("rejects hosted placeholder keys without echoing them", () => {
      expect(() =>
        parse({ ...hosted, HEYREACH_API_KEY: "fake-local-only" }),
      ).toThrow(/HEYREACH_API_KEY/u);
      expect(() =>
        parse({ ...local, HEYREACH_API_KEY: "fake-local-only" }),
      ).not.toThrow();
    });
  });
}

describe("HeyReach deployment boundary", () => {
  it("allows the reviewed server-only values on both runtime boundaries", () => {
    const names = [
      "HEYREACH_API_KEY",
      "HEYREACH_CONNECTION_ENABLED",
      "HEYREACH_WORKSPACE_ID",
    ];
    expect(() =>
      assertWebDeploymentBoundary("production", names),
    ).not.toThrow();
    expect(() =>
      assertWorkflowsDeploymentBoundary("production", names),
    ).not.toThrow();
  });
});

describe("HeyReach inactive preparation gate", () => {
  it.each([undefined, ""])(
    "defaults %s off independently of login",
    (value) => {
      expect(
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          HEYREACH_CONNECTION_ENABLED: "1",
          HEYREACH_PREPARATION_ENABLED: value,
        }).heyReachPreparationEnabled,
      ).toBe(false);
    },
  );
  it("enables only the exact literal", () => {
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        HEYREACH_PREPARATION_ENABLED: "1",
      }).heyReachPreparationEnabled,
    ).toBe(true);
  });
  it.each(["true", "0", " 1", "1 "])("rejects %s", (value) => {
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        HEYREACH_PREPARATION_ENABLED: value,
      }),
    ).toThrow(/HEYREACH_PREPARATION_ENABLED/u);
  });
  it("belongs only to the workflows deployment", () => {
    expect(() =>
      assertWorkflowsDeploymentBoundary("production", [
        "HEYREACH_PREPARATION_ENABLED",
      ]),
    ).not.toThrow();
    expect(() =>
      assertWebDeploymentBoundary("production", [
        "HEYREACH_PREPARATION_ENABLED",
      ]),
    ).toThrow(/HEYREACH_PREPARATION_ENABLED/u);
  });
});

describe("HeyReach scoped inbox gate", () => {
  it.each([undefined, ""])(
    "defaults %s off independently of login",
    (value) => {
      expect(
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          HEYREACH_CONNECTION_ENABLED: "1",
          HEYREACH_INBOX_ENABLED: value,
        }).heyReachInboxEnabled,
      ).toBe(false);
    },
  );
  it("enables only the exact literal", () => {
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        HEYREACH_INBOX_ENABLED: "1",
      }).heyReachInboxEnabled,
    ).toBe(true);
  });
  it.each(["true", "0", " 1", "1 "])("rejects %s", (value) => {
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        HEYREACH_INBOX_ENABLED: value,
      }),
    ).toThrow(/HEYREACH_INBOX_ENABLED/u);
  });
  it("belongs only to the workflows deployment", () => {
    expect(() =>
      assertWorkflowsDeploymentBoundary("production", [
        "HEYREACH_INBOX_ENABLED",
      ]),
    ).not.toThrow();
    expect(() =>
      assertWebDeploymentBoundary("production", ["HEYREACH_INBOX_ENABLED"]),
    ).toThrow(/HEYREACH_INBOX_ENABLED/u);
  });
});

describe("HeyReach remote negative-control gate", () => {
  it.each([undefined, ""])(
    "defaults %s off independently of preparation and inbox",
    (value) => {
      expect(
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          HEYREACH_PREPARATION_ENABLED: "1",
          HEYREACH_INBOX_ENABLED: "1",
          HEYREACH_CONTROLS_ENABLED: value,
        }).heyReachControlsEnabled,
      ).toBe(false);
    },
  );
  it("enables only the exact literal without enabling preparation", () => {
    const parsed = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      HEYREACH_CONTROLS_ENABLED: "1",
    });
    expect(parsed.heyReachControlsEnabled).toBe(true);
    expect(parsed.heyReachPreparationEnabled).toBe(false);
  });
  it.each(["true", "0", " 1", "1 "])("rejects %s", (value) => {
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        HEYREACH_CONTROLS_ENABLED: value,
      }),
    ).toThrow(/HEYREACH_CONTROLS_ENABLED/u);
  });
  it("belongs only to the workflows deployment", () => {
    expect(() =>
      assertWorkflowsDeploymentBoundary("production", [
        "HEYREACH_CONTROLS_ENABLED",
      ]),
    ).not.toThrow();
    expect(() =>
      assertWebDeploymentBoundary("production", ["HEYREACH_CONTROLS_ENABLED"]),
    ).toThrow(/HEYREACH_CONTROLS_ENABLED/u);
  });
});

describe("HeyReach positive LinkedIn delivery gate", () => {
  it.each([undefined, ""])(
    "defaults %s off independently of every other HeyReach gate",
    (value) => {
      expect(
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          HEYREACH_CONNECTION_ENABLED: "1",
          HEYREACH_PREPARATION_ENABLED: "1",
          HEYREACH_INBOX_ENABLED: "1",
          HEYREACH_CONTROLS_ENABLED: "1",
          HEYREACH_MANUAL_REPLY_ENABLED: "1",
          HEYREACH_DELIVERY_ENABLED: value,
        }).heyReachDeliveryEnabled,
      ).toBe(false);
    },
  );
  it("enables only the exact literal without enabling any other gate", () => {
    const parsed = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      HEYREACH_DELIVERY_ENABLED: "1",
    });
    expect(parsed.heyReachDeliveryEnabled).toBe(true);
    expect(parsed.heyReachControlsEnabled).toBe(false);
    expect(parsed.heyReachPreparationEnabled).toBe(false);
    expect(parsed.heyReachManualReplyEnabled).toBe(false);
  });
  it.each(["true", "0", " 1", "1 ", "yes"])("rejects %s", (value) => {
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        HEYREACH_DELIVERY_ENABLED: value,
      }),
    ).toThrow(/HEYREACH_DELIVERY_ENABLED/u);
  });
  it("belongs only to the workflows deployment", () => {
    expect(() =>
      assertWorkflowsDeploymentBoundary("production", [
        "HEYREACH_DELIVERY_ENABLED",
      ]),
    ).not.toThrow();
    expect(() =>
      assertWebDeploymentBoundary("production", ["HEYREACH_DELIVERY_ENABLED"]),
    ).toThrow(/HEYREACH_DELIVERY_ENABLED/u);
  });
});

describe("HeyReach manual LinkedIn reply gate", () => {
  for (const [name, parse, hosted] of [
    ["web", parseWebServerEnv, hostedWebEnv],
    ["workflows", parseWorkflowsEnv, hostedWorkflowsEnv],
  ] as const) {
    it.each([undefined, ""])(
      `${name} defaults %s off independently of every other HeyReach gate`,
      (value) => {
        const parsed = parse({
          ...hosted,
          HEYREACH_CONNECTION_ENABLED: "1",
          HEYREACH_MANUAL_REPLY_ENABLED: value,
        });
        expect(parsed.heyReachManualReplyEnabled).toBe(false);
      },
    );
    it(`${name} enables only the exact literal`, () => {
      const parsed = parse({
        ...hosted,
        HEYREACH_MANUAL_REPLY_ENABLED: "1",
      });
      expect(parsed.heyReachManualReplyEnabled).toBe(true);
      expect(parsed.heyReachConnectionEnabled).toBe(false);
    });
    it.each(["true", "0", " 1", "1 "])(`${name} rejects %s`, (value) => {
      expect(() =>
        parse({ ...hosted, HEYREACH_MANUAL_REPLY_ENABLED: value }),
      ).toThrow(/HEYREACH_MANUAL_REPLY_ENABLED/u);
    });
  }
  it("belongs to both the web and workflows deployments", () => {
    expect(() =>
      assertWorkflowsDeploymentBoundary("production", [
        "HEYREACH_MANUAL_REPLY_ENABLED",
      ]),
    ).not.toThrow();
    expect(() =>
      assertWebDeploymentBoundary("production", [
        "HEYREACH_MANUAL_REPLY_ENABLED",
      ]),
    ).not.toThrow();
  });
  it("workflows keeps controls, preparation and inbox off", () => {
    const parsed = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      HEYREACH_MANUAL_REPLY_ENABLED: "1",
    });
    expect(parsed.heyReachControlsEnabled).toBe(false);
    expect(parsed.heyReachPreparationEnabled).toBe(false);
    expect(parsed.heyReachInboxEnabled).toBe(false);
  });
});
