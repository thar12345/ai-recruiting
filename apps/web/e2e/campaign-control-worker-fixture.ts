import { fork } from "node:child_process";
import path from "node:path";

import { providerFreeTestEnvironment } from "@provena/config/provider-free-test";
import type { ProviderCampaignControlSummary } from "../../workflows/src/inngest/provider-campaign-control";
import type { SendingDayControlRecoverySummary } from "../../workflows/src/lib/sending-day-control-recovery";
import type { SyntheticCampaignCopy } from "../../workflows/testkit/sending-campaign-browser-worker";
import type { SyntheticCampaignHistorySnapshot } from "../../workflows/testkit/sending-campaign-history-fixture";

export type SyntheticCampaignWorkerResult = Readonly<{
  result: ProviderCampaignControlSummary;
  calls: readonly string[];
}>;

/** One owned, provider-free process retains provider state across browser requests. */
export async function startSyntheticCampaignControlWorker(
  roleId: string,
  memberId: string,
) {
  const child = fork(
    path.resolve(
      process.cwd(),
      "../workflows/testkit/sending-campaign-browser-worker.ts",
    ),
    [],
    {
      cwd: path.resolve(process.cwd(), "../.."),
      env: providerFreeTestEnvironment(),
      execArgv: ["--conditions=react-server", "--import", "tsx"],
      silent: true,
    },
  );
  let nextId = 0;
  let stderr = "";
  let exited = false;
  const pending = new Map<
    number,
    {
      resolve: (value: unknown) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  child.stdout?.resume();
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString()).slice(-2000);
  });
  const closed = new Promise<void>((resolve) => {
    child.once("close", (code, signal) => {
      exited = true;
      for (const request of pending.values()) {
        clearTimeout(request.timer);
        request.reject(
          new Error(
            `Synthetic campaign worker exited (${String(code)}, ${String(signal)}): ${stderr}`,
          ),
        );
      }
      pending.clear();
      resolve();
    });
  });
  child.on("message", (message: unknown) => {
    if (typeof message !== "object" || message === null) return;
    const value = message as { id: number; ok: boolean; error?: string };
    const request = pending.get(value.id);
    if (request === undefined) return;
    clearTimeout(request.timer);
    pending.delete(value.id);
    if (value.ok) request.resolve(message);
    else
      request.reject(
        new Error(value.error ?? "Synthetic campaign worker failed"),
      );
  });
  async function request(payload: Record<string, unknown>): Promise<unknown> {
    if (exited) throw new Error("Synthetic campaign worker already exited");
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("Synthetic campaign worker timed out"));
      }, 30_000);
      pending.set(id, { resolve, reject, timer });
      child.send({ id, ...payload }, (error) => {
        if (error === null) return;
        clearTimeout(timer);
        pending.delete(id);
        reject(error);
      });
    });
  }
  async function dispose() {
    if (!exited) {
      try {
        await request({ kind: "dispose" });
      } finally {
        if (!exited) child.kill("SIGTERM");
        await closed;
      }
    }
  }
  try {
    await request({ kind: "prepare", roleId, memberId });
  } catch (error) {
    await dispose();
    throw error;
  }
  return {
    dispose,
    async prepareHistory(): Promise<void> {
      await request({ kind: "prepare-history" });
    },
    async historySnapshot(): Promise<SyntheticCampaignHistorySnapshot> {
      const result = (await request({ kind: "history-snapshot" })) as {
        snapshot: SyntheticCampaignHistorySnapshot;
      };
      return result.snapshot;
    },
    async send(
      position: number,
    ): Promise<{ occurredAt: string; body: string; subject: string }> {
      const result = (await request({ kind: "send", position })) as {
        sent: { occurredAt: string; body: string; subject: string };
      };
      return result.sent;
    },
    async copy(): Promise<SyntheticCampaignCopy> {
      const result = (await request({ kind: "copy" })) as {
        copy: SyntheticCampaignCopy;
      };
      return result.copy;
    },
    async recoveryReady(): Promise<boolean> {
      const result = (await request({ kind: "recovery-ready" })) as {
        ready: boolean;
      };
      return result.ready;
    },
    async recover(): Promise<
      Readonly<{
        result: SendingDayControlRecoverySummary;
        calls: readonly string[];
      }>
    > {
      return (await request({ kind: "recover" })) as {
        result: SendingDayControlRecoverySummary;
        calls: readonly string[];
      };
    },
    async run(
      command: "pause" | "resume",
      loseReadback = false,
    ): Promise<SyntheticCampaignWorkerResult> {
      return (await request({
        kind: "run",
        command,
        loseReadback,
      })) as SyntheticCampaignWorkerResult;
    },
  };
}
