import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { riverProfile } from "./results-test-fixtures";
import {
  useCandidateProfile,
  type CandidateProfileSeed,
} from "./use-candidate-profile";

const roleId = "11111111-1111-4111-8111-111111111111";
const runId = "33333333-3333-4333-8333-333333333333";
const first = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const second = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const third = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const loadedBody = {
  profile: riverProfile,
  schemaVersion: 4,
  status: "loaded",
} as const;
const seed: CandidateProfileSeed = {
  profile: loadedBody,
  resultId: first,
};
const url = (resultId: string) =>
  `/api/roles/${roleId}/sourcing/profile?run=${runId}&result=${resultId}`;

type Held = {
  resolve: (response: Response) => void;
  reject: (error: unknown) => void;
  signal: AbortSignal;
  url: string;
};

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
let held: Held[] = [];

function ok(body: unknown = loadedBody) {
  return Response.json(body);
}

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
  const request = held.find((candidate) => candidate.url === url(resultId));
  if (request === undefined) throw new Error(`no request for ${resultId}`);
  return request;
};

type Props = Parameters<typeof useCandidateProfile>[0];
const props = (overrides: Partial<Props> = {}): Props => ({
  nextResultId: null,
  resultId: first,
  roleId,
  runId,
  seed,
  ...overrides,
});

describe("useCandidateProfile", () => {
  beforeEach(() => {
    held = [];
    mocks.fetch.mockReset();
    vi.stubGlobal("fetch", mocks.fetch);
    holdRequests();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses the profile the page opened with, without a request", () => {
    const { result } = renderHook(() => useCandidateProfile(props()));

    expect(result.current).toEqual({ profile: riverProfile, status: "loaded" });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("reads another candidate's profile once, same-origin and uncached, while it shows loading", async () => {
    const { result, rerender } = renderHook(
      (value: Props) => useCandidateProfile(value),
      { initialProps: props() },
    );

    rerender(props({ resultId: second }));

    expect(result.current).toEqual({ status: "loading" });
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledOnce());
    expect(mocks.fetch).toHaveBeenCalledWith(url(second), {
      cache: "no-store",
      credentials: "same-origin",
      signal: expect.any(AbortSignal),
    });

    await act(async () => pendingFor(second).resolve(ok()));
    await waitFor(() =>
      expect(result.current).toEqual({
        profile: riverProfile,
        status: "loaded",
      }),
    );
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  it("cancels the request for a candidate the Member has moved off, and ignores its answer", async () => {
    const { result, rerender } = renderHook(
      (value: Props) => useCandidateProfile(value),
      { initialProps: props({ resultId: second, seed: null }) },
    );
    await waitFor(() => expect(requested()).toEqual([url(second)]));
    const abandoned = pendingFor(second);

    rerender(props({ resultId: third, seed: null }));
    await waitFor(() => expect(requested()).toEqual([url(second), url(third)]));

    expect(abandoned.signal.aborted).toBe(true);
    expect(pendingFor(third).signal.aborted).toBe(false);
    await act(async () => abandoned.resolve(ok()));
    expect(result.current).toEqual({ status: "loading" });

    await act(async () => pendingFor(third).resolve(ok()));
    await waitFor(() => expect(result.current.status).toBe("loaded"));
  });

  it.each([
    ["a 400", () => new Response(null, { status: 400 })],
    ["a 403", () => new Response(null, { status: 403 })],
    ["a 404", () => new Response(null, { status: 404 })],
    ["an unsupported profile", () => ok({ status: "unsupported_profile" })],
    ["an answer that breaks the contract", () => ok({ status: "loaded" })],
  ])(
    "shows %s as unavailable and never asks again, even when chosen again",
    async (_name, answer) => {
      const { result, rerender } = renderHook(
        (value: Props) => useCandidateProfile(value),
        { initialProps: props({ resultId: second, seed: null }) },
      );
      await waitFor(() => expect(held).toHaveLength(1));

      await act(async () => pendingFor(second).resolve(answer()));
      await waitFor(() =>
        expect(result.current).toEqual({ status: "unavailable" }),
      );

      rerender(props({ resultId: second, seed: null }));
      rerender(props({ resultId: first }));
      rerender(props({ resultId: second, seed: null }));
      expect(result.current).toEqual({ status: "unavailable" });
      expect(mocks.fetch).toHaveBeenCalledOnce();
    },
  );

  describe("a failure that might pass", () => {
    const transient: readonly (readonly [string, () => Response])[] = [
      ["a 401", () => new Response(null, { status: 401 })],
      ["a 500", () => new Response(null, { status: 500 })],
      ["a 503", () => new Response(null, { status: 503 })],
      ["an answer that is not JSON", () => new Response("<html>login</html>")],
    ];

    it.each(transient)(
      "shows %s as unavailable without asking again on its own",
      async (_name, answer) => {
        const { result, rerender } = renderHook(
          (value: Props) => useCandidateProfile(value),
          { initialProps: props({ resultId: second, seed: null }) },
        );
        await waitFor(() => expect(held).toHaveLength(1));

        await act(async () => pendingFor(second).resolve(answer()));
        await waitFor(() =>
          expect(result.current).toEqual({ status: "unavailable" }),
        );

        rerender(props({ resultId: second, seed: null }));
        rerender(props({ nextResultId: third, resultId: second, seed: null }));
        expect(mocks.fetch).toHaveBeenCalledOnce();
      },
    );

    it.each(transient)(
      "asks once more when the Member chooses the candidate again after %s, and shows the profile if it arrives",
      async (_name, answer) => {
        const { result, rerender } = renderHook(
          (value: Props) => useCandidateProfile(value),
          { initialProps: props({ resultId: second, seed: null }) },
        );
        await waitFor(() => expect(held).toHaveLength(1));
        await act(async () => pendingFor(second).resolve(answer()));
        await waitFor(() => expect(result.current.status).toBe("unavailable"));

        rerender(props({ resultId: first }));
        rerender(props({ resultId: second, seed: null }));
        await waitFor(() => expect(held).toHaveLength(2));
        expect(held[1]!.url).toBe(url(second));
        await act(async () => held[1]!.resolve(ok()));

        await waitFor(() => expect(result.current.status).toBe("loaded"));
        expect(mocks.fetch).toHaveBeenCalledTimes(2);

        rerender(props({ resultId: first }));
        rerender(props({ resultId: second, seed: null }));
        expect(mocks.fetch).toHaveBeenCalledTimes(2);
      },
    );

    it("does not loop when the second try fails too", async () => {
      const { result, rerender } = renderHook(
        (value: Props) => useCandidateProfile(value),
        { initialProps: props({ resultId: second, seed: null }) },
      );
      await waitFor(() => expect(held).toHaveLength(1));
      await act(async () =>
        pendingFor(second).resolve(new Response(null, { status: 503 })),
      );
      await waitFor(() => expect(result.current.status).toBe("unavailable"));

      rerender(props({ resultId: first }));
      rerender(props({ resultId: second, seed: null }));
      await waitFor(() => expect(held).toHaveLength(2));
      await act(async () =>
        held[1]!.resolve(new Response(null, { status: 503 })),
      );
      await waitFor(() => expect(result.current.status).toBe("unavailable"));
      rerender(props({ resultId: second, seed: null }));

      expect(mocks.fetch).toHaveBeenCalledTimes(2);
    });
  });

  it("shows an unsupported seed as unavailable without a request", () => {
    const { result } = renderHook(() =>
      useCandidateProfile(
        props({
          seed: { profile: { status: "unsupported_profile" }, resultId: first },
        }),
      ),
    );

    expect(result.current).toEqual({ status: "unavailable" });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("keeps every profile it has read, so going back asks for nothing", async () => {
    const { result, rerender } = renderHook(
      (value: Props) => useCandidateProfile(value),
      { initialProps: props() },
    );
    rerender(props({ resultId: second }));
    await waitFor(() => expect(held).toHaveLength(1));
    await act(async () => pendingFor(second).resolve(ok()));
    await waitFor(() => expect(result.current.status).toBe("loaded"));

    rerender(props({ resultId: first }));
    rerender(props({ resultId: second }));

    expect(result.current.status).toBe("loaded");
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  it("adopts a profile a later page names, without a request", () => {
    const { result, rerender } = renderHook(
      (value: Props) => useCandidateProfile(value),
      { initialProps: props() },
    );

    rerender(
      props({
        resultId: second,
        seed: { profile: loadedBody, resultId: second },
      }),
    );

    expect(result.current.status).toBe("loaded");
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("shows no profile for no selection", () => {
    const { result } = renderHook(() =>
      useCandidateProfile(props({ resultId: null, seed: null })),
    );

    expect(result.current).toEqual({ status: "unavailable" });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  describe("reading ahead", () => {
    it("reads the next candidate once the selected profile is in hand, and keeps it", async () => {
      const { result, rerender } = renderHook(
        (value: Props) => useCandidateProfile(value),
        { initialProps: props({ nextResultId: second }) },
      );
      await waitFor(() => expect(requested()).toEqual([url(second)]));
      await act(async () => pendingFor(second).resolve(ok()));

      rerender(props({ nextResultId: third, resultId: second }));

      expect(result.current.status).toBe("loaded");
      await waitFor(() =>
        expect(requested()).toEqual([url(second), url(third)]),
      );
      expect(mocks.fetch).toHaveBeenCalledTimes(2);
    });

    it("waits for the selected profile before reading ahead", async () => {
      renderHook(() =>
        useCandidateProfile(
          props({ nextResultId: third, resultId: second, seed: null }),
        ),
      );
      await waitFor(() => expect(requested()).toEqual([url(second)]));

      await act(async () => pendingFor(second).resolve(ok()));

      await waitFor(() =>
        expect(requested()).toEqual([url(second), url(third)]),
      );
    });

    it("does not read ahead when the selected profile is unavailable", async () => {
      const { result } = renderHook(() =>
        useCandidateProfile(
          props({ nextResultId: third, resultId: second, seed: null }),
        ),
      );
      await waitFor(() => expect(held).toHaveLength(1));

      await act(async () =>
        pendingFor(second).resolve(new Response(null, { status: 404 })),
      );
      await waitFor(() => expect(result.current.status).toBe("unavailable"));

      expect(mocks.fetch).toHaveBeenCalledOnce();
    });

    it("uses the read-ahead profile when that candidate is chosen, without another request", async () => {
      const { result, rerender } = renderHook(
        (value: Props) => useCandidateProfile(value),
        { initialProps: props({ nextResultId: second }) },
      );
      await waitFor(() => expect(held).toHaveLength(1));
      await act(async () => pendingFor(second).resolve(ok()));

      rerender(props({ resultId: second }));

      await waitFor(() => expect(result.current.status).toBe("loaded"));
      expect(mocks.fetch).toHaveBeenCalledOnce();
    });

    it("shares one request when the candidate is chosen while it is still being read ahead", async () => {
      const { result, rerender } = renderHook(
        (value: Props) => useCandidateProfile(value),
        { initialProps: props({ nextResultId: second }) },
      );
      await waitFor(() => expect(held).toHaveLength(1));

      rerender(props({ nextResultId: third, resultId: second }));
      expect(result.current).toEqual({ status: "loading" });

      await act(async () => pendingFor(second).resolve(ok()));
      await waitFor(() => expect(result.current.status).toBe("loaded"));
      expect(
        requested().filter((request) => request === url(second)),
      ).toHaveLength(1);
    });

    it("keeps a read-ahead running when the Member moves to another candidate", async () => {
      const { rerender } = renderHook(
        (value: Props) => useCandidateProfile(value),
        { initialProps: props({ nextResultId: second }) },
      );
      await waitFor(() => expect(held).toHaveLength(1));
      const ahead = pendingFor(second);

      rerender(props({ nextResultId: second, resultId: third, seed: null }));
      await waitFor(() => expect(held).toHaveLength(2));

      expect(ahead.signal.aborted).toBe(false);
    });

    it("leaves a failed read-ahead unrecorded, so choosing that candidate asks once and records the failure", async () => {
      const { result, rerender } = renderHook(
        (value: Props) => useCandidateProfile(value),
        { initialProps: props({ nextResultId: second }) },
      );
      await waitFor(() => expect(held).toHaveLength(1));
      await act(async () =>
        pendingFor(second).resolve(new Response(null, { status: 503 })),
      );
      expect(mocks.fetch).toHaveBeenCalledOnce();

      rerender(props({ resultId: second }));
      await waitFor(() => expect(held).toHaveLength(2));
      await act(async () =>
        held[1]!.resolve(new Response(null, { status: 503 })),
      );

      await waitFor(() =>
        expect(result.current).toEqual({ status: "unavailable" }),
      );
      expect(mocks.fetch).toHaveBeenCalledTimes(2);
    });
  });

  it("cancels every open request when the view goes away", async () => {
    const { unmount } = renderHook(() =>
      useCandidateProfile(props({ nextResultId: second })),
    );
    await waitFor(() => expect(held).toHaveLength(1));

    unmount();

    expect(held[0]!.signal.aborted).toBe(true);
  });
});
