import { createCEEPublicGuessNameIndex } from "../src/application/CEEPrivateMatchBroadcastNames";
import { expect, test } from "bun:test";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchLiveBroadcast } from "../src/application/CEEPrivateMatchLiveBroadcast";
import { CEEPrivateMatchRuntime } from "../src/application/CEEPrivateMatchRuntime";
import { createCEEMatchRoster } from "../src/domain/CEEMatchRoster";
import { createDefaultCEESettings } from "../src/shared/CEE";
import { ceePrivateMatchBroadcastRoutes } from "../src/transport/routes/CEEPrivateMatchBroadcast";
import { character } from "./CEENativeFixtures";

test("owner can read the actual private runtime's live broadcast and explicitly release only a sealed answer", async () => {
  const matchId = "event";
  const entrants = [
    { userId: "p1", seatId: "registered-1", teamId: "internal-red" },
    { userId: "p2", seatId: "registered-2", teamId: "internal-blue" },
  ];
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: "owner",
    refereeUserIds: ["referee"],
    entrants,
  });
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("fixture") },
    () => roster
  );
  const headers = (userId: string) => new Headers({ fixture: userId });
  let now = 10;
  const runtime = new CEEPrivateMatchRuntime({
    matchId,
    roomId: "fixed",
    access,
    seats: entrants.map(({ seatId, teamId }) => ({ seatId, teamId, name: "non-broadcast name" })),
    duel: { teams: ["internal-red", "internal-blue"], rules: { matchPoint: 3 } },
    pickAnswer: async () => character(1),
    getCharacter: async (id) => character(id),
    settings: { ...createDefaultCEESettings(2026), timeLimit: 0, syncMode: false, maxAttempts: 2 },
    catalog: { version: "1", seriesKeyFor: (id) => (id === 1 || id === 4 ? "answer" : "wrong") },
    now: () => now,
  });
  const broadcast = new CEEPrivateMatchLiveBroadcast({
    matchId,
    runtime,
    access,
    approvedLabelsByPlayerId: new Map([
      ["registered-1", "Red"],
      ["registered-2", "Blue"],
    ]),
    publicFeedback: ["gender"],
    publishAcceptedGuesses: true,
    publicGuessNames: createCEEPublicGuessNameIndex([1, 2, 3, 4].map((id) => character(id))),
    approvedDuelTeamLabels: new Map([
      ["internal-red", "Red"],
      ["internal-blue", "Blue"],
    ]),
    now: () => now,
  });
  let reads = 0;
  const app = ceePrivateMatchBroadcastRoutes(access, (id) => {
    reads++;
    return broadcast.read(id);
  });
  const request = (userId: string) =>
    app.handle(
      new Request("http://localhost/api/cee/private-matches/event/broadcast-readout", {
        headers: headers(userId),
      })
    );

  expect((await request("p1")).status).toBe(404);
  expect((await request("referee")).status).toBe(404);
  expect(reads).toBe(0);
  const initial = await (await request("owner")).json();
  expect(initial.scores).toEqual([
    { label: "Red", score: 0, matchPoint: false },
    { label: "Blue", score: 0, matchPoint: false },
  ]);
  const started = await runtime.open(headers("owner"));
  const roundId = started?.roundId;
  if (!roundId) throw new Error("Native round not started");
  await runtime.guess(headers("p1"), roundId, 2);
  await runtime.guess(headers("p1"), roundId, 1);
  const live = await (await request("owner")).json();
  expect(live.revision).toBeGreaterThan(initial.revision);
  expect(live.scores).toEqual(initial.scores);
  expect(JSON.stringify(live)).not.toContain("internal-red");
  expect(live.liveGuesses).toEqual([
    {
      entrantLabel: "Red",
      side: 0,
      kind: "wrong",
      characterLabel: character(2).nameCn || character(2).name,
      feedback: { gender: "yes" },
    },
    { entrantLabel: "Red", kind: "complete", side: 0 },
  ]);
  expect(JSON.stringify(live)).not.toContain("non-broadcast name");
  expect(await broadcast.release(headers("owner"), matchId, live.revision)).toBe(false);

  now++;
  await runtime.guess(headers("p2"), roundId, 4);
  await runtime.guess(headers("p2"), roundId, 3);
  const sealed = await (await request("owner")).json();
  expect(sealed.scores).toEqual([
    { label: "Red", score: 3, matchPoint: true },
    { label: "Blue", score: 1, matchPoint: false },
  ]);
  expect(sealed.releasedQuestion).toBeUndefined();
  expect(sealed.revealableQuestionNumber).toBe(1);
  expect(sealed.liveGuesses).toBeUndefined();
  expect(await broadcast.release(headers("p1"), matchId, sealed.revision)).toBe(false);
  expect(await broadcast.release(headers("owner"), matchId, live.revision)).toBe(false);
  expect(await broadcast.release(headers("owner"), matchId, sealed.revision)).toBe(true);
  const revealed = await (await request("owner")).json();
  expect(revealed.releasedQuestion).toEqual({
    number: 1,
    answerLabel: character(1).nameCn || character(1).name,
  });

  now++;
  await runtime.open(headers("owner"));
  const second = await (await request("owner")).json();
  expect(second.revision).toBeGreaterThan(revealed.revision);
  expect(second.releasedQuestion).toBeUndefined();
  expect(second.scores).toEqual(sealed.scores);
  expect(second.revealableQuestionNumber).toBeUndefined();
  expect((await (await request("owner")).json()).revision).toBe(second.revision);
});

test("qualification broadcast uses committed stage scores and never discloses a live exact answer or winner", async () => {
  const matchId = "qualification-event";
  const entrants = ["a", "b", "c"].map((id) => ({ userId: id, seatId: `private-${id}` }));
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: "owner",
    refereeUserIds: [],
    entrants,
  });
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("fixture") },
    () => roster
  );
  const headers = (id: string) => new Headers({ fixture: id });
  let now = 10;
  const runtime = new CEEPrivateMatchRuntime({
    matchId,
    roomId: "fixed-qualification",
    access,
    seats: entrants.map(({ seatId }) => ({ seatId, name: "private-name" })),
    qualifier: { questions: 1, matchPoint: 3 },
    pickAnswer: async () => character(1),
    getCharacter: async (id) => character(id),
    settings: { ...createDefaultCEESettings(2026), timeLimit: 0, maxAttempts: 1 },
    catalog: { version: "1", seriesKeyFor: (id) => (id === 1 || id === 2 ? "answer" : "wrong") },
    now: () => now,
  });
  const broadcast = new CEEPrivateMatchLiveBroadcast({
    matchId,
    runtime,
    access,
    approvedLabelsByPlayerId: new Map([
      ["private-a", "Alpha"],
      ["private-b", "Beta"],
      ["private-c", "Gamma"],
    ]),
    publishAcceptedGuesses: true,
    now: () => now,
  });
  const open = async () => {
    now++;
    const id = (await runtime.open(headers("owner")))?.roundId;
    if (!id) throw new Error("Expected open round");
    return id;
  };
  const guess = (player: string, round: string, characterId: number) =>
    runtime.guess(headers(player), round, characterId);
  expect(broadcast.read(matchId)?.scores.map((row) => row.score)).toEqual([0, 0, 0]);
  const qualifier = await open();
  await guess("a", qualifier, 1);
  await guess("b", qualifier, 2);
  await guess("c", qualifier, 3);
  expect(broadcast.read(matchId)?.scores.map((row) => row.score)).toEqual([0, 0]);
  const finals = await open();
  await guess("a", finals, 1);
  await guess("b", finals, 1);
  const eligible = broadcast.read(matchId);
  expect(eligible?.scores.map(({ score, matchPoint }) => [score, matchPoint])).toEqual([
    [3, true],
    [3, true],
  ]);

  const deciding = await open();
  await guess("b", deciding, 1);
  const live = broadcast.read(matchId);
  expect(live?.scores).toEqual(eligible?.scores);
  expect(live?.liveGuesses).toEqual([{ entrantLabel: "Beta", kind: "complete" }]);
  expect(live?.releasedQuestion).toBeUndefined();
  expect(live?.revealableQuestionNumber).toBeUndefined();
  expect(JSON.stringify(live)).not.toContain("private-");
  if (!live) throw new Error("Expected live readout");
  expect(await broadcast.release(headers("owner"), matchId, live.revision)).toBe(false);

  await guess("a", deciding, 3);
  const closed = broadcast.read(matchId);
  expect(closed?.scores.map(({ score, matchPoint }) => [score, matchPoint])).toEqual([
    [3, false],
    [6, false],
  ]);
  expect(closed?.releasedQuestion).toBeUndefined();
  expect(closed?.liveGuesses).toBeUndefined();
});

test("broadcast clock freezes, exposes only approved pause aliases, and discards a stale resume", async () => {
  const matchId = "pause-event";
  const entrants = [
    { userId: "first", seatId: "raw-seat-a", teamId: "raw-team-a" },
    { userId: "second", seatId: "raw-seat-b", teamId: "raw-team-b" },
  ];
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: "owner",
    refereeUserIds: [],
    entrants,
  });
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("fixture") },
    () => roster
  );
  const owner = new Headers({ fixture: "owner" });
  let now = 1_000;
  const runtime = new CEEPrivateMatchRuntime({
    matchId,
    roomId: "pause-fixed",
    access,
    seats: entrants.map(({ seatId, teamId }) => ({ seatId, teamId, name: "raw-profile-name" })),
    duel: { teams: ["raw-team-a", "raw-team-b"] },
    pickAnswer: async () => character(1),
    getCharacter: async (id) => character(id),
    settings: { ...createDefaultCEESettings(2026), timeLimit: 10, maxAttempts: 2 },
    catalog: { version: "1", seriesKeyFor: (id) => `series-${id}` },
    pauseOnDisconnect: true,
    pausePublicLabelsBySeat: new Map([["raw-seat-b", "Approved Blue"]]),
    now: () => now,
  });
  const broadcast = new CEEPrivateMatchLiveBroadcast({
    matchId,
    runtime,
    access,
    approvedLabelsByPlayerId: new Map(),
    now: () => now,
  });
  runtime.observePlayerPresence("raw-seat-a", true);
  runtime.observePlayerPresence("raw-seat-b", true);
  await runtime.open(owner);
  const active = broadcast.read(matchId);
  expect(active?.duelBoard?.clock).toEqual({
    kind: "active",
    serverNow: 1000,
    deadlineAt: 11000,
    roundNumber: 1,
  });
  now += 100;
  expect(broadcast.read(matchId)?.revision).toBe(active?.revision);
  expect(broadcast.read(matchId)?.duelBoard?.clock?.serverNow).toBe(1100);
  now += 1_900;
  runtime.observePlayerPresence("raw-seat-b", false);
  const first = broadcast.read(matchId);
  expect(first?.pause).toEqual({
    state: "paused",
    missingCount: 1,
    remainingMs: 8_000,
    missingLabels: ["Approved Blue"],
  });
  expect(first?.duelBoard?.clock).toBeUndefined();
  expect(first?.releasedQuestion).toBeUndefined();
  expect(first?.revealableQuestionNumber).toBeUndefined();
  expect(JSON.stringify(first)).not.toMatch(
    /raw-seat|raw-team|raw-profile|resumeAt|canResume|serverNow/
  );

  now += 12_000;
  expect(broadcast.read(matchId)).toEqual(first);
  runtime.observePlayerPresence("raw-seat-b", true);
  await runtime.resume(owner);
  expect(broadcast.read(matchId)?.duelBoard?.clock).toEqual({
    kind: "resuming",
    serverNow: now,
    deadlineAt: now + 3000,
    roundNumber: 1,
  });
  expect(broadcast.read(matchId)?.pause).toEqual({
    state: "resuming",
    missingCount: 0,
    remainingMs: 8_000,
  });
  now += 2_999;
  runtime.observePlayerPresence("raw-seat-b", false);
  now += 1;
  expect(broadcast.read(matchId)?.pause?.state).toBe("paused");
  expect(broadcast.read(matchId)?.pause?.remainingMs).toBe(8_000);

  runtime.observePlayerPresence("raw-seat-b", true);
  await runtime.resume(owner);
  now += 3_000;
  expect(broadcast.read(matchId)?.pause).toBeUndefined();
  expect(runtime.nativeSnapshot().phase).toBe("guessing");
});

test("durable play keeps a reproducible OBS revision and disables unsupported answer publication", async () => {
  const matchId = "durable-observer";
  const entrants = [
    { userId: "a", seatId: "seat-a", teamId: "team-a" },
    { userId: "b", seatId: "seat-b", teamId: "team-b" },
  ];
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: "owner",
    refereeUserIds: [],
    entrants,
  });
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("fixture") },
    () => roster
  );
  const headers = (account: string) => new Headers({ fixture: account });
  let now = 2_000;
  const runtime = new CEEPrivateMatchRuntime({
    matchId,
    roomId: "fixed",
    access,
    seats: entrants.map(({ seatId, teamId }) => ({ seatId, teamId, name: "private" })),
    pickAnswer: async () => character(1),
    getCharacter: async (id) => character(id),
    settings: { ...createDefaultCEESettings(2026), timeLimit: 0 },
    catalog: { version: "1", seriesKeyFor: (id) => `series-${id}` },
    duel: { teams: ["team-a", "team-b"] },
    now: () => now,
  });
  const newReadout = (generation = 1, volatilePresenceRevisions = 0) =>
    new CEEPrivateMatchLiveBroadcast({
      matchId,
      runtime: {
        broadcastSource: () => ({
          ...runtime.broadcastSource(),
          durable: true as const,
          durableGeneration: generation,
          revision: runtime.broadcastSource().revision + volatilePresenceRevisions,
        }),
      },
      access,
      approvedLabelsByPlayerId: new Map(),
      now: () => now,
    });
  const first = newReadout();
  const initial = first.read(matchId);
  const roundId = (await runtime.open(headers("owner")))?.roundId;
  if (!roundId || !initial) throw new Error("Expected synthetic room");
  now++;
  await runtime.guess(headers("a"), roundId, 1);
  await runtime.guess(headers("b"), roundId, 1);
  const sealed = first.read(matchId);
  if (!sealed) throw new Error("Expected committed readout");
  expect(sealed.revision).toBeGreaterThan(initial.revision);
  expect(sealed.scores.map(({ score }) => score)).toEqual([3, 3]);
  expect(sealed.releasedQuestion).toBeUndefined();
  expect(sealed.revealableQuestionNumber).toBeUndefined();
  expect(await first.release(headers("owner"), matchId, sealed.revision)).toBe(false);
  const cold = newReadout();
  expect(cold.read(matchId)).toEqual(sealed);
  expect(await cold.release(headers("owner"), matchId, sealed.revision)).toBe(false);
  const priorHighRevision = newReadout(1, 100).read(matchId);
  const successor = newReadout(2).read(matchId);
  expect(successor?.revision).toBeGreaterThan(priorHighRevision?.revision ?? Infinity);
  expect(successor?.scores).toEqual(priorHighRevision?.scores);
  expect(successor?.revealableQuestionNumber).toBeUndefined();
});
