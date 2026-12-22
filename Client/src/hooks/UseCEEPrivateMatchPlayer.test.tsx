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
  act(() => abandoned.receive({ operation: "entry", state: qualifier }));
  expect(hook.result.current.view?.qualifier?.phase).toBe("qualifier");

  act(() =>
    hook.result.current.send({ operation: "guess", roundId: "qualified-1", characterId: 3 })
  );
  expect(hook.result.current.pending).toBe(true);
  act(() => vi.advanceTimersByTime(10_050));
  expect(abandoned.send).toHaveBeenCalledTimes(1);
  expect(abandoned.close).toHaveBeenCalledTimes(1);
  expect(hook.result.current.status).toBe("offline");
  expect(hook.result.current.view).toBeNull();
  expect(hook.result.current.results).toEqual([]);
  act(() => abandoned.receive({ operation: "entry", state: qualifier }));
  expect(hook.result.current.view).toBeNull();

  act(() => hook.result.current.reconnect());
  expect(hook.result.current.status).toBe("connecting");
  const successor = LocalSocket.latest;
  act(() =>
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
  act(() => hook.result.current.send({ operation: "search", keyword: "no" }));
  expect(successor.send).not.toHaveBeenCalled();
});

test("invalid fresh qualifier payload fails closed instead of retaining old standings", () => {
  vi.stubGlobal("WebSocket", LocalSocket);
  const hook = renderHook(() => useCEEPrivateMatchPlayer("fixed"));
  const socket = LocalSocket.latest;
  act(() => socket.receive({ operation: "entry", state: qualifier }));
  act(() =>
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
