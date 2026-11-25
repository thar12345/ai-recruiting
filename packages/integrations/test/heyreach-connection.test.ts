import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  createHeyReachLogin,
  unavailableHeyReachLogin,
} from "../src/heyreach/connection.ts";
const input = {
  username: "sender@example.test",
  password: "synthetic-password",
  proxyCountryCode: "CA",
};
function setup(response: Response) {
  const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(response);
  return {
    port: createHeyReachLogin({ apiKey: "synthetic-key", fetchApi }),
    fetchApi,
  };
}
describe("HeyReach synchronous login adapter", () => {
  it("does not call a provider when configuration is absent", async () => {
    const fetchApi = vi.fn<typeof fetch>();
    const port = createHeyReachLogin({ apiKey: "", fetchApi });
    expect(port).toBe(unavailableHeyReachLogin);
    expect(await port.connect(input)).toEqual({
      outcome: "rejected",
      errorCode: "configuration_unavailable",
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });
  it("accepts a validated account identifier and explicit private inbox mode", async () => {
    const { port, fetchApi } = setup(Response.json({ linkedInAccountId: 123 }));
    expect(await port.connect(input)).toEqual({
      outcome: "accepted",
      providerAccountId: "123",
    });
    const [url, request] = fetchApi.mock.calls[0]!;
    expect(url).toBe("https://api.heyreach.io/api/public/li_account/Connect");
    expect(request).toMatchObject({
      method: "POST",
      redirect: "error",
      cache: "no-store",
    });
    expect(JSON.parse(String(request?.body))).toEqual({
      ...input,
      proxyCountryCode: "ca",
      twoFactorAuthKey: "",
      inboxScrapeMode: "HeyReachOnly",
    });
  });
  it("rejects credential/selector input before dispatch", async () => {
    const { port, fetchApi } = setup(Response.json({ linkedInAccountId: 123 }));
    expect(
      await port.connect({ ...input, proxyCountryCode: "not-a-country" }),
    ).toEqual({ outcome: "rejected", errorCode: "invalid_request" });
    expect(
      await port.submitPin({ providerAccountId: "-1", pin: "123456" }),
    ).toEqual({ outcome: "rejected", errorCode: "invalid_request" });
    expect(fetchApi).not.toHaveBeenCalled();
  });
  it("holds malformed success and network ambiguity without retrying", async () => {
    const { port, fetchApi } = setup(Response.json({ differentId: 123 }));
    expect((await port.connect(input)).outcome).toBe("ambiguous");
    expect(fetchApi).toHaveBeenCalledTimes(1);
    fetchApi.mockRejectedValue(new Error("sensitive provider detail"));
    expect(await port.connect(input)).toEqual({
      outcome: "ambiguous",
      errorCode: "provider_unavailable",
    });
    expect(fetchApi).toHaveBeenCalledTimes(2);
  });
  it("classifies late PIN conflicts without claiming connection", async () => {
    const { port } = setup(new Response(null, { status: 409 }));
    expect(
      await port.submitPin({ providerAccountId: "123", pin: "123456" }),
    ).toEqual({ outcome: "rejected", errorCode: "state_conflict" });
  });
  it("treats reconnect acknowledgment as accepted submission", async () => {
    const { port } = setup(new Response(null, { status: 204 }));
    expect(await port.reconnect({ providerAccountId: "123" })).toEqual({
      outcome: "accepted",
      providerAccountId: "123",
    });
  });
  it("holds provider 5xx and bounds the response body", async () => {
    const { port } = setup(
      new Response("sensitive upstream error", { status: 503 }),
    );
    expect(await port.connect(input)).toEqual({
      outcome: "ambiguous",
      errorCode: "provider_unavailable",
    });
    const huge = setup(new Response("x".repeat(70000)));
    expect((await huge.port.connect(input)).outcome).toBe("ambiguous");
  });
  it("normalizes the verified LinkedIn profile without accepting another host", async () => {
    const { port } = setup(
      Response.json({
        accountId: 123,
        status: "Connected",
        profile: {
          fullName: "Synthetic Sender",
          email: "sender@example.test",
          profileUrl:
            "https://www.linkedin.com/in/Synthetic-Sender?trk=example",
        },
      }),
    );
    expect(await port.observe({ providerAccountId: "123" })).toMatchObject({
      outcome: "observed",
      observation: {
        status: "connected",
        profile: {
          profileUrl: "https://www.linkedin.com/in/synthetic-sender/",
        },
      },
    });
    const wrong = setup(
      Response.json({
        accountId: 123,
        status: "Connected",
        profile: {
          fullName: "Synthetic Sender",
          email: "sender@example.test",
          profileUrl: "https://example.test/profile",
        },
      }),
    );
    expect(await wrong.port.observe({ providerAccountId: "123" })).toEqual({
      outcome: "unavailable",
      errorCode: "response_invalid",
    });
  });
  it("checks returned identity and leaves undocumented status unknown", async () => {
    const observed = {
      accountId: 123,
      status: "FuturePinStatus",
      failureReason: null,
      profile: null,
    };
    const { port } = setup(Response.json(observed));
    expect(await port.observe({ providerAccountId: "123" })).toMatchObject({
      outcome: "observed",
      observation: { status: "unknown", providerAccountId: "123" },
    });
    const wrong = setup(Response.json({ ...observed, accountId: 999 }));
    expect(await wrong.port.observe({ providerAccountId: "123" })).toEqual({
      outcome: "unavailable",
      errorCode: "response_invalid",
    });
  });
});
