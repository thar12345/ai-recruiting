// @vitest-environment node

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  checkV2Boundary,
  type V2BoundaryIssueCode,
  type V2BoundarySource,
} from "@/test/policies/v2-boundary-policy";

const sourceRoot = fileURLToPath(new URL("../..", import.meta.url));
const v2Roots = [
  path.join(sourceRoot, "app/v2"),
  path.join(sourceRoot, "features/v2"),
];

function sourceFiles(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(absolute);
    return /\.(?:ts|tsx)$/u.test(entry.name) ? [absolute] : [];
  });
}

const files = v2Roots.flatMap(sourceFiles);

// Fixtures stay in memory. A file on disk would be picked up by the route
// policy test's scan for "use server" modules.
const loader = `import "server-only";

import { loadClients } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase } from "@provena/database";

import { requireActiveMember } from "@/lib/auth/require-member";

export type ClientsState = { status: "empty" } | { status: "unavailable" };

export async function loadClientsData(): Promise<ClientsState> {
  const actor = await requireActiveMember();
  try {
    const database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    await loadClients(database, { actorMemberId: actor.id });
    return { status: "empty" };
  } catch {
    return { status: "unavailable" };
  }
}
`;

function action(body: string): string {
  return `"use server";

import "server-only";

import { createDatabase } from "@provena/database";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

const schema = z.object({ id: z.uuid() }).strict();

export async function save(formData: FormData) {
${body}
}
`;
}

const guardedAction =
  action(`  const input = schema.parse(Object.fromEntries(formData));
  const actor = await requireActiveMember();
  const database = createDatabase("url", { runtime: "web" });
  return { actor, database, input };`);

const loaderPath = "features/v2/clients/clients-data.ts";
const actionPath = "features/v2/clients/clients-actions.ts";
const componentPath = "features/v2/clients/clients-screen.tsx";

function codes(
  ...scanned: readonly V2BoundarySource[]
): readonly V2BoundaryIssueCode[] {
  return checkV2Boundary(scanned).map((issue) => issue.code);
}

/** Issues on the first file only, with the others present as its neighbours. */
function codesFor(
  target: V2BoundarySource,
  ...beside: readonly V2BoundarySource[]
): readonly V2BoundaryIssueCode[] {
  return checkV2Boundary([target, ...beside])
    .filter((issue) => issue.path === target.path)
    .map((issue) => issue.code);
}

describe("the /v2 backend boundary", () => {
  it("scans both v2 folders", () => {
    expect(files.some((file) => file.endsWith("app/v2/layout.tsx"))).toBe(true);
    expect(files.some((file) => file.endsWith("features/v2/fonts.ts"))).toBe(
      true,
    );
  });

  it("keeps every real /v2 file inside its rule set", () => {
    const scanned = files.map((file) => ({
      path: path.relative(sourceRoot, file).split(path.sep).join("/"),
      source: readFileSync(file, "utf8"),
    }));

    expect(checkV2Boundary(scanned)).toEqual([]);
  });

  describe("allowed files", () => {
    it("lets a loader reach the backend", () => {
      expect(codes({ path: loaderPath, source: loader })).toEqual([]);
    });

    it("lets a guarded action reach the backend", () => {
      expect(codes({ path: actionPath, source: guardedAction })).toEqual([]);
    });

    it("lets an action validate before the guard", () => {
      expect(
        codes({
          path: actionPath,
          source: action(`  const parsed = schema.safeParse(1);
  if (!parsed.success) return null;
  await requireActiveMember();
  return createDatabase("url", { runtime: "web" });`),
        }),
      ).toEqual([]);
    });

    it("lets a component import a loader's types and an action's reference", () => {
      expect(
        codes(
          { path: loaderPath, source: loader },
          { path: actionPath, source: guardedAction },
          {
            path: componentPath,
            source: `import type { ClientsState } from "./clients-data";
import { save } from "./clients-actions";

export function ClientsScreen(props: { state: ClientsState }) {
  return <form action={save}>{props.state.status}</form>;
}
`,
          },
        ),
      ).toEqual([]);
    });

    it("lets a page value-import a loader and the Member guard", () => {
      expect(
        codes(
          { path: loaderPath, source: loader },
          {
            path: "app/v2/clients/page.tsx",
            source: `import { loadClientsData } from "@/features/v2/clients/clients-data";
import { requireMember } from "@/lib/auth/require-member";

export default async function Page() {
  await requireMember();
  return <p>{(await loadClientsData()).status}</p>;
}
`,
          },
        ),
      ).toEqual([]);
    });

    it("lets a loader test mock the backend packages", () => {
      expect(
        codes(
          { path: loaderPath, source: loader },
          {
            path: "features/v2/clients/clients-data.test.ts",
            source: `import { vi } from "vitest";
vi.mock("@provena/database", () => ({}));
vi.mock("server-only", () => ({}));
`,
          },
        ),
      ).toEqual([]);
    });
  });

  describe("components and everything else", () => {
    it("rejects a component importing a backend package", () => {
      expect(
        codes({
          path: componentPath,
          source: `import { createDatabase } from "@provena/database";\nexport const x = createDatabase;\n`,
        }),
      ).toEqual(["import-not-allowed"]);
    });

    it("rejects a type-only import of a backend package", () => {
      expect(
        codes({
          path: "features/v2/clients/clients-state.ts",
          source: `import type { Role } from "@provena/domain";\nexport type X = Role;\n`,
        }),
      ).toEqual(["import-not-allowed"]);
    });

    it("rejects a component value-importing a loader and accepts its type", () => {
      const subject = { path: loaderPath, source: loader };
      const withImport = (statement: string): readonly V2BoundaryIssueCode[] =>
        codes(subject, {
          path: componentPath,
          source: `${statement}\nexport const x = 1;\n`,
        });

      for (const statement of [
        'import { loadClientsData } from "./clients-data";',
        'import { type ClientsState } from "./clients-data";',
        'export { loadClientsData } from "./clients-data";',
        'import { loadClientsData } from "@/features/v2/clients/clients-data";',
      ]) {
        expect(withImport(statement), statement).toEqual([
          "loader-value-import",
        ]);
      }
      for (const statement of [
        'import type { ClientsState } from "./clients-data";',
        'export type { ClientsState } from "./clients-data";',
      ]) {
        expect(withImport(statement), statement).toEqual([]);
      }
    });

    it("rejects fetch and the other network clients", () => {
      for (const use of [
        'fetch("/api")',
        "new XMLHttpRequest()",
        'new WebSocket("wss://x")',
        'navigator.sendBeacon("/x")',
      ]) {
        expect(
          codes({
            path: componentPath,
            source: `export const x = () => ${use};\n`,
          }),
          use,
        ).toEqual(["network-client"]);
      }
    });

    it("rejects a server action and a server-only import outside an action module", () => {
      expect(
        codes({
          path: "features/v2/clients/clients-form.ts",
          source: `"use server";\nexport async function x() {}\n`,
        }),
      ).toEqual(["directive"]);
      expect(
        codes({
          path: "features/v2/clients/clients-form.ts",
          source: `import "server-only";\n`,
        }),
      ).toEqual(["import-not-allowed"]);
    });

    it("rejects a computed import", () => {
      expect(
        codes({
          path: "features/v2/clients/clients-form.ts",
          source: `export const x = (name: string) => import(name);\n`,
        }),
      ).toEqual(["computed-import"]);
    });

    it("rejects a relative import that leaves /v2", () => {
      expect(
        codes({
          path: "features/v2/clients/clients-form.ts",
          source: `import { x } from "../../chat/chat-screen";\nexport const y = x;\n`,
        }),
      ).toEqual(["import-not-allowed"]);
    });

    it("rejects a Route Handler under /v2", () => {
      expect(
        codes({
          path: "app/v2/clients/route.ts",
          source: `export async function GET() { return new Response(); }\n`,
        }),
      ).toContain("route-handler");
    });

    it("rejects the layout importing sample data", () => {
      expect(
        codes({
          path: "app/v2/layout.tsx",
          source: `import { sampleHeldReplyIds } from "@/features/v2/sample-data/triage";\nexport default function L() { return sampleHeldReplyIds.length; }\n`,
        }),
      ).toEqual(["sample-data-import"]);
    });

    it("rejects a page that loads real data and imports sample data", () => {
      expect(
        codes(
          { path: loaderPath, source: loader },
          {
            path: "app/v2/clients/page.tsx",
            source: `import { loadClientsData } from "@/features/v2/clients/clients-data";
import { sampleClients } from "@/features/v2/sample-data/clients";

export default async function Page() {
  return [await loadClientsData(), sampleClients];
}
`,
          },
        ),
      ).toEqual(["sample-data-import"]);
    });

    it("keeps backend packages out of component tests", () => {
      expect(
        codes({
          path: "features/v2/clients/clients-screen.test.tsx",
          source: `import { createDatabase } from "@provena/database";\n`,
        }),
      ).toEqual(["import-not-allowed"]);
    });

    it("treats sample-data files that end in -data.test.ts as plain tests", () => {
      expect(
        codes({
          path: "features/v2/sample-data/chat/chat-sample-data.test.ts",
          source: `import { describe } from "vitest";\n`,
        }),
      ).toEqual([]);
    });
  });

  describe("loaders", () => {
    it("rejects a use server directive", () => {
      expect(
        codesFor({ path: loaderPath, source: `"use server";\n${loader}` }),
      ).toEqual(expect.arrayContaining(["directive", "data-header"]));
    });

    it("rejects a loader that does not start with import server-only", () => {
      expect(
        codesFor({
          path: loaderPath,
          source: loader.replace('import "server-only";\n\n', ""),
        }),
      ).toEqual(["data-header"]);
    });

    it("rejects an import outside the loader allow-list", () => {
      expect(
        codesFor({
          path: loaderPath,
          source: `${loader}\nimport { createClient } from "@/lib/supabase/server";\n`,
        }),
      ).toEqual(["import-not-allowed"]);
    });

    it("rejects a loader importing sample data", () => {
      expect(
        codesFor({
          path: loaderPath,
          source: `${loader}\nimport { sampleClients } from "../sample-data/clients";\n`,
        }),
      ).toEqual(["sample-data-import"]);
    });

    it("rejects exports other than async functions and types", () => {
      for (const extra of [
        "export const x = 1;",
        "export function sync() { return 1; }",
        "export default async function () {}",
        "export class C {}",
        "export { loadClientsData as other };",
      ]) {
        expect(
          codesFor({ path: loaderPath, source: `${loader}\n${extra}\n` }),
          extra,
        ).toContain("data-export");
      }
    });

    it("rejects a loader that never checks the Member", () => {
      expect(
        codesFor({
          path: loaderPath,
          source: loader.replace(
            "const actor = await requireActiveMember();",
            "const actor = { id: 'x' };",
          ),
        }),
      ).toEqual(["unguarded-export"]);
    });
  });

  describe("actions", () => {
    it("rejects an action with no guard", () => {
      expect(
        codesFor({
          path: actionPath,
          source: action(`  return createDatabase("url", { runtime: "web" });`),
        }),
      ).toEqual(["unguarded-export"]);
    });

    it("rejects a guard inside try", () => {
      expect(
        codesFor({
          path: actionPath,
          source: action(`  try {
    await requireActiveMember();
  } catch {
    return null;
  }
  return createDatabase("url", { runtime: "web" });`),
        }),
      ).toEqual(["unguarded-export"]);
    });

    it("rejects a guard after createDatabase", () => {
      expect(
        codesFor({
          path: actionPath,
          source:
            action(`  const database = createDatabase("url", { runtime: "web" });
  await requireActiveMember();
  return database;`),
        }),
      ).toEqual(["unguarded-export"]);
    });

    it("rejects a guard that is not awaited", () => {
      expect(
        codesFor({
          path: actionPath,
          source: action(`  requireActiveMember();
  return null;`),
        }),
      ).toEqual(["unguarded-export"]);
    });

    it("rejects an action exported as a const", () => {
      expect(
        codesFor({
          path: actionPath,
          source: `${guardedAction}\nexport const other = async () => requireActiveMember();\n`,
        }),
      ).toEqual(["action-export"]);
    });

    it("rejects a type export, an export list and a sync function", () => {
      for (const extra of [
        "export type State = { ok: boolean };",
        "export { schema };",
        "export function sync() { return 1; }",
        'export * from "./other-actions";',
      ]) {
        expect(
          codesFor({
            path: actionPath,
            source: `${guardedAction}\n${extra}\n`,
          }),
          extra,
        ).toContain("action-export");
      }
    });

    it("rejects a module that does not start with use server", () => {
      expect(
        codesFor({
          path: actionPath,
          source: guardedAction.replace('"use server";\n\n', ""),
        }),
      ).toEqual(["action-header"]);
    });

    it("rejects a module that never imports zod", () => {
      expect(
        codesFor({
          path: actionPath,
          source: guardedAction
            .replace('import { z } from "zod";\n', "")
            .replace(
              "const schema = z.object({ id: z.uuid() }).strict();",
              "const schema = { parse: (value: unknown) => value };",
            ),
        }),
      ).toEqual(["action-zod"]);
    });

    it("rejects a module that does not import the guard", () => {
      expect(
        codesFor({
          path: actionPath,
          source: guardedAction.replace(
            'import { requireActiveMember } from "@/lib/auth/require-member";\n',
            "const requireActiveMember = async () => null;\n",
          ),
        }),
      ).toContain("boundary-guard-import");
    });

    it("rejects a client-side helper that only looks like an action module", () => {
      expect(
        codes({
          path: actionPath,
          source: `export function record() {}\n`,
        }),
      ).toEqual(
        expect.arrayContaining([
          "action-header",
          "action-export",
          "action-zod",
        ]),
      );
      expect(
        codes({
          path: "features/v2/chat/parts/recording-actions.ts",
          source: `export function record() {}\n`,
        }),
      ).toEqual(["boundary-placement"]);
    });
  });

  describe("placement", () => {
    it("rejects a -data or -actions module in the wrong place or extension", () => {
      expect(
        codes({
          path: "features/v2/clients/parts/rows-data.ts",
          source: loader,
        }),
      ).toContain("boundary-placement");
      expect(
        codes({ path: "app/v2/clients/rows-data.ts", source: loader }),
      ).toContain("boundary-placement");
      expect(
        codes({ path: "features/v2/clients/rows-data.tsx", source: loader }),
      ).toContain("boundary-extension");
    });
  });
});
