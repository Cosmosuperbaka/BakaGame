import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, matchRoutes, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";

import { CEEPrivateMatchBroadcastOperator } from "./CEEPrivateMatchBroadcastOperator";
import { createCEEPrivateMatchBroadcastPreviewRoutes } from "@/config/CEEPrivateBroadcastPreviewRoutes";
import { getCEEPrivateMatchBroadcastPreviewPath } from "@/lib/CEEPrivateBroadcastPaths";

afterEach(() => vi.unstubAllGlobals());

it("keeps the preview outside the default tree and builds only a relative uncredentialed link", () => {
  const path = getCEEPrivateMatchBroadcastPreviewPath("fixture-match");
  expect(path).toBe("/private-tools/cee/matches/fixture-match/broadcast-preview");
  expect(getCEEPrivateMatchBroadcastPreviewPath("../admin?token=bad")).toBeNull();
  expect(matchRoutes(createCEEPrivateMatchBroadcastPreviewRoutes(), path!)).toBeNull();
  expect(matchRoutes(createCEEPrivateMatchBroadcastPreviewRoutes(true), path!)).toHaveLength(1);
});

it("only shows copy affordance after private entry confirms this match owner", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ role: "referee", matchId: "ref" }))
    .mockResolvedValueOnce(Response.json({ role: "owner", matchId: "onsite", roomId: "private" }));
  vi.stubGlobal("fetch", fetch);
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    const { rerender } = render(<CEEPrivateMatchBroadcastOperator matchId="ref" />);
    expect(fetch).not.toHaveBeenCalled();
    rerender(<CEEPrivateMatchBroadcastOperator enabled matchId="ref" />);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<CEEPrivateMatchBroadcastOperator enabled matchId="onsite" />);
    fireEvent.click(await screen.findByRole("button", { name: "复制预览链接" }));
    expect(writeText).toHaveBeenCalledWith("/private-tools/cee/matches/onsite/broadcast-preview");
    expect(await screen.findByRole("status")).toHaveTextContent("已复制");
  } finally {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("opens presence only on the explicit capture route and waits for capture-ready before readonly fetch", async () => {
  const seen: string[] = [];
  const connections: CaptureSocket[] = [];
  class CaptureSocket extends EventTarget {
    send = vi.fn();
    close = vi.fn();
    constructor(url: URL) {
      super();
      seen.push(url.pathname);
      connections.push(this);
    }
  }
  vi.stubGlobal("WebSocket", CaptureSocket);
  const fetch = vi.fn().mockImplementation(async () =>
    Response.json({
      matchId: "fixture-match",
      revision: 1,
      phase: "open",
      scores: [],
    })
  );
  vi.stubGlobal("fetch", fetch);
  const routes = createCEEPrivateMatchBroadcastPreviewRoutes(true);
  const router = createMemoryRouter(routes, {
    initialEntries: ["/private-tools/cee/matches/fixture-match/broadcast-preview"],
  });
  const { unmount } = render(<RouterProvider router={router} />);
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      "/api/cee/private-matches/fixture-match/broadcast-readout",
      expect.anything()
    )
  );
  expect(seen).toEqual([]);
  fetch.mockClear();
  await act(() => router.navigate("/private-tools/cee/matches/fixture-match/capture-preview"));
  expect(seen).toEqual(["/api/cee/private-matches/fixture-match/capture-socket"]);
  expect(fetch).not.toHaveBeenCalled();
  await act(() =>
    connections[0].dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({ operation: "entry" }),
      })
    )
  );
  expect(fetch).not.toHaveBeenCalled();
  await act(() =>
    connections[0].dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({ operation: "capture-ready" }),
      })
    )
  );
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      "/api/cee/private-matches/fixture-match/capture-readout",
      expect.anything()
    )
  );
  expect(connections[0].send).not.toHaveBeenCalled();
  unmount();
  expect(connections[0].close).toHaveBeenCalledOnce();
});
