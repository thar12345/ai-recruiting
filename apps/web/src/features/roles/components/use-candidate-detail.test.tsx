import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CandidateDetailResponse } from "@/features/roles/candidate-detail-contract";

import { useCandidateDetail } from "./use-candidate-detail";

const roleId = "11111111-1111-4111-8111-111111111111";
const first = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const second = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const url = (candidacyId: string) =>
  `/api/roles/${roleId}/candidates/detail?candidacy=${candidacyId}`;

const body = (candidacyId: string, fullName = "Ada Pipeline") =>
  ({
    candidacyId,
    currentCompanyName: "Northwind",
    currentState: "surfaced",
    currentTitle: "Staff Engineer",
    fullName,
    headline: null,
    history: [
      {
        actorDisplayName: null,
        actorKind: "system",
        fromState: null,
        occurredAt: "2026-09-01T10:00:00.000Z",
        sequenceNumber: 1,
        toState: "surfaced",
      },
    ],
    foundBy: null,
    linkedinOnly: false,
    origin: "sourcing",
    profile: null,
    score: null,
    stateSince: "2026-09-01T10:00:00.000Z",
    tier: null,
  }) satisfies CandidateDetailResponse;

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
const pendingFor = (candidacyId: string) => {
  const request = held
    .filter((candidate) => candidate.url === url(candidacyId))
    .at(-1);
  if (request === undefined) throw new Error(`no request for ${candidacyId}`);
  return request;
};

type Props = Parameters<typeof useCandidateDetail>[0];
const props = (overrides: Partial<Props> = {}): Props => ({
  active: true,
  candidacyId: first,
  roleId,
  ...overrides,
});

describe("useCandidateDetail", () => {
  beforeEach(() => {
    held = [];
    mocks.fetch.mockReset();
    vi.stubGlobal("fetch", mocks.fetch);
    holdRequests();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads the open candidate from the detail route and answers loading until then", async () => {
    const { result } = renderHook(
      (hookProps: Props) => useCandidateDetail(hookProps),
      { initialProps: props() },
    );

    expect(result.current.state).toEqual({ status: "loading" });
    expect(requested()).toEqual([url(first)]);
    expect(mocks.fetch.mock.calls[0]?.[1]).toMatchObject({
      cache: "no-store",
      credentials: "same-origin",
    });

    await act(async () => {
      pendingFor(first).resolve(Response.json(body(first)));
    });

    await waitFor(() =>
      expect(result.current.state).toMatchObject({
        status: "loaded",
        view: { candidacyId: first, header: { fullName: "Ada Pipeline" } },
      }),
    );
  });

  it("reads nothing for no candidate or a closed sheet", () => {
    renderHook((hookProps: Props) => useCandidateDetail(hookProps), {
      initialProps: props({ candidacyId: null }),
    });
    renderHook((hookProps: Props) => useCandidateDetail(hookProps), {
      initialProps: props({ active: false }),
    });

    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("cancels the read and drops a late answer when another candidate is chosen", async () => {
    const { rerender, result } = renderHook(
      (hookProps: Props) => useCandidateDetail(hookProps),
      { initialProps: props() },
    );
    const firstRequest = pendingFor(first);

    rerender(props({ candidacyId: second }));

    expect(firstRequest.signal.aborted).toBe(true);
    expect(requested()).toEqual([url(first), url(second)]);
    expect(result.current.state).toEqual({ status: "loading" });
    await act(async () => {
      pendingFor(second).resolve(Response.json(body(second, "Bea Pipeline")));
    });
    await waitFor(() =>
      expect(result.current.state).toMatchObject({
        status: "loaded",
        view: { candidacyId: second },
      }),
    );
  });

  it("cancels the read when the sheet closes", () => {
    const { rerender } = renderHook(
      (hookProps: Props) => useCandidateDetail(hookProps),
      { initialProps: props() },
    );
    const request = pendingFor(first);

    rerender(props({ active: false }));

    expect(request.signal.aborted).toBe(true);
  });

  it("keeps the last answer while the sheet closes and reads again when it reopens", async () => {
    const { rerender, result } = renderHook(
      (hookProps: Props) => useCandidateDetail(hookProps),
      { initialProps: props() },
    );
    await act(async () => {
      pendingFor(first).resolve(Response.json(body(first)));
    });
    await waitFor(() => expect(result.current.state.status).toBe("loaded"));

    rerender(props({ active: false }));
    expect(result.current.state.status).toBe("loaded");

    rerender(props());
    expect(requested()).toEqual([url(first), url(first)]);
    await act(async () => {
      pendingFor(first).resolve(Response.json(body(first, "Ada Renamed")));
    });
    await waitFor(() =>
      expect(result.current.state).toMatchObject({
        view: { header: { fullName: "Ada Renamed" } },
      }),
    );
  });

  it.each([400, 403, 404])(
    "answers not found for a %s, which a second request would meet again",
    async (status) => {
      const { result } = renderHook(
        (hookProps: Props) => useCandidateDetail(hookProps),
        { initialProps: props() },
      );

      await act(async () => {
        pendingFor(first).resolve(new Response(null, { status }));
      });

      await waitFor(() =>
        expect(result.current.state).toEqual({ status: "not_found" }),
      );
    },
  );

  it.each([500, 503])("answers unavailable for a %s", async (status) => {
    const { result } = renderHook(
      (hookProps: Props) => useCandidateDetail(hookProps),
      { initialProps: props() },
    );

    await act(async () => {
      pendingFor(first).resolve(new Response(null, { status }));
    });

    await waitFor(() =>
      expect(result.current.state).toEqual({ status: "unavailable" }),
    );
  });

  it("answers unavailable when the connection is lost", async () => {
    const { result } = renderHook(
      (hookProps: Props) => useCandidateDetail(hookProps),
      { initialProps: props() },
    );

    await act(async () => {
      pendingFor(first).reject(new TypeError("network"));
    });

    await waitFor(() =>
      expect(result.current.state).toEqual({ status: "unavailable" }),
    );
  });

  it("answers unavailable for a body that is not JSON", async () => {
    const { result } = renderHook(
      (hookProps: Props) => useCandidateDetail(hookProps),
      { initialProps: props() },
    );

    await act(async () => {
      pendingFor(first).resolve(new Response("<html>login</html>"));
    });

    await waitFor(() =>
      expect(result.current.state).toEqual({ status: "unavailable" }),
    );
  });

  it.each([
    ["an unknown key", { ...body(first), extra: true }],
    ["an unknown state", { ...body(first), currentState: "paused" }],
    ["a missing history", { ...body(first), history: [] }],
    [
      "a profile photo that is not https",
      {
        ...body(first),
        profile: {
          profile: {
            collectionEvidence: {
              currentEmployment: {
                invalidWithinLimitCount: 0,
                omittedByLimitCount: 0,
                receivedCount: 0,
              },
              pastEmployment: {
                invalidWithinLimitCount: 0,
                omittedByLimitCount: 0,
                receivedCount: 0,
              },
              schools: {
                invalidWithinLimitCount: 0,
                omittedByLimitCount: 0,
                receivedCount: 0,
              },
            },
            currentCompanyName: null,
            currentEmployment: [],
            currentTitle: null,
            fullName: "Ada",
            headline: null,
            linkedinUrl: null,
            location: null,
            pastEmployment: [],
            photoUrl: "http://images.example.test/a",
            richerDetailsSaved: true,
            schools: [],
          },
          schemaVersion: 4,
          status: "loaded",
        },
      },
    ],
  ])("answers unavailable for an answer with %s", async (_name, answer) => {
    const { result } = renderHook(
      (hookProps: Props) => useCandidateDetail(hookProps),
      { initialProps: props() },
    );

    await act(async () => {
      pendingFor(first).resolve(Response.json(answer));
    });

    await waitFor(() =>
      expect(result.current.state).toEqual({ status: "unavailable" }),
    );
  });

  it("asks again only when retried, never on its own", async () => {
    const { rerender, result } = renderHook(
      (hookProps: Props) => useCandidateDetail(hookProps),
      { initialProps: props() },
    );
    await act(async () => {
      pendingFor(first).resolve(new Response(null, { status: 503 }));
    });
    await waitFor(() =>
      expect(result.current.state.status).toBe("unavailable"),
    );

    rerender(props());
    expect(requested()).toEqual([url(first)]);

    act(() => result.current.retry());

    expect(requested()).toEqual([url(first), url(first)]);
    expect(result.current.state).toEqual({ status: "loading" });
    await act(async () => {
      pendingFor(first).resolve(Response.json(body(first)));
    });
    await waitFor(() => expect(result.current.state.status).toBe("loaded"));
  });

  it("cancels the read when the view unmounts", () => {
    const { unmount } = renderHook(
      (hookProps: Props) => useCandidateDetail(hookProps),
      { initialProps: props() },
    );
    const request = pendingFor(first);

    unmount();

    expect(request.signal.aborted).toBe(true);
  });
});
