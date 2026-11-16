import { fork, type ChildProcess } from "node:child_process";
import path from "node:path";

import { providerFreeTestEnvironment } from "@provena/config/provider-free-test";
import type { RuntimeGate } from "@provena/agent-tools";
import type { FakeAgentStep } from "@provena/testkit";

const workerFailureMessage = "Synthetic chat worker failed.";
const requestTimeoutMilliseconds = 60_000;

export type ChatActor = Readonly<{
  authUserId: string;
  memberId: string;
}>;

/** What the route would have answered, for the test process to fulfil with. */
export type RoutedTurn = Readonly<{
  body: string;
  contentType: string;
  retryOfTurnId: string | null;
  status: number;
}>;

export type ChatWorkerRequest = Readonly<{ id: number }> &
  (
    | { op: "close"; payload?: undefined }
    | {
        op: "route-turn";
        payload: {
          actor: ChatActor;
          body: string;
          /** The runtime gates the turn's tools see as open; none by default. */
          openGates?: readonly RuntimeGate[];
          script: readonly FakeAgentStep[];
        };
      }
    | {
        op: "scripted-turn";
        payload: {
          actor: ChatActor;
          conversationId: string | null;
          /** The Company, and optionally Role, a new chat is focused on. */
          focus?: Readonly<{ companyId: string; roleId: string | null }>;
          message: string | null;
          /** The runtime gates the turn's tools see as open; none by default. */
          openGates?: readonly RuntimeGate[];
          script: readonly FakeAgentStep[];
        };
      }
    | {
        op: "set-visibility";
        payload: {
          actor: ChatActor;
          conversationId: string;
          expectedLockVersion: string;
          visibility: "link" | "private";
        };
      }
    | {
        op: "unfinished-turn";
        payload: { actor: ChatActor; message: string };
      }
  );

export type ChatWorkerReply = Readonly<{ id: number }> &
  ({ ok: true; result: unknown } | { ok: false });

type Call<Op extends ChatWorkerRequest["op"]> = Extract<
  ChatWorkerRequest,
  { op: Op }
>["payload"];

export type ChatWorker = Readonly<{
  close: () => Promise<void>;
  routeTurn: (payload: Call<"route-turn">) => Promise<RoutedTurn>;
  scriptedTurn: (
    payload: Call<"scripted-turn">,
  ) => Promise<Readonly<{ conversationId: string; turnId: string }>>;
  setVisibility: (payload: Call<"set-visibility">) => Promise<void>;
  unfinishedTurn: (
    payload: Call<"unfinished-turn">,
  ) => Promise<Readonly<{ conversationId: string; turnId: string }>>;
}>;

function isReply(value: unknown): value is ChatWorkerReply {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "number" &&
    "ok" in value &&
    typeof value.ok === "boolean"
  );
}

/**
 * Starts the server-only half of the chat fixtures in a child process. The
 * database package refuses to load outside the `react-server` condition, which
 * Playwright's own process does not run under.
 */
export function startChatWorker(): ChatWorker {
  const child: ChildProcess = fork(
    path.resolve(process.cwd(), "e2e/chat-worker.ts"),
    [],
    {
      cwd: path.resolve(process.cwd(), "../.."),
      env: providerFreeTestEnvironment(),
      execArgv: ["--conditions=react-server", "--import", "tsx"],
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    },
  );
  const pending = new Map<
    number,
    { reject: (error: Error) => void; resolve: (value: unknown) => void }
  >();
  let nextId = 0;

  const failAll = (): void => {
    for (const waiting of pending.values()) {
      waiting.reject(new Error(workerFailureMessage));
    }
    pending.clear();
  };
  child.on("message", (message: unknown) => {
    if (!isReply(message)) return;
    const waiting = pending.get(message.id);
    if (waiting === undefined) return;
    pending.delete(message.id);
    if (message.ok) waiting.resolve(message.result);
    else waiting.reject(new Error(workerFailureMessage));
  });
  child.once("error", failAll);
  child.once("exit", failAll);

  const call = <Op extends ChatWorkerRequest["op"]>(
    op: Op,
    payload: Call<Op>,
  ): Promise<unknown> =>
    new Promise((resolve, reject) => {
      nextId += 1;
      const id = nextId;
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error(workerFailureMessage));
      }, requestTimeoutMilliseconds);
      pending.set(id, {
        reject: (error) => {
          clearTimeout(timeout);
          reject(error);
        },
        resolve: (value) => {
          clearTimeout(timeout);
          resolve(value);
        },
      });
      child.send({ id, op, payload }, (error) => {
        if (error === null) return;
        pending.delete(id);
        clearTimeout(timeout);
        reject(new Error(workerFailureMessage));
      });
    });

  return Object.freeze({
    close: async () => {
      if (!child.connected) return;
      await call("close", undefined).catch(() => undefined);
      if (!child.killed) child.kill("SIGTERM");
    },
    routeTurn: (payload) => call("route-turn", payload) as Promise<RoutedTurn>,
    scriptedTurn: (payload) =>
      call("scripted-turn", payload) as Promise<
        Readonly<{ conversationId: string; turnId: string }>
      >,
    setVisibility: async (payload) => {
      await call("set-visibility", payload);
    },
    unfinishedTurn: (payload) =>
      call("unfinished-turn", payload) as Promise<
        Readonly<{ conversationId: string; turnId: string }>
      >,
  });
}
