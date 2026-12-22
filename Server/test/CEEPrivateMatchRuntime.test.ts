import { expect, test } from "bun:test";
import { CEEPrivateMatchRuntime } from "../src/application/CEEPrivateMatchRuntime";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { createCEEMatchRoster } from "../src/domain/CEEMatchRoster";
import { createDefaultCEESettings } from "../src/shared/Index";
import { character } from "./CEENativeFixtures";

test("private native engine retains the fixed seat and team BP into a second round", async () => {
  const matchId = "test-match";
  const entrants = [
    { userId: "a", seatId: "a-fixed", teamId: "red" },
    { userId: "b", seatId: "b-fixed", teamId: "blue" },
  ];
  const roster = createCEEMatchRoster({ matchId, ownerUserId: "o", refereeUserIds: [], entrants });
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("fixture") },
    () => roster
  );
  const h = (id: string) => new Headers({ fixture: id });
  const rt = new CEEPrivateMatchRuntime({
    matchId,
    roomId: "fixed",
    access,
    seats: entrants.map((seat) => ({ ...seat, name: seat.teamId })),
    pickAnswer: async () => character(1),
    getCharacter: async (id) => character(id),
    searchCharacters: async () => [{ id: 3, label: "角色甲" }],
    settings: { ...createDefaultCEESettings(2026), timeLimit: 0, syncMode: false },
    catalog: { version: "1", seriesKeyFor: (id) => (id === 1 ? "answer" : "decoy") },
  });
  expect(await rt.enter(h("stranger"))).toBeNull();
  expect(await rt.open(h("a"))).toBeNull();
  expect(await rt.search(h("o"), "甲")).toBeNull();
  expect(await rt.search(h("a"), "甲")).toEqual([{ id: 3, label: "角色甲" }]);
  const first = (await rt.open(h("o")))?.roundId;
  if (!first) throw new Error("Native round not opened");
  expect((await rt.guess(h("a"), first, 3))?.attempts).toBe(1);
  expect(await rt.enter(h("a"))).toMatchObject({ roundId: first, seatId: "a-fixed", attempts: 1 });
  expect((await rt.guess(h("a"), first, 1))?.phase).toBe("guessing");
  const revision = rt.broadcastSource().revision;
  expect(await rt.guess(h("a"), first, 3)).toBeNull();
  expect(rt.broadcastSource().revision).toBe(revision);
  expect((await rt.guess(h("b"), first, 1))?.phase).toBe("settled");
  expect(rt.broadcastSource().lifecycle.settledQuestions).toBe(1);
  const second = (await rt.open(h("o")))?.roundId;
  if (!second) throw new Error("Native round not opened");
  expect(second).not.toBe(first);
  expect((await rt.enter(h("a")))?.seatId).toBe("a-fixed");
  expect(await rt.guess(h("a"), first, 3)).toBeNull();
  expect(await rt.guess(h("a"), second, 3)).toBeNull();
  expect((await rt.guess(h("b"), second, 3))?.attempts).toBe(1);
  expect((await rt.guess(h("a"), second, 1))?.attempts).toBe(1);
  expect((await rt.guess(h("b"), second, 1))?.phase).toBe("settled");
});

test("native request clock can close by timeout during drain without accepting new guesses", async () => {
  const matchId = "timed";
  const entrants = [{ userId: "p", seatId: "s" }];
  const roster = createCEEMatchRoster({ matchId, ownerUserId: "o", refereeUserIds: [], entrants });
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("fixture") },
    () => roster
  );
  let now = 10;
  const rt = new CEEPrivateMatchRuntime({
    matchId,
    roomId: "fixed",
    access,
    seats: [{ seatId: "s", name: "Player" }],
    pickAnswer: async () => character(1),
    getCharacter: async (id) => character(id),
    searchCharacters: async () => [{ id: 3, label: "角色甲" }],
    settings: { ...createDefaultCEESettings(2026), timeLimit: 15, maxAttempts: 1 },
    catalog: { version: "1", seriesKeyFor: () => "series" },
    now: () => now,
    startAt: 10,
    endAt: 15,
  });
  const h = (userId: string) => new Headers({ fixture: userId });
  const roundId = (await rt.open(h("o")))?.roundId;
  if (!roundId) throw new Error("Native timed round did not open");
  now = 15;
  expect((await rt.enter(h("p")))?.matchPhase).toBe("draining");
  expect(await rt.guess(h("p"), roundId, 1)).toBeNull();
  now = 15_010;
  expect((await rt.enter(h("p")))?.matchPhase).toBe("archive");
  expect(rt.broadcastSource().lifecycle.settledQuestions).toBe(1);
  expect(rt.nativeSnapshot().round?.guesses).toHaveLength(0);
});

test("native duel settles best per-team hit once and resets BP on first overtime", async () => {
  const matchId = "duel";
  const seats = [
    { userId: "a", seatId: "a-seat", name: "A", teamId: "left" },
    { userId: "b", seatId: "b-seat", name: "B", teamId: "right" },
  ];
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: "o",
    refereeUserIds: [],
    entrants: seats,
  });
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("fixture") },
    () => roster
  );
  const h = (id: string) => new Headers({ fixture: id });
  const runtime = new CEEPrivateMatchRuntime({
    matchId,
    roomId: "fixed-duel",
    access,
    seats,
    pickAnswer: async () => character(1),
    getCharacter: async (id) => character(id),
    settings: { ...createDefaultCEESettings(2026), timeLimit: 0, syncMode: false, maxAttempts: 2 },
    catalog: { version: "1", seriesKeyFor: (id) => (id <= 2 ? "series" : undefined) },
    duel: {
      teams: ["left", "right"],
      rules: { matchPoint: 1, overtime: { mode: "race", target: 1 } },
    },
  });
  const open = async () => {
    const roundId = (await runtime.open(h("o")))?.roundId;
    if (!roundId) throw new Error("Missing native round");
    return roundId;
  };
  const first = await open();
  await runtime.guess(h("a"), first, 2);
  await runtime.guess(h("a"), first, 1);
  expect(runtime.broadcastSource().duel?.regulation).toEqual([0, 0]);
  await runtime.guess(h("b"), first, 2);
  const overtime = await runtime.guess(h("b"), first, 3);
  expect(overtime?.duel).toMatchObject({ phase: "overtime", scores: [3, 1] });
  expect(runtime.broadcastSource().lifecycle.bpResetEpoch).toBe(1);
  const second = await open();
  expect(await runtime.guess(h("a"), first, 1)).toBeNull();
  expect((await runtime.guess(h("a"), second, 2))?.attempts).toBe(1);
  await runtime.guess(h("a"), second, 1);
  await runtime.guess(h("b"), second, 3);
  expect((await runtime.guess(h("b"), second, 4))?.duel).toMatchObject({
    phase: "finished",
    scores: [3, 1],
    overtimeTotal: [1, 0],
    winner: 0,
  });
  expect(runtime.broadcastSource().lifecycle.bpResetEpoch).toBe(1);
  expect(await runtime.open(h("o"))).toBeNull();
});

test("drained native settlement combines scheduled reset and overtime reset in one epoch", async () => {
  const matchId = "duel-drain";
  const seats = [
    { userId: "a", seatId: "s1", name: "A", teamId: "left" },
    { userId: "b", seatId: "s2", name: "B", teamId: "right" },
  ];
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: "o",
    refereeUserIds: [],
    entrants: seats,
  });
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("fixture") },
    () => roster
  );
  const h = (id: string) => new Headers({ fixture: id });
  let now = 10;
  const runtime = new CEEPrivateMatchRuntime({
    matchId,
    roomId: "fixed-drain",
    access,
    seats,
    pickAnswer: async () => character(1),
    getCharacter: async (id) => character(id),
    settings: { ...createDefaultCEESettings(2026), timeLimit: 15, syncMode: false, maxAttempts: 2 },
    catalog: { version: "1", seriesKeyFor: () => "series" },
    duel: { teams: ["left", "right"], rules: { matchPoint: 1 } },
    resetEvery: 1,
    now: () => now,
    startAt: 10,
    endAt: 20,
  });
  const roundId = (await runtime.open(h("o")))?.roundId;
  if (!roundId) throw new Error("Missing native round");
  await runtime.guess(h("a"), roundId, 2);
  await runtime.guess(h("b"), roundId, 2);
  now = 15_010;
  expect(await runtime.enter(h("a"))).toMatchObject({
    matchPhase: "archive",
    duel: { phase: "overtime", scores: [1, 1] },
  });
  runtime.pollClock();
  expect(runtime.broadcastSource().lifecycle.bpResetEpoch).toBe(1);
  expect(runtime.broadcastSource().duel?.questionsSettled).toBe(1);
});

test("only the owner can atomically replace rules before the first question", async () => {
  const matchId = "rules";
  const seats = [
    { userId: "a", seatId: "s1", name: "A", teamId: "left" },
    { userId: "b", seatId: "s2", name: "B", teamId: "right" },
  ];
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: "o",
    refereeUserIds: ["r"],
    entrants: seats,
  });
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("fixture") },
    () => roster
  );
  const h = (id: string) => new Headers({ fixture: id });
  const start = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<ReturnType<typeof character>>();
  const runtime = new CEEPrivateMatchRuntime({
    matchId,
    roomId: "rules-room",
    access,
    seats,
    pickAnswer: () => {
      start.resolve();
      return answer.promise;
    },
    getCharacter: async (id) => character(id),
    settings: { ...createDefaultCEESettings(2026), timeLimit: 0, syncMode: false },
    catalog: { version: "1", seriesKeyFor: () => "series" },
    duel: { teams: ["left", "right"] },
  });
  const initial = await runtime.readDuelRules(h("o"));
  if (!initial) throw new Error("Expected owner-only view");
  const rules = { seriesPoints: 2, exactPoints: 4, matchPoint: 50, overtime: { mode: "cs" } };
  expect(await runtime.readDuelRules(h("a"))).toBeNull();
  expect(await runtime.updateDuelRules(h("r"), rules, initial.revision)).toBeNull();
  expect(
    await runtime.updateDuelRules(h("o"), { ...rules, exactPoints: 1 }, initial.revision)
  ).toBeNull();
  expect(
    await runtime.updateDuelRules(
      h("o"),
      { ...rules, overtime: { mode: "cs", target: 2 } },
      initial.revision
    )
  ).toBeNull();
  expect(await runtime.readDuelRules(h("o"))).toEqual(initial);
  const saved = await runtime.updateDuelRules(h("o"), rules, initial.revision);
  expect(saved).toMatchObject({ rules, editable: true });
  await expect(
    runtime.updateDuelRules(h("o"), initial.rules, initial.revision)
  ).resolves.toBeNull();
  const opening = runtime.open(h("o"));
  await start.promise;
  expect(await runtime.readDuelRules(h("o"))).toMatchObject({ editable: false });
  expect(await runtime.updateDuelRules(h("o"), initial.rules, saved!.revision)).toBeNull();
  answer.resolve(character(1));
  const roundId = (await opening)?.roundId;
  if (!roundId) throw new Error("Question did not start");
  await runtime.guess(h("a"), roundId, 1);
  expect((await runtime.guess(h("b"), roundId, 1))?.duel?.scores).toEqual([4, 4]);
  const locked = await runtime.readDuelRules(h("o"));
  expect(locked).toMatchObject({ rules, editable: false });
  expect(await runtime.updateDuelRules(h("o"), initial.rules, locked!.revision)).toBeNull();
});

test("native qualifier replays tied cutoff, zeros finals, and ignores eliminated actions", async () => {
  const matchId = "qualifier";
  const seats = ["a", "b", "c", "d"].map((name) => ({
    userId: name,
    seatId: `seat-${name}`,
    name,
  }));
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: "o",
    refereeUserIds: [],
    entrants: seats,
  });
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("fixture") },
    () => roster
  );
  const h = (id: string) => new Headers({ fixture: id });
  const runtime = new CEEPrivateMatchRuntime({
    matchId,
    roomId: "qualifier-fixed",
    access,
    seats,
    pickAnswer: async () => character(1),
    getCharacter: async (id) => character(id),
    searchCharacters: async () => [{ id: 2, label: "角色乙" }],
    settings: { ...createDefaultCEESettings(2026), timeLimit: 0, syncMode: false, maxAttempts: 1 },
    catalog: { version: "1", seriesKeyFor: (id) => (id <= 2 ? "series" : undefined) },
    qualifier: { questions: 1, matchPoint: 3 },
  });
  const open = async () => {
    const id = (await runtime.open(h("o")))?.roundId;
    if (!id) throw new Error("Expected native round");
    return id;
  };
  const guess = (id: string, roundId: string, char: number) => runtime.guess(h(id), roundId, char);
  let round = await open();
  await guess("a", round, 1);
  await guess("b", round, 2);
  await guess("c", round, 2);
  expect((await guess("d", round, 3))?.qualifier?.phase).toBe("tiebreak");
  expect((await runtime.enter(h("a")))?.qualifier?.ownStatus).toBe("waiting");
  expect((await runtime.enter(h("d")))?.qualifier?.ownStatus).toBe("eliminated");
  expect(await runtime.search(h("d"), "乙")).toBeNull();
  round = await open();
  expect(await guess("a", round, 1)).toBeNull();
  await guess("b", round, 1);
  expect((await guess("c", round, 1))?.qualifier?.phase).toBe("tiebreak");
  round = await open();
  await guess("b", round, 1);
  const finals = await guess("c", round, 3);
  expect(finals?.qualifier).toMatchObject({ phase: "finals", ownStatus: "eliminated" });
  expect(finals?.qualifier?.standings.map(({ score }) => score)).toEqual([0, 0]);
  expect(runtime.broadcastSource().lifecycle.bpResetEpoch).toBe(1);
  round = await open();
  await guess("a", round, 1);
  const firstFinal = await guess("b", round, 1);
  expect(firstFinal?.qualifier?.winner).toBeUndefined();
  expect(firstFinal?.qualifier?.standings.every(({ eligible }) => eligible)).toBe(true);
  round = await open();
  await guess("a", round, 1);
  expect((await guess("b", round, 1))?.qualifier?.winner).toBeUndefined();
  round = await open();
  await guess("a", round, 1);
  expect((await guess("b", round, 3))?.qualifier).toMatchObject({
    phase: "finished",
    winner: "参赛方 1",
  });
  expect(await runtime.open(h("o"))).toBeNull();
});

test("owner mode CAS atomically switches team roster to independent qualifier seats", async () => {
  const matchId = "mode-switch";
  const seats = ["a", "b", "c"].map((name) => ({
    name,
    userId: name,
    seatId: `seat-${name}`,
    teamId: name === "c" ? "blue" : "red",
  }));
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: "o",
    refereeUserIds: ["r"],
    entrants: seats,
  });
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("fixture") },
    () => roster
  );
  const h = (id: string) => new Headers({ fixture: id });
  const runtime = new CEEPrivateMatchRuntime({
    matchId,
    roomId: "modes-room",
    seats,
    access,
    pickAnswer: async () => character(1),
    getCharacter: async (id) => character(id),
    settings: { ...createDefaultCEESettings(2026), timeLimit: 0, syncMode: false, maxAttempts: 1 },
    catalog: { version: "1", seriesKeyFor: (id) => (id <= 2 ? "series" : undefined) },
    duel: { teams: ["red", "blue"] },
  });
  const start = (await runtime.readCompetitionConfig(h("o")))!;
  const teamConfig = { mode: "teamQualifier" as const, qualifierQuestions: 2, matchPoint: 7 };
  const soloConfig = { ...teamConfig, mode: "individualQualifier" as const };
  expect(start.availableModes).toEqual(["duel", "individualQualifier"]);
  expect(await runtime.readCompetitionConfig(h("a"))).toBeNull();
  expect(await runtime.updateCompetitionConfig(h("r"), teamConfig, start.revision)).toBeNull();
  expect(
    await runtime.updateCompetitionConfig(
      h("o"),
      { ...teamConfig, qualifierQuestions: 0 },
      start.revision
    )
  ).toBeNull();
  expect(await runtime.updateCompetitionConfig(h("o"), teamConfig, start.revision)).toBeNull();
  const duelRules = (await runtime.readDuelRules(h("o")))!;
  const nextDuel = (await runtime.updateDuelRules(
    h("o"),
    { ...duelRules.rules, matchPoint: 5 },
    start.revision
  ))!;
  expect(await runtime.updateCompetitionConfig(h("o"), soloConfig, start.revision)).toBeNull();
  const solo = (await runtime.updateCompetitionConfig(h("o"), soloConfig, nextDuel.revision))!;
  expect(solo.config).toEqual(soloConfig);
  expect(runtime.broadcastSource().duel).toBeUndefined();
  expect(runtime.broadcastSource().qualifier?.standings).toHaveLength(3);
  expect((await runtime.enter(h("b")))?.teamId).toBeUndefined();
  const q = (await runtime.open(h("o")))!.roundId!;
  expect(runtime.nativeSnapshot().round?.units.size).toBe(3);
  const opened = (await runtime.readCompetitionConfig(h("o")))!;
  expect(opened.editable).toBe(false);
  expect(
    await runtime.updateCompetitionConfig(h("o"), { ...teamConfig, mode: "duel" }, opened.revision)
  ).toBeNull();
  await runtime.guess(h("a"), q, 2);
  await runtime.guess(h("b"), q, 3);
  await runtime.guess(h("c"), q, 3);
  const q2 = (await runtime.open(h("o")))!.roundId!;
  expect(await runtime.guess(h("a"), q2, 2)).toBeNull();
  expect((await runtime.guess(h("b"), q2, 2))?.attempts).toBe(1);
  expect((await runtime.enter(h("b")))?.seatId).toBe("seat-b");
});

test("team qualifier selects three trusted roster teams and retains shared native unit", async () => {
  const matchId = "team-mode";
  const seats = ["red", "red", "blue", "green"].map((teamId, i) => ({
    userId: `u${i}`,
    seatId: `s${i}`,
    name: `P${i}`,
    teamId,
  }));
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: "o",
    refereeUserIds: [],
    entrants: seats,
  });
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("fixture") },
    () => roster
  );
  const h = (id: string) => new Headers({ fixture: id });
  const rt = new CEEPrivateMatchRuntime({
    matchId,
    roomId: "team-mode-room",
    seats,
    access,
    pickAnswer: async () => character(1),
    getCharacter: async (id) => character(id),
    settings: { ...createDefaultCEESettings(2026), timeLimit: 0, syncMode: false, maxAttempts: 1 },
    catalog: { version: "1", seriesKeyFor: (id) => (id <= 2 ? "series" : undefined) },
  });
  const config = (await rt.readCompetitionConfig(h("o")))!;
  expect(config.availableModes).toEqual(["teamQualifier", "individualQualifier"]);
  expect(
    await rt.updateCompetitionConfig(
      h("o"),
      { mode: "teamQualifier", qualifierQuestions: 3, matchPoint: 13 },
      config.revision
    )
  ).toMatchObject({ config: { mode: "teamQualifier", qualifierQuestions: 3, matchPoint: 13 } });
  const round = (await rt.open(h("o")))!.roundId!;
  expect(rt.nativeSnapshot().round?.units.size).toBe(3);
  expect((await rt.guess(h("u0"), round, 2))?.attempts).toBe(1);
  expect(await rt.guess(h("u1"), round, 1)).toBeNull();
  expect((await rt.enter(h("u1")))?.attempts).toBe(1);
});

test("a lost required seat freezes native time until owner countdown, with stale callbacks fenced", async () => {
  const matchId = "pause-runtime";
  const seats = [
    { userId: "a", seatId: "a-seat", name: "Private A" },
    { userId: "b", seatId: "b-seat", name: "Private B" },
  ];
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: "o",
    refereeUserIds: ["r"],
    entrants: seats,
  });
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("fixture") },
    () => roster
  );
  const h = (id: string) => new Headers({ fixture: id });
  let now = 100;
  let immutableProviderCalls = 0;
  const queryEntered = Promise.withResolvers<void>();
  const result = Promise.withResolvers<ReturnType<typeof character>>();
  const runtime = new CEEPrivateMatchRuntime({
    matchId,
    roomId: "paused",
    access,
    seats,
    pickAnswer: async () => character(1),
    getCharacter: (id) => {
      immutableProviderCalls++;
      if (id === 2) {
        queryEntered.resolve();
        return result.promise;
      }
      return Promise.resolve(character(id));
    },
    searchCharacters: async () => [{ id: 3, label: "Live choice" }],
    settings: { ...createDefaultCEESettings(2026), syncMode: false, timeLimit: 15, maxAttempts: 1 },
    catalog: { version: "1", seriesKeyFor: () => undefined },
    now: () => now,
    pauseOnDisconnect: true,
    pausePublicLabelsBySeat: new Map([["b-seat", "Blue"]]),
  });
  expect(await runtime.open(h("o"))).toBeNull();
  runtime.observePlayerPresence("a-seat", true);
  runtime.observePlayerPresence("b-seat", true);
  const roundId = (await runtime.open(h("o")))!.roundId!;
  now = 1_100;
  const inflight = runtime.guess(h("a"), roundId, 2);
  await queryEntered.promise;
  runtime.observePlayerPresence("b-seat", false);
  now = 20_000;
  expect((await runtime.enter(h("a")))?.pause).toMatchObject({
    state: "paused",
    missingCount: 1,
    missingLabels: ["Blue"],
    remainingMs: 14_000,
    canResume: false,
  });
  expect(await runtime.guess(h("a"), roundId, 3)).toBeNull();
  expect(await runtime.search(h("a"), "x")).toBeNull();
  expect(immutableProviderCalls).toBe(1);
  expect(await runtime.resume(h("o"))).toBeNull();
  runtime.observePlayerPresence("b-seat", true);
  expect(await runtime.resume(h("r"))).toBeNull();
  expect((await runtime.resume(h("o")))?.pause).toMatchObject({
    state: "resuming",
    resumeAt: 23_000,
  });
  now = 21_000;
  runtime.observePlayerPresence("b-seat", false);
  expect((await runtime.enter(h("o")))?.pause).toMatchObject({
    state: "paused",
    remainingMs: 14_000,
  });
  runtime.observePlayerPresence("b-seat", true);
  expect((await runtime.resume(h("o")))?.pause?.resumeAt).toBe(24_000);
  now = 23_999;
  expect((await runtime.enter(h("a")))?.canGuess).toBe(false);
  now = 24_000;
  expect((await runtime.enter(h("a")))?.canGuess).toBe(true);
  expect(runtime.nativeSnapshot().round?.units.get("a-seat")?.deadlineAt).toBe(38_000);
  result.resolve(character(2));
  expect(await inflight).toBeNull();
  expect(runtime.nativeSnapshot().round?.guesses).toHaveLength(0);
  expect((await runtime.guess(h("a"), roundId, 1))?.attempts).toBe(1);
});

test("only explicitly armed dedicated capture is required; cutoff cancels a paused question", async () => {
  const matchId = "capture-runtime";
  const seats = [{ userId: "p", seatId: "seat", name: "Private P" }];
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: "o",
    refereeUserIds: ["r"],
    entrants: seats,
  });
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("fixture") },
    () => roster
  );
  const h = (id: string) => new Headers({ fixture: id });
  let now = 10;
  const rt = new CEEPrivateMatchRuntime({
    matchId,
    roomId: "capture-room",
    access,
    seats,
    pickAnswer: async () => character(1),
    getCharacter: async (id) => character(id),
    settings: { ...createDefaultCEESettings(2026), timeLimit: 15, maxAttempts: 1 },
    catalog: { version: "1", seriesKeyFor: () => undefined },
    now: () => now,
    startAt: 10,
    endAt: 10_000,
    pauseOnDisconnect: true,
  });
  rt.observePlayerPresence("seat", true);
  expect(await rt.configureCapture(h("r"), "o", true)).toBeNull();
  expect(await rt.configureCapture(h("o"), "capture", false)).toEqual({
    assigned: true,
    armed: false,
    online: false,
    editable: true,
  });
  const first = (await rt.open(h("o")))!.roundId!;
  rt.observeCapturePresence("capture", true);
  rt.observeCapturePresence("capture", false);
  expect((await rt.enter(h("p")))?.pause).toBeUndefined();
  expect(await rt.configureCapture(h("o"), "o", true)).toBeNull();
  await rt.guess(h("p"), first, 1);
  expect(await rt.configureCapture(h("o"), "o", true)).toMatchObject({
    armed: true,
    online: false,
  });
  expect(rt.canConnectCapture("capture")).toBe(false);
  const oldGeneration = rt.captureConnectionKey("o")!;
  await rt.configureCapture(h("o"), "capture", true);
  await rt.configureCapture(h("o"), "o", true);
  expect(rt.captureConnectionKey("o")).not.toBe(oldGeneration);
  rt.observeCapturePresence("o", true, oldGeneration);
  expect(await rt.readCaptureConfig(h("o"))).toMatchObject({ online: false });
  const second = (await rt.open(h("o")))!.roundId!;
  expect((await rt.enter(h("p")))?.pause).toBeUndefined();
  rt.observeCapturePresence("o", true);
  rt.observeCapturePresence("o", false);
  expect((await rt.enter(h("o")))?.pause).toMatchObject({
    missingCount: 1,
    state: "paused",
    canResume: false,
  });
  expect(await rt.resume(h("o"))).toBeNull();
  rt.observeCapturePresence("o", true);
  now = 8_000;
  expect(await rt.resume(h("o"))).toBeNull();
  now = 10_000;
  expect(await rt.enter(h("p"))).toMatchObject({ matchPhase: "archive", roundId: null });
  const source = rt.broadcastSource();
  expect(source.lifecycle.retired[second]?.outcome).toBe("canceled");
  expect(source.lifecycle.settledQuestions).toBe(1);
  expect(source.room.summary).toBeNull();
  expect(await rt.guess(h("p"), second, 1)).toBeNull();
});

test("native OT BP option preserves seals in both overtime styles without overriding periodic resets", async () => {
  for (const overtime of [{ mode: "race", target: 2 }, { mode: "cs" }] as const) {
    for (const resetEvery of [undefined, 1]) {
      const matchId = "ot-bp-native";
      const seats = [
        { userId: "a", seatId: "a", teamId: "red", name: "Red" },
        { userId: "b", seatId: "b", teamId: "blue", name: "Blue" },
      ];
      const roster = createCEEMatchRoster({
        matchId,
        ownerUserId: "o",
        refereeUserIds: [],
        entrants: seats,
      });
      const access = new CEEPrivateMatchAccess(
        { currentUserId: async (headers) => headers.get("fixture") },
        () => roster
      );
      const h = (id: string) => new Headers({ fixture: id });
      const rt = new CEEPrivateMatchRuntime({
        matchId,
        roomId: "ot-bp-room",
        seats,
        access,
        resetEvery,
        pickAnswer: async () => character(1),
        getCharacter: async (id) => character(id),
        catalog: { version: "1", seriesKeyFor: (id) => (id === 1 ? "answer" : "decoy") },
        settings: { ...createDefaultCEESettings(2026), timeLimit: 0, syncMode: false },
        duel: {
          teams: ["red", "blue"],
          rules: { matchPoint: 1, overtime, resetBPOnOvertime: false },
        },
      });
      const view = (await rt.readDuelRules(h("o")))!;
      const { resetBPOnOvertime: flag, ...oldClient } = view.rules;
      expect(flag).toBe(false);
      expect(
        (await rt.updateDuelRules(h("o"), oldClient, view.revision))?.rules.resetBPOnOvertime
      ).toBe(false);
      const q = (await rt.open(h("o")))!.roundId!;
      await rt.guess(h("a"), q, 2);
      await rt.guess(h("a"), q, 1);
      expect((await rt.guess(h("b"), q, 1))?.duel).toMatchObject({
        phase: "overtime",
        scores: [3, 3],
      });
      expect(rt.broadcastSource().lifecycle.bpResetEpoch).toBe(resetEvery === 1 ? 1 : 0);
      const next = (await rt.open(h("o")))!.roundId!;
      expect((await rt.guess(h("a"), next, 2))?.attempts ?? null).toBe(resetEvery === 1 ? 1 : null);
      expect((await rt.guess(h("b"), next, 2))?.attempts).toBe(1);
    }
  }
});
