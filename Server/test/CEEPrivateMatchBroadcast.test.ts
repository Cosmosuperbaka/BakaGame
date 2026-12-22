import { expect, test } from "bun:test";
import { Elysia } from "elysia";

import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { ceePrivateMatchBroadcastRoutes } from "../src/transport/routes/CEEPrivateMatchBroadcast";

test("organizer broadcast preview admits only this match's owner and allowlists every field", async () => {
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (h) => h.get("cookie") },
    (matchId) =>
      matchId === "test-match"
        ? {
            matchId,
            grant: (id) =>
              id === "owner"
                ? { role: "owner" }
                : id === "referee"
                  ? { role: "referee" }
                  : id === "player"
                    ? { role: "player", seatId: "seat" }
                    : undefined,
          }
        : null
  );
  let reads = 0;
  let fail = false;
  let live = false;
  let eligible = false;
  const snapshot = {
    matchId: "test-match",
    revision: 1,
    phase: "open" as const,
    scores: [{ label: "A", score: 1, matchPoint: false, accountId: "never" }],
    releasedQuestion: { number: 1, answerLabel: "revealed", questionId: "never" },
    nextAnswer: "never",
  };
  const app = new Elysia().use(
    ceePrivateMatchBroadcastRoutes(access, () => {
      reads++;
      if (fail) throw new Error("private exception");
      return live
        ? {
            ...snapshot,
            revealableQuestionNumber: 1,
            liveGuesses: [
              {
                entrantLabel: "A",
                kind: "complete" as const,
                characterLabel: "never",
                avatar: "never",
              },
              {
                entrantLabel: "B",
                kind: "wrong" as const,
                characterLabel: "Visible",
                feedback: { rating: "+" as const, value: "never" },
                accountId: "never",
              },
            ],
          }
        : eligible
          ? { ...snapshot, releasedQuestion: undefined, revealableQuestionNumber: 1 }
          : snapshot;
    })
  );
  const request = (id: string, match = "test-match") =>
    new Request(`http://localhost/api/cee/private-matches/${match}/broadcast-readout`, {
      headers: { ...(id ? { cookie: id } : {}), "x-user-id": "owner" },
    });
  for (const no of [
    request(""),
    request("player"),
    request("referee"),
    request("owner", "unknown"),
  ]) {
    const resp = await app.handle(no);
    expect(resp.status).toBe(404);
    expect(resp.headers.get("cache-control")).toBe("private, no-store");
    expect(await resp.json()).toEqual({ error: "not_found" });
  }
  expect(reads).toBe(0);
  const grant = await app.handle(request("owner"));
  expect(grant.status).toBe(200);
  expect(grant.headers.get("cache-control")).toBe("private, no-store");
  expect(await grant.json()).toEqual({
    matchId: "test-match",
    revision: 1,
    phase: "open",
    scores: [{ label: "A", score: 1, matchPoint: false }],
    releasedQuestion: { number: 1, answerLabel: "revealed" },
  });
  live = true;
  const ongoing = await app.handle(request("owner"));
  expect(await ongoing.json()).toEqual({
    matchId: "test-match",
    revision: 1,
    phase: "open",
    scores: [{ label: "A", score: 1, matchPoint: false }],
    liveGuesses: [
      { entrantLabel: "A", kind: "complete" },
      { entrantLabel: "B", kind: "wrong", characterLabel: "Visible", feedback: { rating: "+" } },
    ],
  });
  live = false;
  eligible = true;
  const eligibleReply = await app.handle(request("owner"));
  expect(await eligibleReply.json()).toMatchObject({ revealableQuestionNumber: 1 });
  fail = true;
  const failed = await app.handle(request("owner"));
  expect(failed.status).toBe(404);
  expect(failed.headers.get("cache-control")).toBe("private, no-store");
  expect(await failed.json()).toEqual({ error: "not_found" });
});

test("dedicated capture readout requires its own grant and strips pause/private release authority", async () => {
  let reads = 0;
  let allow = true;
  let pause = true;
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("fixture") },
    () => ({
      matchId: "capture-match",
      grant: (id) => (id === "owner" ? { role: "owner" } : undefined),
    })
  );
  const app = new Elysia().use(
    ceePrivateMatchBroadcastRoutes(
      access,
      async () => {
        reads++;
        const internalPause = {
          state: "paused" as const,
          missingCount: 1,
          remainingMs: 6_000,
          missingLabels: ["Approved"],
          id: "private-seat",
          canResume: true,
          resumeAt: 99,
        };
        return {
          matchId: "capture-match",
          revision: 1,
          phase: "open",
          scores: [],
          ...(pause
            ? {
                pause: internalPause,
                releasedQuestion: { number: 2, answerLabel: "unreleased" },
              }
            : {}),
          revealableQuestionNumber: 2,
        };
      },
      (headers, match) => allow && match === "capture-match" && headers.get("fixture") === "camera"
    )
  );

  const get = (id: string, endpoint: string) =>
    app.handle(
      new Request(`http://localhost/api/cee/private-matches/capture-match/${endpoint}`, {
        headers: { fixture: id },
      })
    );
  expect((await get("owner", "capture-readout")).status).toBe(404);
  expect((await get("camera", "broadcast-readout")).status).toBe(404);
  expect(reads).toBe(0);
  const visible = await get("camera", "capture-readout");
  expect(visible.status).toBe(200);
  expect(visible.headers.get("cache-control")).toBe("private, no-store");
  expect(await visible.json()).toEqual({
    matchId: "capture-match",
    revision: 1,
    phase: "open",
    scores: [],
    pause: { state: "paused", missingCount: 1, remainingMs: 6_000, missingLabels: ["Approved"] },
  });
  pause = false;
  expect(await (await get("owner", "broadcast-readout")).json()).toHaveProperty(
    "revealableQuestionNumber",
    2
  );
  expect(await (await get("camera", "capture-readout")).json()).not.toHaveProperty(
    "revealableQuestionNumber"
  );
  allow = false;
  expect((await get("camera", "capture-readout")).status).toBe(404);
  expect(reads).toBe(3);
});
