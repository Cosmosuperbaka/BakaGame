import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useCEEPrivateMatchPlayer } from "./UseCEEPrivateMatchPlayer";

class LocalSocket extends EventTarget {
  static readonly OPEN = 1;
  static latest: LocalSocket;
  readonly readyState = LocalSocket.OPEN;
  readonly send = vi.fn();
  readonly close = vi.fn();
  constructor() {
    super();
    LocalSocket.latest = this;
  }
  receive(value: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(value) }));
  }
}

const qualifier = {
  matchId: "fixed",
  role: "player",
  seatId: "original-seat",
  phase: "guessing",
  matchPhase: "open",
  roundId: "qualified-1",
  roundNumber: 1,
  canGuess: true,
  qualifier: { phase: "qualifier", ownStatus: "competing", standings: [] },
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("missing authority reply clears stale results, doesn't resend, and only fresh re-entry restores stage", () => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", LocalSocket);
  const hook = renderHook(() => useCEEPrivateMatchPlayer("fixed"));
  const abandoned = LocalSocket.latest;
  void act(() => abandoned.receive({ operation: "entry", state: qualifier }));
  expect(hook.result.current.view?.qualifier?.phase).toBe("qualifier");

  void act(() =>
    hook.result.current.send({ operation: "guess", roundId: "qualified-1", characterId: 3 })
  );
  expect(hook.result.current.pending).toBe(true);
  void act(() => vi.advanceTimersByTime(10_050));
  expect(abandoned.send).toHaveBeenCalledTimes(1);
  expect(abandoned.close).toHaveBeenCalledTimes(1);
  expect(hook.result.current.status).toBe("offline");
  expect(hook.result.current.view).toBeNull();
  expect(hook.result.current.results).toEqual([]);
  void act(() => abandoned.receive({ operation: "entry", state: qualifier }));
  expect(hook.result.current.view).toBeNull();

  void act(() => hook.result.current.reconnect());
  expect(hook.result.current.status).toBe("connecting");
  const successor = LocalSocket.latest;
  void act(() =>
    successor.receive({
      operation: "entry",
      state: {
        ...qualifier,
        roundId: "final-1",
        roundNumber: 2,
        qualifier: { phase: "finals", ownStatus: "eliminated", standings: [] },
      },
    })
  );
  expect(hook.result.current.view).toMatchObject({
    seatId: "original-seat",
    canGuess: false,
    qualifier: { phase: "finals", ownStatus: "eliminated" },
  });
  void act(() => hook.result.current.send({ operation: "search", keyword: "no" }));
  expect(successor.send).not.toHaveBeenCalled();
});

test("invalid fresh qualifier payload fails closed instead of retaining old standings", () => {
  vi.stubGlobal("WebSocket", LocalSocket);
  const hook = renderHook(() => useCEEPrivateMatchPlayer("fixed"));
  const socket = LocalSocket.latest;
  void act(() => socket.receive({ operation: "entry", state: qualifier }));
  void act(() =>
    socket.receive({
      operation: "entry",
      state: {
        ...qualifier,
        qualifier: { phase: "bogus", standings: [] },
      },
    })
  );
  expect(hook.result.current.status).toBe("offline");
  expect(hook.result.current.view).toBeNull();
});
test.each([true, false])(
  "a click during a pending poll is bound to its original round: same=%s",
  async (same) => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", LocalSocket);
    const hook = renderHook(() => useCEEPrivateMatchPlayer("fixed"));
    const ws = LocalSocket.latest;
    void act(() => ws.receive({ operation: "entry", state: qualifier }));
    void act(() => vi.advanceTimersByTime(2001));
    expect(ws.send).toHaveBeenCalledTimes(1);
    let accepted!: Promise<boolean>;
    void act(() => {
      accepted = hook.result.current.submitCharacter(9);
    });
    expect(hook.result.current.pending).toBe(true);
    expect(ws.send).toHaveBeenCalledTimes(1);
    void act(() =>
      ws.receive({
        operation: "entry",
        state: same ? qualifier : { ...qualifier, roundId: "next", roundNumber: 2 },
      })
    );
    if (same) {
      expect(ws.send).toHaveBeenLastCalledWith(
        JSON.stringify({ operation: "guess", roundId: qualifier.roundId, characterId: 9 })
      );
      void act(() => ws.receive({ operation: "entry", state: qualifier }));
      expect(hook.result.current.pending).toBe(true);
      void act(() => ws.receive({ operation: "guess", state: { ...qualifier, attempts: 1 } }));
    }
    expect(await accepted).toBe(same);
    expect(ws.send).toHaveBeenCalledTimes(same ? 2 : 1);
    expect(hook.result.current.pending).toBe(false);
  }
);

test("next game may reset numbering; old series snapshots and queued game-one guesses cannot overwrite or enter game two", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", LocalSocket);
  const hook = renderHook(() => useCEEPrivateMatchPlayer("fixed"));
  const s = LocalSocket.latest;
  const state = (game: number, revision: number, round: number) => ({
    ...qualifier,
    qualifier: undefined,
    duel: {
      phase: "regulation",
      scores: [0, 0],
      overtimeTotal: [0, 0],
      overtimeMode: "race",
      overtimeBlock: 0,
      winner: null,
    },
    duelSeries: {
      bestOf: 3,
      wins: game === 1 ? [0, 0] : [1, 0],
      game,
      revision,
      phase: "playing",
      winner: null,
    },
    roundId: "same-local-id",
    roundNumber: round,
  });
  void act(() => s.receive({ operation: "entry", state: state(1, 0, 5) }));
  void act(() => vi.advanceTimersByTime(2000));
  let submitted!: Promise<boolean>;
  void act(() => {
    submitted = hook.result.current.submitCharacter(3);
  });
  void act(() => s.receive({ operation: "entry", state: state(2, 2, 1) }));
  expect(await submitted).toBe(false);
  void act(() => s.receive({ operation: "entry", state: state(1, 1, 6) }));
  expect(hook.result.current.view?.duel?.series?.game).toBe(2);
  expect(s.send).toHaveBeenCalledTimes(1);
});
