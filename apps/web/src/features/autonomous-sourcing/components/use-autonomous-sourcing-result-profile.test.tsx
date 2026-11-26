import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  loaded,
  roleId,
} from "@/features/roles/components/candidate-review/results-test-fixtures";

import { useAutonomousSourcingResultProfile } from "./use-autonomous-sourcing-result-profile";

const firstResult = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const secondResult = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const url = (resultId: string) =>
  `/api/beta/autonomous-sourcing/${roleId}/profile?result=${resultId}`;

type Held = {
  reject: (error: unknown) => void;
  resolve: (response: Response) => void;
  signal: AbortSignal;
  url: string;
};

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
let held: Held[] = [];

/** Every request waits until the test answers it, and rejects as a browser
 * does when its signal aborts. */
function holdRequests() {
  mocks.fetch.mockImplementation(
    (input: string, init: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        const signal = init.signal as AbortSignal;
        signal.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
        held.push({ reject, resolve, signal, url: input });
      }),
  );
}
const requested = () => held.map((request) => request.url);
const pendingFor = (resultId: string) => {
  const request = held
    .filter((candidate) => candidate.url === url(resultId))
    .at(-1);
  if (request === undefined) throw new Error(`no request for ${resultId}`);
  return request;
};

type Props = Parameters<typeof useAutonomousSourcingResultProfile>[0];
const render = (initialProps: Props = { resultId: firstResult, roleId }) =>
  renderHook(
    (hookProps: Props) => useAutonomousSourcingResultProfile(hookProps),
    { initialProps },
  );

describe("useAutonomousSourcingResultProfile", () => {
  beforeEach(() => {
    held = [];
    mocks.fetch.mockReset();
    vi.stubGlobal("fetch", mocks.fetch);
    holdRequests();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads the profile from the autonomous profile route at once and answers loading until then", async () => {
    const { result } = render();

    expect(result.current.state).toEqual({ status: "loading" });
    expect(requested()).toEqual([url(firstResult)]);
    expect(mocks.fetch.mock.calls[0]?.[1]).toMatchObject({
      cache: "no-store",
      credentials: "same-origin",
    });

    await act(async () => {
      pendingFor(firstResult).resolve(Response.json(loaded()));
    });

    await waitFor(() =>
      expect(result.current.state).toMatchObject({
        profile: { fullName: "River Bista" },
        status: "loaded",
      }),
    );
  });

  it("cancels a read still in flight when the card changes and reads the new card", async () => {
    const { rerender, result } = render();
    const first = pendingFor(firstResult);

    rerender({ resultId: secondResult, roleId });

    expect(first.signal.aborted).toBe(true);
    expect(result.current.state).toEqual({ status: "loading" });
    expect(requested()).toEqual([url(firstResult), url(secondResult)]);
    await act(async () => {
      pendingFor(secondResult).resolve(Response.json(loaded()));
    });
    await waitFor(() => expect(result.current.state.status).toBe("loaded"));
  });

  it("keeps an answer that arrived and does not read it twice", async () => {
    const { rerender, result } = render();
    await act(async () => {
      pendingFor(firstResult).resolve(Response.json(loaded()));
    });
    await waitFor(() => expect(result.current.state.status).toBe("loaded"));

    rerender({ resultId: firstResult, roleId });

    expect(requested()).toEqual([url(firstResult)]);
    expect(result.current.state.status).toBe("loaded");
  });

  it.each([400, 403, 404])(
    "answers not found for a %s and does not ask again",
    async (status) => {
      const { result } = render();
      await act(async () => {
        pendingFor(firstResult).resolve(new Response(null, { status }));
      });

      await waitFor(() =>
        expect(result.current.state).toEqual({ status: "not_found" }),
      );
      expect(requested()).toHaveLength(1);
    },
  );

  it("answers unsupported for a profile this build cannot read", async () => {
    const { result } = render();
    await act(async () => {
      pendingFor(firstResult).resolve(
        Response.json({ status: "unsupported_profile" }),
      );
    });

    await waitFor(() =>
      expect(result.current.state).toEqual({ status: "unsupported" }),
    );
  });

  it.each([
    ["a server error", () => new Response(null, { status: 503 })],
    ["an answer outside the contract", () => Response.json({ status: "ok" })],
    [
      "a profile with a photo that is not https",
      () =>
        Response.json({
          ...loaded(),
          profile: {
            ...loaded().profile,
            photoUrl: "http://images.example.test/a.jpg",
          },
        }),
    ],
  ])("answers unavailable for %s", async (_name, answer) => {
    const { result } = render();
    await act(async () => {
      pendingFor(firstResult).resolve(answer());
    });

    await waitFor(() =>
      expect(result.current.state).toEqual({ status: "unavailable" }),
    );
  });

  it("answers unavailable when the request fails and asks again only through retry", async () => {
    const { result } = render();
    await act(async () => {
      pendingFor(firstResult).reject(new TypeError("network"));
    });
    await waitFor(() =>
      expect(result.current.state).toEqual({ status: "unavailable" }),
    );
    expect(requested()).toHaveLength(1);

    act(() => result.current.retry());

    expect(result.current.state).toEqual({ status: "loading" });
    expect(requested()).toHaveLength(2);
    await act(async () => {
      pendingFor(firstResult).resolve(Response.json(loaded()));
    });
    await waitFor(() => expect(result.current.state.status).toBe("loaded"));
  });
});
