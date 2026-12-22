import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { deferred } from "@/test/Deferred";
import { useCEEPrivateMatchBroadcast } from "./UseCEEPrivateMatchBroadcast";

afterEach(() => {
  vi.unstubAllGlobals();
});

const readout = (matchId: string, revision: number) =>
  Response.json({
    matchId,
    revision,
    phase: "open",
    scores: [{ label: "Team A", score: 3, matchPoint: false }],
    releasedQuestion: { number: 1, answerLabel: "Released" },
  });

it("hides the released answer during refresh and clears a stale response", async () => {
  const pending = deferred<Response>();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(readout("office", 5))
    .mockReturnValueOnce(pending.promise);
  vi.stubGlobal("fetch", fetch);
  const { result } = renderHook(() => useCEEPrivateMatchBroadcast("office", 250));
  await waitFor(() => expect(result.current?.releasedQuestion?.answerLabel).toBe("Released"));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(result.current?.revision).toBe(5);
  expect(result.current?.releasedQuestion).toBeUndefined();
  await act(async () => {
    pending.resolve(readout("office", 4));
  });
  expect(result.current).toBeNull();
});

it("clears on failed refresh and cannot carry prior match data across identities", async () => {
  const pending = deferred<Response>();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(readout("office", 5))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockReturnValueOnce(pending.promise);
  vi.stubGlobal("fetch", fetch);
  const { result, rerender } = renderHook(({ id }) => useCEEPrivateMatchBroadcast(id, 250), {
    initialProps: { id: "office" },
  });
  await waitFor(() => expect(result.current?.revision).toBe(5));
  await waitFor(() => expect(result.current).toBeNull());
  rerender({ id: "another" });
  expect(result.current).toBeNull();
  await act(async () => {
    pending.resolve(readout("office", 9));
  });
  expect(result.current).toBeNull();
});

it("clears immediately on the browser offline event", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(readout("office", 5)));
  const { result } = renderHook(() => useCEEPrivateMatchBroadcast("office"));
  await waitFor(() => expect(result.current?.revision).toBe(5));
  act(() => {
    window.dispatchEvent(new Event("offline"));
  });
  expect(result.current).toBeNull();
});

it("unregisters each offline callback when the private preview changes or unmounts", () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(readout("office", 5)));
  const add = vi.spyOn(window, "addEventListener");
  const remove = vi.spyOn(window, "removeEventListener");
  try {
    const { rerender, unmount } = renderHook(({ id }) => useCEEPrivateMatchBroadcast(id), {
      initialProps: { id: "office" },
    });
    const first = add.mock.calls.find(([type]) => type === "offline")?.[1];
    expect(first).toBeDefined();
    rerender({ id: "other" });
    expect(remove).toHaveBeenCalledWith("offline", first);
    const second = add.mock.calls.filter(([type]) => type === "offline").at(-1)?.[1];
    expect(second).toBeDefined();
    expect(second).not.toBe(first);
    unmount();
    expect(remove).toHaveBeenCalledWith("offline", second);
  } finally {
    add.mockRestore();
    remove.mockRestore();
  }
});

it("unmounts a preview opened offline before starting any private read", () => {
  const network = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  try {
    const { result, unmount } = renderHook(() => useCEEPrivateMatchBroadcast("office"));
    expect(result.current).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(unmount).not.toThrow();
  } finally {
    network.mockRestore();
  }
});

it("relays incorrect guesses and public comparisons, but exact remains a generic completion", async () => {
  const fetch = vi.fn().mockResolvedValue(
    Response.json({
      matchId: "office",
      revision: 7,
      phase: "open",
      scores: [],
      releasedQuestion: { number: 1, answerLabel: "must stay hidden" },
      revealableQuestionNumber: 1,
      liveGuesses: [
        {
          entrantLabel: "A",
          kind: "complete",
          characterLabel: "secret",
          avatar: "secret",
          tags: [{ kind: "subject", text: "secret", matched: true }],
        },
        {
          entrantLabel: "B",
          kind: "wrong",
          characterLabel: "Public guess",
          feedback: { gender: "=", unchecked: "secret" },
          tags: [
            { kind: "subject", text: "校园", matched: true },
            { kind: "subject", text: "secret", matched: true, hidden: true },
          ],
          id: "secret",
        },
      ],
    })
  );
  vi.stubGlobal("fetch", fetch);
  const { result } = renderHook(() => useCEEPrivateMatchBroadcast("office"));
  await waitFor(() => expect(result.current?.revision).toBe(7));
  expect(result.current?.releasedQuestion).toBeUndefined();
  expect(result.current?.liveGuesses).toEqual([
    { entrantLabel: "A", kind: "complete" },
    {
      entrantLabel: "B",
      kind: "wrong",
      characterLabel: "Public guess",
      feedback: { gender: "=" },
      tags: [{ kind: "subject", text: "校园", matched: true }],
    },
  ]);
});

it("preserves a sealed eligibility marker during refresh and removes it on stale response", async () => {
  const pending = deferred<Response>();
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          matchId: "office",
          revision: 7,
          phase: "open",
          scores: [],
          revealableQuestionNumber: 2,
        })
      )
      .mockReturnValueOnce(pending.promise)
  );
  const { result } = renderHook(() => useCEEPrivateMatchBroadcast("office", 250));
  await waitFor(() => expect(result.current?.revealableQuestionNumber).toBe(2));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(result.current?.revealableQuestionNumber).toBe(2);
  await act(async () => {
    pending.resolve(readout("office", 5));
  });
  expect(result.current).toBeNull();
});

it("does not carry owner readout into the same match passive capture access", async () => {
  const body = () =>
    Response.json({
      matchId: "office",
      revision: 6,
      phase: "open",
      scores: [],
      revealableQuestionNumber: 2,
    });
  const capture = deferred<Response>();
  const fetch = vi
    .fn()
    .mockImplementationOnce(async () => body())
    .mockReturnValueOnce(capture.promise);
  vi.stubGlobal("fetch", fetch);
  const { result, rerender } = renderHook(
    ({ access }: { access: "owner" | "capture" }) =>
      useCEEPrivateMatchBroadcast("office", 2000, access),
    { initialProps: { access: "owner" } }
  );
  await waitFor(() => expect(result.current?.revealableQuestionNumber).toBe(2));
  rerender({ access: "capture" });
  expect(result.current).toBeNull();
  await act(async () => capture.resolve(body()));
  expect(result.current?.revision).toBe(6);
  expect(result.current?.revealableQuestionNumber).toBeUndefined();
});

it("clears before page caching and requires a new authorised fetch on restore", async () => {
  const pending = deferred<Response>();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(readout("office", 5))
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", fetch);
  const { result } = renderHook(() => useCEEPrivateMatchBroadcast("office", 250));
  await waitFor(() => expect(result.current?.releasedQuestion?.answerLabel).toBe("Released"));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  act(() => {
    window.dispatchEvent(new Event("pagehide"));
  });
  expect(result.current).toBeNull();
  act(() => {
    window.dispatchEvent(new Event("pageshow"));
  });
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
  await act(async () => pending.resolve(readout("office", 9)));
  expect(result.current).toBeNull();
});

it("clears cached scores when the connection is offline even without a browser event", async () => {
  const network = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const fetch = vi.fn().mockResolvedValue(readout("office", 5));
  vi.stubGlobal("fetch", fetch);
  try {
    const { result } = renderHook(() => useCEEPrivateMatchBroadcast("office", 250));
    await waitFor(() => expect(result.current?.scores[0]?.score).toBe(3));
    network.mockReturnValue(false);
    await waitFor(() => expect(result.current).toBeNull());
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    network.mockRestore();
  }
});

it("keeps validated duel sides, clocks, and side-attributed guesses; rejects malformed boards", async () => {
  const good = {
    matchId: "office",
    revision: 12,
    phase: "open",
    scores: [
      { label: "Red", score: 3, matchPoint: false },
      { label: "Blue", score: 2, matchPoint: false },
    ],
    duelBoard: {
      clock: { kind: "active", roundNumber: 1, deadlineAt: 30_000, serverNow: 20_000 },
      sides: [
        { side: 0, label: "Red", bpCount: 1, bpLabels: ["Public work"], secret: "discard" },
        { side: 1, label: "Blue", bpCount: 0, bpLabels: [] },
      ],
    },
    liveGuesses: [
      { side: 0, entrantLabel: "Red player", kind: "complete", characterLabel: "secret" },
      { side: 1, entrantLabel: "Blue player", kind: "wrong", characterLabel: "Public guess" },
    ],
  };
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(good))
    .mockResolvedValueOnce(
      Response.json({
        ...good,
        revision: 13,
        duelBoard: { ...good.duelBoard, sides: [good.duelBoard.sides[0], good.duelBoard.sides[0]] },
      })
    );
  vi.stubGlobal("fetch", fetch);
  const { result } = renderHook(() => useCEEPrivateMatchBroadcast("office", 250));
  await waitFor(() => expect(result.current?.duelBoard?.sides[1]?.label).toBe("Blue"));
  expect(result.current?.duelBoard?.clock?.deadlineAt).toBe(30_000);
  expect(result.current?.duelBoard?.sides[0]).toEqual({
    side: 0,
    label: "Red",
    bpCount: 1,
    bpLabels: ["Public work"],
  });
  expect(result.current?.liveGuesses).toEqual([
    { side: 0, entrantLabel: "Red player", kind: "complete" },
    { side: 1, entrantLabel: "Blue player", kind: "wrong", characterLabel: "Public guess" },
  ]);
  await waitFor(() => expect(result.current).toBeNull());
});
