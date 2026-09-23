// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { assertJourneyDatabaseUrl } from "../../testkit/slack-journey-runner";
import { slackJourneyFake } from "../../testkit/slack-journey-fake";

describe("provider-free browser worker driver", () => {
  it("refuses hosted hosts, arbitrary ports and the wrong database role", () => {
    for (const value of [
      "postgresql://provena_worker_login:synthetic@hosted.invalid:54322/postgres",
      "postgresql://postgres:synthetic@127.0.0.1:54322/postgres",
      "postgresql://provena_worker_login:synthetic@127.0.0.1:5432/postgres",
      "postgresql://provena_worker_login:synthetic@127.0.0.1:55922/postgres?host=hosted.invalid",
      "postgresql://provena_worker_login:synthetic@127.0.0.1:55922/postgres?port=54322",
      "postgresql://provena_worker_login:synthetic@127.0.0.1:54322/postgres",
    ])
      expect(() => assertJourneyDatabaseUrl(value, true, false)).toThrow();
    expect(() =>
      assertJourneyDatabaseUrl(
        "postgresql://provena_worker_login:synthetic@127.0.0.1:55922/postgres",
        true,
        false,
      ),
    ).not.toThrow();
  });
  it("admits the disposable CI port only with verified CI configuration", () => {
    expect(() =>
      assertJourneyDatabaseUrl(
        "postgresql://provena_worker_login:synthetic@127.0.0.1:54322/postgres",
        true,
        true,
      ),
    ).not.toThrow();
  });
  it("uses independent synthetic card identities and never reaches a transport", async () => {
    const first = slackJourneyFake(),
      second = slackJourneyFake();
    const a = await first.port.postMessage({
      channelId: "C0SYNTH",
      text: "Synthetic",
    });
    const b = await second.port.postMessage({
      channelId: "C0SYNTH",
      text: "Synthetic",
    });
    expect(a.ok && b.ok && a.value.ts !== b.value.ts).toBe(true);
    expect(first.calls).toHaveLength(1);
    expect(
      await slackJourneyFake(true).port.postMessage({
        channelId: "C0SYNTH",
        text: "Synthetic",
      }),
    ).toEqual({ ok: false, error: "ratelimited" });
  });
});
