import { importCEEAuditedSeriesCatalog } from "../src/domain/CEEAuditedSeriesCatalog";
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CEEPrivateMatchRuntime } from "../src/application/CEEPrivateMatchRuntime";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createCEEMatchRoster } from "../src/domain/CEEMatchRoster";
import { createDefaultCEESettings } from "../src/shared/Index";
import { character } from "./CEENativeFixtures";

const matchId = "durable-duel";
const seats = [
  { userId: "a", seatId: "sa", name: "A", teamId: "left" },
  { userId: "b", seatId: "sb", name: "B", teamId: "right" },
];
const roster = createCEEMatchRoster({
  matchId,
  ownerUserId: "o",
  refereeUserIds: [],
  entrants: seats,
});
const access = new CEEPrivateMatchAccess(
  { currentUserId: async (h) => h.get("fixture") },
  () => roster
);
const h = (id: string) => new Headers({ fixture: id });
const fixture = (
  store: CEEPrivateMatchRuntimeStore,
  mode: "create" | "restore",
  rosterVersion = "roster-v1"
) =>
  new CEEPrivateMatchRuntime({
    matchId,
    roomId: "durable-room",
    seats,
    access,
    pickAnswer: async () => character(1),
    getCharacter: async (id) => character(id),
    settings: { ...createDefaultCEESettings(2026), timeLimit: 0, syncMode: false },
    catalog: { version: "series-v1", seriesKeyFor: (id) => (id === 1 ? "answer" : "wrong") },
    duel: { teams: ["left", "right"] },
    checkpoint: { store, mode, rosterVersion },
  });
const file = () => join(mkdtempSync(join(tmpdir(), "cee-runtime-native-")), "runtime.db");

test("native private match restores exact round/guess ids, scores and BP from SQLite", async () => {
  const path = file();
  const db = new CEEPrivateMatchRuntimeStore({ path, create: true });
  const active = fixture(db, "create");
  const round = (await active.open(h("o")))!.roundId!;
  expect((await active.guess(h("a"), round, 2))?.attempts).toBe(1);
  const original = active.nativeSnapshot().round!.guesses[0].id;
  const revision = active.broadcastSource().revision;
  const recovered = fixture(db, "restore");
  await expect(active.enter(h("a"))).rejects.toThrow("writer changed");
  expect(recovered.broadcastSource().revision).toBe(revision);
  expect(await recovered.enter(h("a"))).toMatchObject({
    seatId: "sa",
    roundId: round,
    attempts: 1,
  });
  expect(recovered.nativeSnapshot().round!.guesses[0].id).toBe(original);
  expect(() => fixture(db, "restore", "wrong-roster")).toThrow("Invalid native checkpoint");
  await recovered.guess(h("a"), round, 1);
  expect((await recovered.guess(h("b"), round, 1))?.duel?.scores).toEqual([3, 3]);
  const recoveredAgain = fixture(db, "restore");
  expect(recoveredAgain.broadcastSource().lifecycle.settledQuestions).toBe(1);
  expect((await recoveredAgain.enter(h("a")))?.duel?.scores).toEqual([3, 3]);
  const next = (await recoveredAgain.open(h("o")))!.roundId!;
  expect(await recoveredAgain.guess(h("a"), next, 2)).toBeNull();
  expect((await recoveredAgain.guess(h("b"), next, 2))?.attempts).toBe(1);
  db.close();
});

test("an unsuccessful durable commit fails closed and cannot acknowledge a guess", async () => {
  const path = file();
  const db = new CEEPrivateMatchRuntimeStore({ path, create: true });
  const first = fixture(db, "create");
  const round = (await first.open(h("o")))!.roundId!;
  const save = db.save.bind(db);
  db.save = () => {
    throw new Error("Injected write failure");
  };
  await expect(first.guess(h("a"), round, 2)).rejects.toThrow("Injected write failure");
  await expect(first.enter(h("a"))).rejects.toThrow("unavailable");
  expect(() => first.nativeSnapshot()).toThrow("unavailable");
  db.save = save;
  const recovered = fixture(db, "restore");
  expect((await recovered.enter(h("a")))?.attempts).toBe(0);
  expect(recovered.nativeSnapshot().round?.guesses).toHaveLength(0);
  db.close();
});

test("timed partial expiries restart frozen, rebase once and settle under new fenced wake", async () => {
  const path = file();
  const db = new CEEPrivateMatchRuntimeStore({ path, create: true });
  let now = 100;
  const timed = (mode: "create" | "restore") =>
    new CEEPrivateMatchRuntime({
      matchId,
      roomId: "durable-timed",
      seats,
      access,
      now: () => now,
      pickAnswer: async () => character(1),
      getCharacter: async (id) => character(id),
      catalog: { version: "series-v1", seriesKeyFor: () => undefined },
      settings: {
        ...createDefaultCEESettings(2026),
        timeLimit: 15,
        maxAttempts: 2,
        syncMode: false,
      },
      duel: { teams: ["left", "right"] },
      checkpoint: { store: db, mode, rosterVersion: "known-timed-v1" },
    });
  const present = (rt: CEEPrivateMatchRuntime) => {
    rt.observePlayerPresence("sa", true);
    rt.observePlayerPresence("sb", true);
  };
  const one = timed("create");
  present(one);
  const q = (await one.open(h("o")))!.roundId!;
  now = 1_100;
  await one.guess(h("a"), q, 2);
  expect(one.readTimedRoundWake()).toMatchObject({ roundId: q, wakeAt: 15_100 });
  now = 15_100;
  one.runTimedRoundWake(q, 15_100);
  expect((await one.enter(h("b")))?.attempts).toBe(1);
  now = 20_000;
  const resumed = timed("restore");
  expect(resumed.readTimedRoundWake()).toBeNull();
  expect(await resumed.enter(h("a"))).toMatchObject({
    roundId: q,
    attempts: 1,
    pause: { state: "paused", missingCount: 2, remainingMs: 1_000 },
  });
  expect(() => one.runTimedRoundWake(q, 16_100)).toThrow("writer changed");
  present(resumed);
  expect(resumed.readTimedRoundWake()).toBeNull();
  expect((await resumed.resume(h("o")))?.pause?.resumeAt).toBe(23_000);
  now = 23_000;
  resumed.runTimedRoundWake(q, 16_100);
  expect((await resumed.enter(h("a")))?.attempts).toBe(1);
  expect(resumed.readTimedRoundWake()).toMatchObject({
    roundId: q,
    wakeAt: 24_000,
    delayMs: 1_000,
  });
  now = 24_000;
  resumed.runTimedRoundWake(q, 24_000);
  expect((await resumed.enter(h("a")))?.attempts).toBe(2);
  expect(resumed.readTimedRoundWake()).toMatchObject({ roundId: q, wakeAt: 38_000 });
  now = 38_000;
  resumed.runTimedRoundWake(q, 38_000);
  expect(await resumed.enter(h("b"))).toMatchObject({ phase: "settled", attempts: 2 });
  const settled = timed("restore");
  expect(settled.broadcastSource().lifecycle.settledQuestions).toBe(1);
  expect(settled.nativeSnapshot().round?.guesses).toHaveLength(1);
  expect(settled.readTimedRoundWake()).toBeNull();
  db.close();
});

test("committed owner reset and exact-round reveal replay stable receipts without double writes", async () => {
  const path = file();
  const db = new CEEPrivateMatchRuntimeStore({ path, create: true });
  try {
    const one = fixture(db, "create");
    const q = (await one.open(h("o")))!.roundId!;
    const pending = (await one.readAdjudication(h("o")))!;
    expect(pending.canReset).toBe(false);
    expect(pending.canReveal).toBe(false);
    expect(await one.readAdjudication(h("a"))).toBeNull();
    expect(
      await one.publishAnswer(h("o"), {
        roundId: q,
        operationId: "live-attempt",
        expectedRevision: pending.revision,
      })
    ).toBeNull();
    await one.guess(h("a"), q, 2);
    await one.guess(h("a"), q, 1);
    await one.guess(h("b"), q, 1);
    const boundary = (await one.readAdjudication(h("o")))!;
    expect(boundary).toMatchObject({
      roundId: q,
      bpResetEpoch: 0,
      canReset: true,
      canReveal: true,
    });
    const reset = { roundId: q, operationId: "reset-native", expectedRevision: boundary.revision };
    expect(await one.resetBP(h("a"), reset)).toBeNull();
    const resetReceipt = await one.resetBP(h("o"), reset);
    expect(resetReceipt).toMatchObject({
      revision: boundary.revision + 1,
      bpResetEpoch: 1,
      kind: "bp-reset",
    });
    expect(await one.resetBP(h("o"), reset)).toEqual(resetReceipt);
    expect(db.read(matchId)?.revision).toBe(boundary.revision + 1);
    expect(await one.publishAnswer(h("o"), reset)).toBeNull();
    const reveal = {
      roundId: q,
      operationId: "publish-native",
      expectedRevision: boundary.revision + 1,
    };
    expect(
      await one.publishAnswer(h("o"), { ...reveal, expectedRevision: boundary.revision })
    ).toBeNull();
    const receipt = await one.publishAnswer(h("o"), reveal);
    expect(receipt).toMatchObject({
      kind: "answer-publish",
      roundId: q,
      revision: boundary.revision + 2,
      bpResetEpoch: 1,
    });
    expect(one.broadcastSource().authorizedReveal).toEqual({ roundId: q });
    const next = fixture(db, "restore");
    expect(next.broadcastSource().authorizedReveal).toEqual({ roundId: q });
    const afterRestore = db.read(matchId)?.revision;
    expect(await next.publishAnswer(h("o"), reveal)).toEqual(receipt);
    expect(await next.resetBP(h("o"), reset)).toEqual(resetReceipt);
    expect(db.read(matchId)?.revision).toBe(afterRestore);
    expect((await next.enter(h("a")))?.duel?.scores).toEqual([3, 3]);
    const q2 = (await next.open(h("o")))!.roundId!;
    expect(next.broadcastSource().authorizedReveal).toBeUndefined();
    const beforeLookup = db.read(matchId)?.revision;
    expect(await next.lookupAdjudicationReceipt(h("a"), "publish-native")).toBeNull();
    expect(await next.lookupAdjudicationReceipt(h("o"), "publish-native")).toEqual({
      kind: "answer-publish",
      operationId: "publish-native",
      revision: boundary.revision + 2,
      bpResetEpoch: 1,
    });
    expect(next.broadcastSource().authorizedReveal).toBeUndefined();
    expect(db.read(matchId)?.revision).toBe(beforeLookup);
    expect(await next.resetBP(h("o"), reset)).toEqual(resetReceipt);
    const active = (await next.readAdjudication(h("o")))!;
    expect(
      await next.resetBP(h("o"), {
        ...reset,
        operationId: "stale-round",
        expectedRevision: active.revision,
      })
    ).toBeNull();
    expect((await next.guess(h("a"), q2, 2))?.attempts).toBe(1);
  } finally {
    db.close();
  }
});

test("no publication marker can escape a failed durable reveal write", async () => {
  const db = new CEEPrivateMatchRuntimeStore({ path: file(), create: true });
  try {
    const one = fixture(db, "create");
    const q = (await one.open(h("o")))!.roundId!;
    await one.guess(h("a"), q, 1);
    await one.guess(h("b"), q, 1);
    const boundary = (await one.readAdjudication(h("o")))!;
    const save = db.save.bind(db);
    db.save = () => {
      throw new Error("Injected reveal I/O failure");
    };
    await expect(
      one.publishAnswer(h("o"), {
        operationId: "reveal-error",
        roundId: q,
        expectedRevision: boundary.revision,
      })
    ).rejects.toThrow("Injected reveal I/O failure");
    expect(() => one.broadcastSource()).toThrow("unavailable");
    db.save = save;
    const restored = fixture(db, "restore");
    expect(restored.broadcastSource().authorizedReveal).toBeUndefined();
    expect((await restored.readAdjudication(h("o")))?.canReveal).toBe(true);
  } finally {
    db.close();
  }
});

test("durable owner duel edits survive pre-start restart, freeze, and drive native overtime BP", async () => {
  const db = new CEEPrivateMatchRuntimeStore({ path: file(), create: true });
  let now = 5;
  const configured = (mode: "create" | "restore") =>
    new CEEPrivateMatchRuntime({
      matchId,
      roomId: "durable-editable-duel",
      seats,
      access,
      now: () => now,
      startAt: 10,
      pickAnswer: async () => character(1),
      getCharacter: async (id) => character(id),
      catalog: { version: "series-v1", seriesKeyFor: (id) => (id === 1 ? "solution" : "decoy") },
      settings: { ...createDefaultCEESettings(2026), timeLimit: 0, syncMode: false },
      duel: { teams: ["left", "right"] },
      checkpoint: { store: db, mode, rosterVersion: "rules-v1" },
    });
  try {
    const seeded = configured("create");
    const initial = (await seeded.readDuelRules(h("o")))!;
    const options = {
      seriesPoints: 2,
      exactPoints: 4,
      matchPoint: 1,
      overtime: { mode: "cs" as const },
      resetBPOnOvertime: false,
    };
    expect(initial).toMatchObject({ editable: true, rules: { resetBPOnOvertime: true } });
    expect(await seeded.updateDuelRules(h("a"), options, initial.revision)).toBeNull();
    expect(
      await seeded.updateDuelRules(
        h("o"),
        { ...options, resetBPOnOvertime: "false" },
        initial.revision
      )
    ).toBeNull();
    expect(db.read(matchId)?.revision).toBe(initial.revision);
    const saved = (await seeded.updateDuelRules(h("o"), options, initial.revision))!;
    expect(saved).toMatchObject({ editable: true, rules: options, revision: initial.revision + 1 });
    expect(await seeded.updateDuelRules(h("o"), options, saved.revision)).toEqual(saved);
    expect(db.read(matchId)?.revision).toBe(saved.revision);
    const restored = configured("restore");
    const edited = (await restored.readDuelRules(h("o")))!;
    expect(edited.rules).toEqual(options);
    expect(edited.revision).toBeGreaterThan(saved.revision);
    expect(await restored.updateDuelRules(h("o"), initial.rules, saved.revision)).toBeNull();
    await expect(seeded.readDuelRules(h("o"))).rejects.toThrow("writer changed");
    now = 10;
    const round = (await restored.open(h("o")))!.roundId!;
    const frozen = (await restored.readDuelRules(h("o")))!;
    expect(frozen.editable).toBe(false);
    expect(await restored.updateDuelRules(h("o"), initial.rules, frozen.revision)).toBeNull();
    await restored.guess(h("a"), round, 2);
    await restored.guess(h("a"), round, 1);
    expect((await restored.guess(h("b"), round, 1))?.duel).toMatchObject({
      phase: "overtime",
      scores: [4, 4],
      overtimeMode: "cs",
    });
    expect(restored.broadcastSource().lifecycle.bpResetEpoch).toBe(0);
    const reconstructed = configured("restore");
    const q2 = (await reconstructed.open(h("o")))!.roundId!;
    expect(await reconstructed.guess(h("a"), q2, 2)).toBeNull();
    expect((await reconstructed.guess(h("b"), q2, 2))?.attempts).toBe(1);
    expect(await reconstructed.readDuelRules(h("o"))).toMatchObject({
      editable: false,
      rules: options,
    });
  } finally {
    db.close();
  }
});

test("a failed durable rules commit poisons the writer and preserves provisioned rules on recovery", async () => {
  const db = new CEEPrivateMatchRuntimeStore({ path: file(), create: true });
  try {
    const active = fixture(db, "create");
    const initial = (await active.readDuelRules(h("o")))!;
    const save = db.save.bind(db);
    db.save = () => {
      throw new Error("Injected rules write failure");
    };
    await expect(
      active.updateDuelRules(
        h("o"),
        { ...initial.rules, resetBPOnOvertime: false },
        initial.revision
      )
    ).rejects.toThrow("Injected rules write failure");
    await expect(active.readDuelRules(h("o"))).rejects.toThrow("unavailable");
    db.save = save;
    expect((await fixture(db, "restore").readDuelRules(h("o")))?.rules).toEqual(initial.rules);
  } finally {
    db.close();
  }
});

test("capture stores one authenticated establishment, keeps the original freeze on restart and needs same producer", async () => {
  const db = new CEEPrivateMatchRuntimeStore({ path: file(), create: true });
  let now = 100;
  const licensed = (mode: "create" | "restore") =>
    new CEEPrivateMatchRuntime({
      matchId,
      roomId: "protected-capture",
      seats,
      access,
      now: () => now,
      pickAnswer: async () => character(1),
      getCharacter: async (id) => character(id),
      catalog: { version: "series-v1", seriesKeyFor: () => undefined },
      settings: {
        ...createDefaultCEESettings(2026),
        timeLimit: 15,
        maxAttempts: 2,
        syncMode: false,
      },
      checkpoint: { store: db, mode, rosterVersion: "capture-v1" },
      pauseOnDisconnect: true,
    });
  const both = (rt: CEEPrivateMatchRuntime) => {
    rt.observePlayerPresence("sa", true);
    rt.observePlayerPresence("sb", true);
  };
  try {
    const a = licensed("create");
    const before = (await a.readCaptureConfig(h("o")))!;
    expect(before).toMatchObject({ assigned: false, armed: false, established: false });
    const configured = await a.configureCapture(
      h("o"),
      "dedicated-actor",
      true,
      before.revision,
      "stream-choice"
    );
    expect(configured).toMatchObject({
      selectedKey: "stream-choice",
      assigned: true,
      armed: true,
      online: false,
      established: false,
    });
    expect(await a.configureCapture(h("o"), "other", true, before.revision, "other")).toBeNull();
    both(a);
    const q = (await a.open(h("o")))!.roundId!;
    now = 1_100;
    expect((await a.guess(h("a"), q, 2))?.attempts).toBe(1);
    now = 5_000;
    const b = licensed("restore");
    expect((await b.enter(h("o")))?.pause).toMatchObject({ remainingMs: 14_000, missingCount: 2 });
    const gen = b.captureConnectionKey("dedicated-actor")!;
    expect(() => a.captureConnectionKey("dedicated-actor")).toThrow("writer changed");
    now = 6_000;
    const rev = db.read(matchId)!.revision;
    b.observeCapturePresence("dedicated-actor", true, gen);
    expect(db.read(matchId)?.revision).toBe(rev + 1);
    b.observeCapturePresence("dedicated-actor", true, gen);
    expect(db.read(matchId)?.revision).toBe(rev + 1);
    expect((await b.readCaptureConfig(h("o")))?.established).toBe(true);
    now = 9_000;
    const c = licensed("restore");
    expect(await c.readCaptureConfig(h("o"))).toMatchObject({
      selectedKey: "stream-choice",
      armed: true,
      established: true,
      online: false,
      editable: false,
    });
    expect((await c.enter(h("o")))?.pause).toMatchObject({ remainingMs: 14_000, missingCount: 3 });
    both(c);
    c.observeCapturePresence("o", true, gen);
    expect(await c.resume(h("o"))).toBeNull();
    expect(c.readTimedRoundWake()).toBeNull();
    const committed = db.read(matchId)!.revision;
    c.observeCapturePresence("dedicated-actor", true, gen);
    expect(db.read(matchId)?.revision).toBe(committed);
    expect((await c.resume(h("o")))?.pause?.resumeAt).toBe(12_000);
    now = 12_000;
    c.runTimedRoundWake(q, 12_000);
    expect(await c.enter(h("a"))).toMatchObject({ roundId: q, attempts: 1, canGuess: true });
    expect(c.readTimedRoundWake()?.wakeAt).toBe(26_000);
    expect((await c.readCaptureConfig(h("o")))?.revision).toBe(committed + 1);
  } finally {
    db.close();
  }
});

test("fixed durable solo qualifier restores real active cutoffs, finals BP reset, and champion", async () => {
  const db = new CEEPrivateMatchRuntimeStore({ path: file(), create: true });
  let now = 100;
  const players = ["a", "b", "c", "d"].map((name) => ({ userId: name, seatId: `p-${name}`, name }));
  const bracket = createCEEMatchRoster({
    matchId,
    ownerUserId: "o",
    refereeUserIds: [],
    entrants: players,
  });
  const grant = new CEEPrivateMatchAccess(
    { currentUserId: async (x) => x.get("fixture") },
    () => bracket
  );
  const instance = (mode: "create" | "restore", points = 3) =>
    new CEEPrivateMatchRuntime({
      matchId,
      roomId: "qualifier-persist",
      seats: players,
      access: grant,
      now: () => ++now,
      pickAnswer: async () => character(1),
      getCharacter: async (id) => character(id),
      catalog: { version: "series-v1", seriesKeyFor: (id) => (id <= 2 ? "known" : undefined) },
      settings: {
        ...createDefaultCEESettings(2026),
        timeLimit: 0,
        maxAttempts: 1,
        syncMode: false,
      },
      checkpoint: { store: db, mode, rosterVersion: "solo-v1" },
      qualifier: { questions: 1, matchPoint: points },
      searchCharacters: async () => [{ id: 2, label: "Known Series" }],
    });
  try {
    let rt = instance("create");
    const open = async () => (await rt.open(h("o")))!.roundId!;
    const submit = (seat: string, round: string, id: number) => rt.guess(h(seat), round, id);
    const first = await open();
    await submit("a", first, 1);
    await submit("b", first, 2);
    const originalRevision = db.read(matchId)?.revision;
    expect(() => instance("restore", 4)).toThrow("Invalid native checkpoint");
    expect(db.read(matchId)?.revision).toBe(originalRevision);
    rt = instance("restore");
    expect((await rt.enter(h("b")))?.attempts).toBe(1);
    await submit("c", first, 2);
    expect((await submit("d", first, 3))?.qualifier?.phase).toBe("tiebreak");
    const tie = await open();
    await submit("b", tie, 1);
    rt = instance("restore");
    expect(rt.nativeSnapshot().round?.participants).toEqual(["p-b", "p-c"]);
    expect(await submit("a", tie, 1)).toBeNull();
    expect(await rt.search(h("d"), "Known")).toBeNull();
    expect((await submit("c", tie, 1))?.qualifier?.phase).toBe("tiebreak");
    const retry = await open();
    await submit("b", retry, 1);
    expect((await submit("c", retry, 3))?.qualifier).toMatchObject({
      phase: "finals",
      ownStatus: "eliminated",
    });
    rt = instance("restore");
    expect(rt.broadcastSource().lifecycle.bpResetEpoch).toBe(1);
    expect(rt.broadcastSource().qualifier?.standings.map(({ score }) => score)).toEqual([0, 0]);
    const unlock = await open();
    expect(rt.nativeSnapshot().round?.participants).toEqual(["p-a", "p-b"]);
    await submit("a", unlock, 1);
    expect((await submit("b", unlock, 1))?.qualifier?.winner).toBeUndefined();
    rt = instance("restore");
    const contested = await open();
    await submit("a", contested, 1);
    expect((await submit("b", contested, 1))?.qualifier?.winner).toBeUndefined();
    const final = await open();
    await submit("a", final, 1);
    expect((await submit("b", final, 3))?.qualifier).toMatchObject({
      phase: "finished",
      winner: "参赛方 1",
    });
    const close = (await rt.readAdjudication(h("o")))!;
    expect(
      await rt.publishAnswer(h("o"), {
        roundId: final,
        operationId: "final-reveal",
        expectedRevision: close.revision,
      })
    ).not.toBeNull();
    rt = instance("restore");
    expect(rt.broadcastSource()).toMatchObject({
      qualifier: { phase: "finished", winner: "参赛方 1" },
      authorizedReveal: { roundId: final },
    });
    expect(await rt.open(h("o"))).toBeNull();
  } finally {
    db.close();
  }
});

test("fixed durable seated teams retain native shared attempts and provisional timing hold", async () => {
  const db = new CEEPrivateMatchRuntimeStore({ path: file(), create: true });
  let now = 100;
  const many = ["red", "red", "blue", "green"].map((teamId, i) => ({
    userId: `team-user-${i}`,
    seatId: `team-seat-${i}`,
    name: `Player ${i}`,
    teamId,
  }));
  const bracket = createCEEMatchRoster({
    matchId,
    ownerUserId: "o",
    refereeUserIds: [],
    entrants: many,
  });
  const grant = new CEEPrivateMatchAccess(
    { currentUserId: async (x) => x.get("fixture") },
    () => bracket
  );
  const instance = (mode: "create" | "restore") =>
    new CEEPrivateMatchRuntime({
      matchId,
      roomId: "team-durable",
      seats: many,
      access: grant,
      now: () => now,
      pickAnswer: async () => character(1),
      getCharacter: async (id) => character(id),
      catalog: { version: "series-v1", seriesKeyFor: () => undefined },
      settings: {
        ...createDefaultCEESettings(2026),
        timeLimit: 15,
        maxAttempts: 1,
        syncMode: false,
      },
      checkpoint: { store: db, mode, rosterVersion: "team-v1" },
      qualifier: { questions: 3, matchPoint: 3 },
    });
  try {
    const rt = instance("create");
    many.forEach(({ seatId }) => rt.observePlayerPresence(seatId, true));
    const q = (await rt.open(h("o")))!.roundId!;
    expect(rt.nativeSnapshot().round?.units.size).toBe(3);
    now = 1_100;
    expect((await rt.guess(h("team-user-0"), q, 3))?.attempts).toBe(1);
    now = 8_000;
    const rt2 = instance("restore");
    expect(await rt2.enter(h("team-user-1"))).toMatchObject({
      attempts: 1,
      canGuess: false,
      pause: { remainingMs: 14_000, missingCount: 4 },
    });
    expect(rt2.readTimedRoundWake()).toBeNull();
    many.forEach(({ seatId }) => rt2.observePlayerPresence(seatId, true));
    expect((await rt2.resume(h("o")))?.pause?.resumeAt).toBe(11_000);
    now = 11_000;
    rt2.runTimedRoundWake(q, 11_000);
    expect(await rt2.guess(h("team-user-1"), q, 1)).toBeNull();
    expect((await rt2.enter(h("team-user-2")))?.canGuess).toBe(true);
    expect(rt2.readTimedRoundWake()?.wakeAt).toBe(25_000);
  } finally {
    db.close();
  }
});

test("untimed recovered qualifier cannot extend the absolute archive deadline or award a pending round", async () => {
  const db = new CEEPrivateMatchRuntimeStore({ path: file(), create: true });
  let now = 100;
  const players = ["a", "b", "c"].map((name) => ({ userId: name, seatId: name, name }));
  const bracket = createCEEMatchRoster({
    matchId,
    ownerUserId: "o",
    refereeUserIds: [],
    entrants: players,
  });
  const grant = new CEEPrivateMatchAccess(
    { currentUserId: async (x) => x.get("fixture") },
    () => bracket
  );
  const instance = (mode: "create" | "restore") =>
    new CEEPrivateMatchRuntime({
      matchId,
      roomId: "archive-qualifier",
      seats: players,
      access: grant,
      now: () => now,
      startAt: 100,
      endAt: 1_100,
      pickAnswer: async () => character(1),
      getCharacter: async (id) => character(id),
      catalog: { version: "series-v1", seriesKeyFor: () => undefined },
      settings: {
        ...createDefaultCEESettings(2026),
        timeLimit: 0,
        maxAttempts: 1,
        syncMode: false,
      },
      checkpoint: { store: db, mode, rosterVersion: "deadline-v1" },
      qualifier: { questions: 1, matchPoint: 3 },
    });
  try {
    const live = instance("create");
    const round = (await live.open(h("o")))!.roundId!;
    await live.guess(h("a"), round, 1);
    now = 301_100;
    const restored = instance("restore");
    expect(await restored.enter(h("b"))).toMatchObject({
      phase: "settled",
      matchPhase: "archive",
      roundId: null,
      canGuess: false,
    });
    expect((await restored.enter(h("o")))?.qualifier?.standings.map(({ score }) => score)).toEqual([
      0, 0, 0,
    ]);
    const again = instance("restore");
    expect(again.broadcastSource().lifecycle.retired[round]?.outcome).toBe("canceled");
    expect(again.broadcastSource().lifecycle.settledQuestions).toBe(0);
    expect(await again.open(h("o"))).toBeNull();
  } finally {
    db.close();
  }
});

test("an audited catalog pin survives restart; changed evidence or declared scope cannot re-score", async () => {
  const db = new CEEPrivateMatchRuntimeStore({ path: file(), create: true });
  const evidence = "https://review.example/catalog";
  const reviews = [
    { characterId: 1, relation: "main", seriesKey: "base", evidence },
    { characterId: 2, relation: "main", seriesKey: "base", evidence },
    { characterId: 3, relation: "main", seriesKey: "base", evidence },
    { characterId: 3, relation: "main", seriesKey: "other", evidence },
    { characterId: 4, relation: "cameo", seriesKey: "base", evidence },
  ];
  const manifest = { schemaVersion: 1, revision: "audit-bracket", reviews };
  const expectedVersion = importCEEAuditedSeriesCatalog(manifest).version;
  let now = 100;
  const audited = (
    mode: "create" | "restore",
    source: unknown = manifest,
    pin = expectedVersion,
    scopeCharacterIds: readonly number[] = [1, 2, 3, 4, 5]
  ) =>
    new CEEPrivateMatchRuntime({
      matchId,
      roomId: "audited",
      seats,
      access,
      now: () => ++now,
      pickAnswer: async () => character(1),
      getCharacter: async (id) => character(id),
      settings: {
        ...createDefaultCEESettings(2026),
        timeLimit: 0,
        maxAttempts: 1,
        syncMode: false,
      },
      auditedSeriesCatalog: { manifest: source, expectedVersion: pin, scopeCharacterIds },
      duel: { teams: ["left", "right"] },
      checkpoint: { store: db, mode, rosterVersion: "audited-v1" },
    });
  try {
    expect(() => audited("create", manifest, "wrong")).toThrow("pinned fixture");
    expect(db.read(matchId)).toBeNull();
    const live = audited("create");
    expect(await live.readSeriesPreflight(h("a"))).toBeNull();
    expect(await live.readSeriesPreflight(h("o"))).toEqual({
      catalogVersion: expectedVersion,
      status: "incomplete",
      counts: { total: 5, known: 2, conflict: 1, cameoOnly: 1, unresolved: 0, unreviewed: 1 },
    });
    const q1 = (await live.open(h("o")))!.roundId!;
    await live.guess(h("a"), q1, 2);
    expect((await live.guess(h("b"), q1, 3))?.duel?.scores).toEqual([1, 0]);
    const changed = {
      ...manifest,
      reviews: reviews.map((row) => ({ ...row, evidence: "https://review.example/different" })),
    };
    const persisted = db.read(matchId)?.revision;
    expect(() =>
      audited("restore", changed, importCEEAuditedSeriesCatalog(changed).version)
    ).toThrow("Invalid native checkpoint");
    expect(() => audited("restore", manifest, expectedVersion, [1, 2, 3, 4])).toThrow(
      "Invalid native checkpoint"
    );
    expect(db.read(matchId)?.revision).toBe(persisted);
    const restored = audited(
      "restore",
      { ...manifest, reviews: [...reviews].reverse() },
      expectedVersion,
      [5, 4, 3, 2, 1]
    );
    const q2 = (await restored.open(h("o")))!.roundId!;
    expect(await restored.guess(h("a"), q2, 2)).toBeNull();
    expect((await restored.guess(h("a"), q2, 1))?.attempts).toBe(1);
    expect((await restored.guess(h("b"), q2, 4))?.duel?.scores).toEqual([4, 0]);
  } finally {
    db.close();
  }
});
