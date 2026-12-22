import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useCEEPrivateMatchOrganizer } from "./UseCEEPrivateMatchOrganizer";
class Socket {
  static OPEN = 1;
  static current: Socket;
  readyState = 1;
  onmessage: ((e: { data: string }) => void) | null = null;
  send = vi.fn();
  close = vi.fn();
  constructor() {
    Socket.current = this;
  }
}
afterEach(() => vi.unstubAllGlobals());
test("owner's next-game action pins the server revision, won't double send even if outcome is unknown", async () => {
  vi.stubGlobal("WebSocket", Socket);
  const requests = vi.fn(async (_url: string, init: RequestInit) =>
    init.method === "POST"
      ? new Response(null, { status: 503 })
      : Response.json({ matchId: "m", role: "owner", roomId: "r" })
  );
  vi.stubGlobal("fetch", requests);
  const hook = renderHook(() => useCEEPrivateMatchOrganizer("m", 0));
  await waitFor(() => expect(Socket.current?.onmessage).toBeTypeOf("function"));
  act(() =>
    Socket.current.onmessage!({
      data: JSON.stringify({
        operation: "entry",
        state: {
          matchId: "m",
          role: "owner",
          roomId: "r",
          phase: "settled",
          matchPhase: "open",
          roundNumber: 2,
          roundId: "q",
          duel: {
            phase: "finished",
            scores: [3, 0],
            overtimeTotal: [0, 0],
            overtimeMode: "race",
            overtimeBlock: 0,
            winner: 0,
          },
          duelSeries: {
            bestOf: 3,
            game: 1,
            wins: [1, 0],
            phase: "between-games",
            winner: null,
            revision: 9,
          },
        },
      }),
    })
  );
  act(() => {
    hook.result.current.nextDuelGame();
    hook.result.current.nextDuelGame();
  });
  await waitFor(() => expect(hook.result.current.advanceNotice).toContain("未确认"));
  act(() => hook.result.current.nextDuelGame());
  const posts = requests.mock.calls.filter(([, o]) => o.method === "POST");
  expect(posts).toHaveLength(1);
  expect(posts[0][0]).toBe("/api/cee/private-matches/m/next-duel-game");
  const body = posts[0][1].body;
  if (typeof body !== "string") throw new Error("Expected JSON request body");
  expect(JSON.parse(body)).toEqual({ game: 1, expectedRevision: 9 });
});
