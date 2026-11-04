import { fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";

import { test as base } from "@playwright/test";
import { providerFreeTestEnvironment } from "@provena/config/provider-free-test";

import {
  createSyntheticSession,
  expectedSupabaseUrl,
  fixtureFailureMessage,
  isRecord,
  removeSyntheticMember,
  revokeSyntheticMember,
  syntheticMemberDisplayName,
  type LocalAuthRuntime,
  type SyntheticMember,
  type SyntheticSession,
} from "./synthetic-member-session";

const cleanupFailureMessage = "Synthetic authenticated browser cleanup failed.";
const supportedApplicationOrigins = new Set([
  "http://127.0.0.1:3100",
  "http://127.0.0.1:3101",
  "http://127.0.0.1:3102",
]);

export { syntheticMemberDisplayName, type SyntheticMember };

type HeldLocalAuthRuntime = Readonly<{
  child: ChildProcess;
  runtime: LocalAuthRuntime;
}>;

type AuthenticatedFixtures = {
  allowlistEmail: string;
  faviconServiceStub: void;
  member: SyntheticMember;
  revokeMember: () => Promise<void>;
  syntheticSession: SyntheticSession;
};

type AuthenticatedWorkerFixtures = {
  localAuthRuntime: LocalAuthRuntime;
};

function failFixture(): never {
  throw new Error(fixtureFailureMessage);
}

function stopChild(child: ChildProcess): void {
  if (!child.killed) child.kill("SIGTERM");
}

function startLocalAuthRuntime(): Promise<HeldLocalAuthRuntime> {
  const child = fork(
    path.resolve(process.cwd(), "e2e/local-auth-runtime.ts"),
    [],
    {
      cwd: path.resolve(process.cwd(), "../.."),
      env: providerFreeTestEnvironment(),
      execArgv: ["--import", "tsx"],
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    },
  );

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => rejectFixture(), 30_000);
    const cleanupListeners = () => {
      clearTimeout(timeout);
      child.off("error", rejectFixture);
      child.off("exit", rejectFixture);
      child.off("message", handleMessage);
    };
    const rejectFixture = () => {
      cleanupListeners();
      stopChild(child);
      reject(new Error(fixtureFailureMessage));
    };
    const handleMessage = (message: unknown) => {
      if (
        !isRecord(message) ||
        message.kind !== "ready" ||
        message.supabaseUrl !== expectedSupabaseUrl ||
        typeof message.publishableKey !== "string" ||
        message.publishableKey.length === 0
      ) {
        rejectFixture();
        return;
      }

      cleanupListeners();
      resolve(
        Object.freeze({
          child,
          runtime: Object.freeze({
            publishableKey: message.publishableKey,
            supabaseUrl: message.supabaseUrl,
          }),
        }),
      );
    };

    child.once("error", rejectFixture);
    child.once("exit", rejectFixture);
    child.on("message", handleMessage);
  });
}

function stopLocalAuthRuntime(child: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    let disposed = false;
    const timeout = setTimeout(() => rejectCleanup(), 10_000);
    const cleanupListeners = () => {
      clearTimeout(timeout);
      child.off("error", rejectCleanup);
      child.off("exit", handleExit);
      child.off("message", handleMessage);
    };
    const rejectCleanup = () => {
      cleanupListeners();
      stopChild(child);
      reject(new Error(cleanupFailureMessage));
    };
    const handleExit = (code: number | null) => {
      cleanupListeners();
      if (disposed && code === 0) {
        resolve();
      } else {
        stopChild(child);
        reject(new Error(cleanupFailureMessage));
      }
    };
    const handleMessage = (message: unknown) => {
      if (!isRecord(message) || message.kind !== "disposed") {
        rejectCleanup();
        return;
      }
      disposed = true;
    };

    child.once("error", rejectCleanup);
    child.once("exit", handleExit);
    child.on("message", handleMessage);
    if (!child.connected || child.send === undefined) {
      rejectCleanup();
      return;
    }
    child.send({ kind: "dispose" }, (error) => {
      if (error !== null) rejectCleanup();
    });
  });
}

function requireApplicationOrigin(baseURL: string | undefined): void {
  if (baseURL === undefined) failFixture();

  try {
    const url = new URL(baseURL);
    if (
      !supportedApplicationOrigins.has(url.origin) ||
      url.href !== `${url.origin}/`
    ) {
      failFixture();
    }
  } catch {
    failFixture();
  }
}

export const test = base.extend<
  AuthenticatedFixtures,
  AuthenticatedWorkerFixtures
>({
  localAuthRuntime: [
    async ({}, provide) => {
      const heldRuntime = await startLocalAuthRuntime();
      try {
        await provide(heldRuntime.runtime);
      } finally {
        await stopLocalAuthRuntime(heldRuntime.child);
      }
    },
    { scope: "worker" },
  ],
  // Company and employer avatars load their icon from the favicon service by
  // domain. No spec reaches the real service; a spec that needs an icon routes
  // the page itself, which takes precedence over this context route.
  faviconServiceStub: [
    async ({ context }, provide) => {
      await context.route("https://www.google.com/s2/favicons**", (route) =>
        route.fulfill({ status: 404 }),
      );
      await provide();
    },
    { auto: true },
  ],
  syntheticSession: async ({ baseURL, localAuthRuntime }, provide) => {
    requireApplicationOrigin(baseURL);
    const ids = Object.freeze({
      authUserId: randomUUID(),
      identityId: randomUUID(),
      memberId: randomUUID(),
    });

    try {
      const session = await createSyntheticSession(localAuthRuntime, ids);
      await provide(session);
    } finally {
      const allowlistEmail = `e2e-allowlist-${ids.memberId}@example.invalid`;
      await removeSyntheticMember(ids, allowlistEmail);
    }
  },
  storageState: async ({ syntheticSession }, provide) => {
    await provide(syntheticSession.storageState);
  },
  member: async ({ syntheticSession }, provide) => {
    await provide(syntheticSession.member);
  },
  allowlistEmail: async ({ syntheticSession }, provide) => {
    await provide(syntheticSession.allowlistEmail);
  },
  revokeMember: async ({ syntheticSession }, provide) => {
    await provide(() => revokeSyntheticMember(syntheticSession.ids));
  },
});

export { expect } from "@playwright/test";
