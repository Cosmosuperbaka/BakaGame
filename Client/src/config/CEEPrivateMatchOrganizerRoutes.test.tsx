import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, matchRoutes, RouterProvider } from "react-router";
import { afterEach, expect, test, vi } from "vitest";

import { createCEEPrivateMatchOrganizerRoutes } from "./CEEPrivateMatchOrganizerRoutes";

const path = "/private-tools/cee/matches/fixture/organizer";
const roomId = "fixed-room";

class NativeSocket {
  static readonly OPEN = 1;
  static current: NativeSocket | undefined;
  readonly readyState = NativeSocket.OPEN;
  readonly send = vi.fn();
  readonly close = vi.fn();
  onmessage?: (event: { data: string }) => void;

  readonly address: URL;

  constructor(address: URL) {
    this.address = address;
    NativeSocket.current = this;
  }

  report(
    operation: "entry" | "open" | "resume",
    phase: "waiting" | "guessing" | "settled",
    roundNumber = 1,
    pause?: object
  ) {
    act(() => {
      this.onmessage?.({
        data: JSON.stringify({
          operation,
          state: {
            matchId: "fixture",
            roomId,
            role: "owner",
            phase,
            matchPhase: "open",
            roundNumber,
            pause,
          },
        }),
      });
    });
  }
}

function mount() {
  const router = createMemoryRouter(createCEEPrivateMatchOrganizerRoutes(true), {
    initialEntries: [path],
  });
  render(<RouterProvider router={router} />);
}

afterEach(() => {
  vi.unstubAllGlobals();
  NativeSocket.current = undefined;
});

test("organizer remains outside the ordinary routes and player sessions cannot open its socket", async () => {
  expect(matchRoutes(createCEEPrivateMatchOrganizerRoutes(), path)).toBeNull();
  const fetch = vi
    .fn()
    .mockImplementation(async () => Response.json({ role: "player", matchId: "fixture", roomId }));
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("WebSocket", NativeSocket);
  mount();
  expect(await screen.findByText("无法打开此比赛房间。")).toBeInTheDocument();
  expect(NativeSocket.current).toBeUndefined();
  expect(screen.queryByRole("button", { name: "开始本题" })).toBeNull();
});

test("fixed owner session starts only via native socket and publishes only a settled readout revision", async () => {
  let sealedReadout = false;
  const fetch = vi.fn().mockImplementation(async (url: string, options?: RequestInit) => {
    if (url.endsWith("/broadcast-release") && options?.method === "POST") {
      return new Response(null, { status: 204 });
    }
    if (url.endsWith("/adjudication")) return new Response(null, { status: 404 });
    if (url.endsWith("/broadcast-readout")) {
      return Response.json({
        matchId: "fixture",
        revision: 72,
        phase: "open",
        scores: [],
        ...(sealedReadout ? { revealableQuestionNumber: 1 } : {}),
      });
    }
    return Response.json({ role: "owner", matchId: "fixture", roomId });
  });
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("WebSocket", NativeSocket);
  mount();
  await waitFor(() => expect(NativeSocket.current).toBeDefined());
  const socket = NativeSocket.current!;
  expect(socket.address.pathname).toBe("/api/cee/private-matches/fixture/socket");
  socket.report("entry", "waiting", 0);
  expect(await screen.findByRole("button", { name: "发布本题答案" })).toBeDisabled();
  expect(screen.getByText("锦标赛")).toBeInTheDocument();
  const streamSettings = screen.getByRole("button", { name: "转播设置" });
  expect(streamSettings).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(streamSettings);
  expect(streamSettings).toHaveAttribute("aria-expanded", "true");
  expect(await screen.findByRole("heading", { name: "私密转播预览" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "开始本题" }));
  expect(socket.send).toHaveBeenLastCalledWith(JSON.stringify({ operation: "open" }));
  socket.report("open", "guessing");
  expect(screen.getByRole("button", { name: "发布本题答案" })).toBeDisabled();
  await waitFor(
    () => expect(socket.send).toHaveBeenLastCalledWith(JSON.stringify({ operation: "entry" })),
    { timeout: 3000 }
  );
  socket.report("entry", "settled");
  const reveal = screen.getByRole("button", { name: "发布本题答案" });
  expect(reveal).toBeDisabled();
  sealedReadout = true;
  await waitFor(() => expect(reveal).toBeEnabled(), { timeout: 3500 });
  fireEvent.click(reveal);
  expect(await screen.findByText("本题答案已发布到转播画面。")).toBeInTheDocument();
  expect(fetch).toHaveBeenCalledWith(
    "/api/cee/private-matches/fixture/broadcast-release",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ expectedRevision: 72 }),
      credentials: "same-origin",
    })
  );
  expect(screen.getByRole("link", { name: "打开转播预览" })).toHaveAttribute(
    "href",
    "/private-tools/cee/matches/fixture/broadcast-preview"
  );
});

test("owner sends native resume only after official synchronization and waits for count-in", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockImplementation(async () => Response.json({ role: "owner", matchId: "fixture", roomId }))
  );
  vi.stubGlobal("WebSocket", NativeSocket);
  mount();
  await waitFor(() => expect(NativeSocket.current).toBeDefined());
  const socket = NativeSocket.current!;
  socket.report("entry", "guessing", 1, {
    state: "paused",
    missingCount: 1,
    serverNow: 500,
    canResume: false,
  });
  expect(await screen.findByText("比赛已暂停")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "继续比赛" })).toBeNull();
  expect(screen.getByRole("button", { name: "开始本题" })).toBeDisabled();
  await waitFor(
    () => expect(socket.send).toHaveBeenLastCalledWith(JSON.stringify({ operation: "entry" })),
    { timeout: 3000 }
  );
  socket.report("entry", "guessing", 1, {
    state: "paused",
    missingCount: 0,
    serverNow: 800,
    canResume: true,
  });
  fireEvent.click(await screen.findByRole("button", { name: "继续比赛" }));
  expect(socket.send).toHaveBeenLastCalledWith(JSON.stringify({ operation: "resume" }));
  expect(screen.getByText("比赛已暂停")).toBeInTheDocument();
  socket.report("resume", "guessing", 1, {
    state: "resuming",
    missingCount: 0,
    serverNow: 805,
    resumeAt: 3805,
    canResume: false,
  });
  expect(screen.getByText("即将恢复")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "继续比赛" })).toBeNull();
});
