import { createCEEPublicGuessNameIndex } from "../src/application/CEEPrivateMatchBroadcastNames";
import { expandRoom } from "../src/application/CEERoomSnapshots";
import { readCEEPrivateMatchNativeClosure } from "../src/application/CEEPrivateMatchNativeClosure";
import { ceeTestHarness, character } from "./CEENativeFixtures";
import { expect, test } from "bun:test";
import { Elysia } from "elysia";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import {
  advanceCEEMatchBroadcast,
  captureCEEMatchBroadcastSettlement,
  type CEEMatchBroadcastSnapshot,
} from "../src/application/CEEPrivateMatchBroadcastProjection";
import {
  createCEEMatchLifecycle,
  openCEEMatchQuestion,
  settleCEEMatchQuestion,
} from "../src/domain/CEEMatchLifecycle";
import { createCEEMatchRoster } from "../src/domain/CEEMatchRoster";
import {
  createCEEMatchDuel,
  getCEEDuelScore,
  settleCEEDuelQuestion,
} from "../src/domain/CEEMatchDuel";
import { ceePrivateMatchBroadcastRoutes } from "../src/transport/routes/CEEPrivateMatchBroadcast";
import { createAccountTestApp } from "./AccountFixtures";

test("host broadcast remains safe through live play, partial finish, close and next question", async () => {
  const { service, signIn } = createAccountTestApp();
  const login = async (qq: string, name: string) => {
    const { response, cookie } = await signIn(qq, name);
    expect(response.status).toBe(200);
    const userId = await service.currentUserId(new Headers({ cookie }));
    if (!userId) throw new Error("Fixture sign-in failed");
    return { userId, cookie };
  };
  const host = await login("100000201", "Host");
  const player = await login("100000202", "Entrant");
  const matchId = "broadcast-match";
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: host.userId,
    refereeUserIds: [],
    entrants: [{ userId: player.userId, seatId: "private-seat" }],
  });
  const access = new CEEPrivateMatchAccess(service, (id) => (id === matchId ? roster : null));
  let duel = createCEEMatchDuel();
  let snapshot: CEEMatchBroadcastSnapshot | undefined;
  let reads = 0;
  const app = new Elysia().use(
    ceePrivateMatchBroadcastRoutes(access, () => {
      reads++;
      return snapshot ?? null;
    })
  );
  const request = (cookie: string) =>
    app.handle(
      new Request(`http://localhost/api/cee/private-matches/${matchId}/broadcast-readout`, {
        headers: { cookie },
      })
    );
  const hostRead = async () => {
    const reply = await request(host.cookie);
    expect(reply.status).toBe(200);
    expect(reply.headers.get("cache-control")).toBe("private, no-store");
    return reply.json();
  };
  const h = ceeTestHarness();
  try {
    const a = await h.create();
    const b = await h.join("B");
    await h.configure(a, { nonstopMode: true });
    await h.ready(b);
    await h.send(a, "cee.game.start", {});
    const room = () => {
      const stored = h.service.exportSnapshots()[0];
      const current = stored && expandRoom(stored, h.now(), 0);
      if (!current?.round) throw new Error("Expected live native round");
      return { current, id: current.round.id };
    };
    const { current: nativeRoom, id: questionId } = room();
    let lifecycle = createCEEMatchLifecycle({
      matchId,
      roomId: nativeRoom.id,
      startAt: 10,
      endAt: 40,
      drainGraceMs: 5,
    });
    const answerLabel = character(1).nameCn || character(1).name;
    const scores = () =>
      getCEEDuelScore(duel).map((score, i) => ({
        label: i === 0 ? "Red" : "Blue",
        score,
        matchPoint: false,
      }));
    const approvedLabelsByPlayerId = new Map([
      [a.id!, "Red"],
      [b.id!, "Blue"],
    ]);
    const reviewed = new Set<string>();
    const reviewLatest = () => {
      const guess = room().current.round?.guesses.at(-1);
      if (!guess) throw new Error("Native guess was not accepted");
      reviewed.add(guess.id);
      return guess;
    };
    const publish = (
      revision: number,
      now: number,
      settlement?: ReturnType<typeof captureCEEMatchBroadcastSettlement>,
      release?: true,
      includeLive = true
    ) => {
      snapshot = advanceCEEMatchBroadcast(snapshot, {
        lifecycle,
        now,
        revision,
        settlement,
        release,
        live: includeLive
          ? {
              room: room().current,
              approvedLabelsByPlayerId,
              publicGuessNames: createCEEPublicGuessNameIndex(
                [1, 2, 3, 4].map((id) => character(id))
              ),
              publicFeedback: ["gender"],
              isPublished: (id: string) => reviewed.has(id),
            }
          : undefined,
      });
    };
    lifecycle = openCEEMatchQuestion(lifecycle, { questionId, now: 11 });
    publish(1, 11);
    expect((await request(player.cookie)).status).toBe(404);
    expect((await request("")).status).toBe(404);
    expect(reads).toBe(0);
    const live = { matchId, revision: 1, phase: "open", scores: [] };
    expect(await hostRead()).toEqual(live);

    await h.guess(a, 2);
    publish(2, 11);
    expect((await hostRead()).liveGuesses ?? []).toEqual([]);
    const wrong = reviewLatest();
    publish(3, 11);
    expect(room().current.phase).toBe("guessing");
    expect(approvedLabelsByPlayerId.get(wrong.playerId)).toBe("Red");
    const shown = (await hostRead()).liveGuesses;
    expect(shown).toEqual([
      {
        entrantLabel: "Red",
        kind: "wrong",
        characterLabel: character(2).nameCn,
        feedback: { gender: wrong.feedback.gender.comparison },
      },
    ]);

    // A single side's completion is neither round settlement nor a broadcast publication.
    await h.guess(a, 1);
    expect(room().current.round?.winners).toHaveLength(1);
    expect(readCEEPrivateMatchNativeClosure(room().current, nativeRoom.id, questionId)).toBeNull();
    reviewLatest();
    publish(4, 11);
    expect(await hostRead()).toEqual({
      ...live,
      revision: 4,
      liveGuesses: [...shown, { entrantLabel: "Red", kind: "complete" }],
    });
    await h.guess(b, 3);
    const blueWrong = reviewLatest();
    publish(5, 11);
    expect((await hostRead()).liveGuesses).toEqual([
      ...shown,
      { entrantLabel: "Red", kind: "complete" },
      {
        entrantLabel: "Blue",
        kind: "wrong",
        characterLabel: character(3).nameCn,
        feedback: { gender: blueWrong.feedback.gender.comparison },
      },
    ]);
    expect(() => captureCEEMatchBroadcastSettlement(room().current, lifecycle, scores())).toThrow();
    await h.guess(b, 1);
    const closure = readCEEPrivateMatchNativeClosure(room().current, nativeRoom.id, questionId);
    if (!closure) throw new Error("Expected explicit native closure");
    expect(closure).toEqual({ roomId: nativeRoom.id, roundId: questionId });
    lifecycle = settleCEEMatchQuestion(lifecycle, { questionId, now: 12 });
    duel = settleCEEDuelQuestion(duel, 1, ["exact", "exact"]).state;
    const settled = captureCEEMatchBroadcastSettlement(room().current, lifecycle, scores());
    publish(6, 12, settled, undefined, false);
    expect(await hostRead()).toEqual({
      matchId,
      revision: 6,
      phase: "open",
      scores: scores(),
      revealableQuestionNumber: 1,
    });
    publish(7, 12, settled, true, false);
    const closed = {
      matchId,
      revision: 7,
      phase: "open",
      scores: scores(),
      releasedQuestion: { number: 1, answerLabel },
    };
    expect(await hostRead()).toEqual(closed);
    expect(await hostRead()).toEqual(closed);
    lifecycle = openCEEMatchQuestion(lifecycle, { questionId: "private-question-2", now: 13 });
    publish(8, 13, undefined, undefined, false);
    expect(await hostRead()).toEqual({ matchId, revision: 8, phase: "open", scores: scores() });
  } finally {
    h.service.close();
  }
});
