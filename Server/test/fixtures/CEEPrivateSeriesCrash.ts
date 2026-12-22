import assert from "node:assert/strict";
import { writeFileSync, readFileSync } from "node:fs";
import { CEEPrivateMatchRuntime } from "../../src/application/CEEPrivateMatchRuntime";
import { CEEPrivateMatchAccess } from "../../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchRuntimeStore } from "../../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createCEEMatchRoster } from "../../src/domain/CEEMatchRoster";
import { createDefaultCEESettings } from "../../src/shared/Index";
import { character } from "../CEENativeFixtures";

const matchId = "durable-series";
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

const [path, marker, mode] = process.argv.slice(2);
if (!path || !marker || (mode !== "writer" && mode !== "reader"))
  throw Error("Only isolated fixture arguments accepted");
const db = new CEEPrivateMatchRuntimeStore({ path, create: mode === "writer" });
let now = mode === "writer" ? 1 : 20_100;
const rt = new CEEPrivateMatchRuntime({
  matchId,
  roomId: "series",
  seats,
  access,
  now: () => now,
  startAt: 10,
  pickAnswer: async () => character(1),
  getCharacter: async (id) => character(id),
  catalog: { version: "fixture", seriesKeyFor: (id) => "series-" + id },
  settings: { ...createDefaultCEESettings(2026), maxAttempts: 1, timeLimit: 0, syncMode: false },
  duel: { teams: ["left", "right"] },
  checkpoint: {
    store: db,
    mode: mode === "writer" ? "create" : "restore",
    rosterVersion: "fixture-v1",
  },
});

const play = async (n: number) => {
  const q = (await rt.open(h("o")))!.roundId!;
  assert((await rt.guess(h("a"), q, 1)) !== null);
  assert((await rt.guess(h("b"), q, n)) !== null);
  return q;
};
if (mode === "writer") {
  const init = (await rt.readDuelRules(h("o")))!;
  assert(
    await rt.updateDuelRules(h("o"), { ...init.rules, bestOf: 3, matchPoint: 1 }, init.revision)
  );
  now = 11;
  await play(2);
  await play(3);
  const one = rt.duelSeriesView()!;
  assert.equal(one.phase, "between-games");
  assert.deepEqual(one.wins, [1, 0]);
  const cmd = { game: 1, expectedRevision: one.revision };
  const save = db.save.bind(db);
  db.save = (id, input) => {
    const saved = save(id, input);
    assert(saved.ok);
    const data = JSON.parse(input.snapshotJson);
    assert.equal(data.events.at(-1).kind, "next-duel-game");
    writeFileSync(marker, JSON.stringify(cmd));
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10_000);
    return saved;
  };
  await rt.nextDuelGame(h("o"), cmd);
  throw Error("Expected kill before command ACK");
} else {
  const cmd = JSON.parse(readFileSync(marker, "utf8")),
    before = rt.duelSeriesView()!;
  assert.equal(before.game, 2);
  assert.deepEqual(before.wins, [1, 0]);
  assert.equal(before.phase, "playing");
  const a = await rt.enter(h("a"));
  assert.deepEqual(a?.duel?.scores, [0, 0]);
  assert.equal(a?.seatId, "sa");
  const rev = db.read(matchId)!.revision;
  assert.equal(await rt.nextDuelGame(h("o"), cmd), null);
  assert.equal(db.read(matchId)!.revision, rev);
  const q = (await rt.open(h("o")))!.roundId!;
  assert.equal(await rt.guess(h("b"), q, 2), null);
  assert(await rt.guess(h("a"), q, 1));
  assert(await rt.guess(h("b"), q, 4));
  await play(5);
  const last = rt.duelSeriesView()!;
  assert.equal(last.phase, "finished");
  assert.deepEqual(last.wins, [2, 0]);
  console.log(
    JSON.stringify({
      recovered: before.wins,
      game: before.game,
      final: last.wins,
      oldRejected: true,
      bpPreserved: true,
    })
  );
  db.close();
}
