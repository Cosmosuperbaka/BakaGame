import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useCEEPrivateMatchAdjudication } from "./UseCEEPrivateMatchAdjudication";

afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

const cursor = (revision = 4, roundId = "round") =>
  Response.json({ roundId, revision, bpResetEpoch: 1, canReset: true, canReveal: true });

it("recovers an ambiguously committed action across reload by receipt, without posting again", async () => {
  let committed: { operationId: string; roundId: string; expectedRevision: number } | undefined;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/adjudication")) return cursor(committed ? 5 : 4);
    if (url.endsWith("/bp-reset")) {
      if (typeof init?.body !== "string") throw new Error("Expected JSON request body");
      committed = JSON.parse(init.body);
      throw new Error("response connection closed after commit");
    }
    if (committed && url.endsWith(`/adjudication/receipts/${committed.operationId}`))
      return Response.json({
        kind: "bp-reset",
        operationId: committed.operationId,
        revision: 5,
        bpResetEpoch: 2,
      });
    throw new Error("unexpected test request");
  });
  vi.stubGlobal("fetch", fetchMock);
  const first = renderHook(() => useCEEPrivateMatchAdjudication("fixed"));
  await waitFor(() => expect(first.result.current.status).toBe("ready"));
  await act(async () => {
    await first.result.current.submit("bp-reset");
  });
  expect(first.result.current.outcome).toBe("unknown");
  expect(first.result.current.pending?.operationId).toBe(committed?.operationId);
  first.unmount();
  const again = renderHook(() => useCEEPrivateMatchAdjudication("fixed"));
  await waitFor(() => expect(again.result.current.status).toBe("ready"));
  expect(again.result.current.pending?.operationId).toBe(committed?.operationId);
  await act(async () => {
    await again.result.current.retry();
  });
  expect(again.result.current.outcome).toBe("success");
  expect(again.result.current.outcomeKind).toBe("bp-reset");
  expect(again.result.current.outcomeRoundId).toBe("round");
  expect(again.result.current.pending).toBeNull();
  expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/bp-reset"))).toHaveLength(1);
  expect(sessionStorage.length).toBe(0);
});

it("receipt absent: only retry exact pinned operation on fresh authorized unchanged cursor", async () => {
  const posts: string[] = [];
  let blocked = true;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/adjudication")) return cursor();
    if (url.includes("/receipts/")) return new Response(null, { status: 404 });
    if (url.endsWith("/broadcast-release")) {
      if (typeof init?.body !== "string") throw new Error("Expected JSON request body");
      posts.push(init.body);
      if (blocked) return new Response(null, { status: 503 });
      const op = JSON.parse(init.body);
      return Response.json({
        kind: "answer-publish",
        operationId: op.operationId,
        roundId: "round",
        revision: 5,
        bpResetEpoch: 1,
      });
    }
    throw new Error("unexpected test request");
  });
  vi.stubGlobal("fetch", fetchMock);
  const hook = renderHook(() => useCEEPrivateMatchAdjudication("fixed"));
  await waitFor(() => expect(hook.result.current.status).toBe("ready"));
  await act(async () => {
    await hook.result.current.submit("answer-publish");
  });
  expect(hook.result.current.outcome).toBe("unknown");
  await act(async () => {
    await hook.result.current.submit("bp-reset");
  });
  expect(posts).toHaveLength(1);
  blocked = false;
  await act(async () => {
    await hook.result.current.retry();
  });
  expect(posts).toHaveLength(2);
  expect(posts[0]).toBe(posts[1]);
  expect(hook.result.current.outcome).toBe("success");
});

it("fresh revision mismatch stops before posting; initial legacy absence remains unsupported", async () => {
  let reads = 0;
  const fetchMock = vi.fn(async (url: string) => {
    if (url.includes("/ordinary/")) return new Response(null, { status: 404 });
    if (!url.endsWith("/adjudication")) throw new Error("unplanned mutation");
    return cursor(++reads === 1 ? 4 : 6);
  });
  vi.stubGlobal("fetch", fetchMock);
  const hook = renderHook(({ id }) => useCEEPrivateMatchAdjudication(id), {
    initialProps: { id: "new" },
  });
  await waitFor(() => expect(hook.result.current.status).toBe("ready"));
  await act(async () => {
    await hook.result.current.submit("bp-reset");
  });
  expect(hook.result.current.outcome).toBe("denied");
  expect(hook.result.current.outcomeRoundId).toBe("round");
  expect(fetchMock.mock.calls).toHaveLength(2);
  hook.rerender({ id: "ordinary" });
  await waitFor(() => expect(hook.result.current.status).toBe("unsupported"));
  expect(hook.result.current.pending).toBeNull();
});
