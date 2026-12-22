import assert from "node:assert/strict";
import { writeFileSync, readFileSync } from "node:fs";
import { CEEPrivateMatchRuntime } from "../../src/application/CEEPrivateMatchRuntime";
import { CEEPrivateMatchAccess } from "../../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchRuntimeStore } from "../../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createCEEMatchRoster } from "../../src/domain/CEEMatchRoster";
import { createDefaultCEESettings } from "../../src/shared/Index";
import { character } from "../CEENativeFixtures";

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

const [path, marker, mode] = process.argv.slice(2);
if (!path || !marker || (mode !== "writer" && mode !== "reader"))
  throw Error("Only isolated fixture arguments accepted");
const db = new CEEPrivateMatchRuntimeStore({ path, create: mode === "writer" });
let now = mode === "writer" ? 1 : 20_100;
const rt = new CEEPrivateMatchRuntime({
  matchId,
  roomId: "segmented",
  seats,
  access,
  now: () => now,
  startAt: 10,
  pickAnswer: async () => character(1),
  getCharacter: async (id) => character(id),
  catalog: { version: "fixture", seriesKeyFor: (id) => (id === 1 ? "answer" : "wrong") },
  settings: { ...createDefaultCEESettings(2026), timeLimit: 15, syncMode: false },
  duel: { teams: ["left", "right"] },
  checkpoint: {
    store: db,
    mode: mode === "writer" ? "create" : "restore",
    rosterVersion: "fixture-v1",
  },
});
const present = () => {
  rt.observePlayerPresence("sa", true);
  rt.observePlayerPresence("sb", true);
};
if (mode === "writer") {
  let state = (await rt.readDuelRules(h("o")))!;
  for (let i = 0; i < 2001; i++) {
    const updated = await rt.updateDuelRules(
      h("o"),
      { ...state.rules, matchPoint: 50 + (i % 2) },
      state.revision
    );
    assert(updated && updated.revision === state.revision + 1);
    state = updated;
  }
  now = 100;
  present();
  const q = (await rt.open(h("o")))!.roundId!;
  await rt.guess(h("a"), q, 2);
  await rt.guess(h("a"), q, 1);
  await rt.guess(h("b"), q, 1);
  const control = (await rt.readAdjudication(h("o")))!;
  const op = { roundId: q, operationId: "fixture-publish", expectedRevision: control.revision };
  const receipt = await rt.publishAnswer(h("o"), op);
  assert(receipt);
  const next = (await rt.open(h("o")))!.roundId!;
  assert.equal(await rt.guess(h("a"), next, 2), null);
  const wake = rt.readTimedRoundWake();
  assert(wake);
  const save = db.save.bind(db);
  db.save = (id, input) => {
    const result = save(id, input);
    if (result.ok) {
      const head = JSON.parse(db.read(matchId)!.snapshotJson);
      assert(head.total > 2000 && head.pages > 0 && head.events.length <= 128);
      writeFileSync(
        marker,
        JSON.stringify({
          q,
          next,
          op,
          receipt,
          wake,
          stamp: now,
          revision: result.revision,
          total: head.total,
          pages: head.pages,
        })
      );
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120_000);
    }
    return result;
  };
  now = 101;
  await rt.guess(h("b"), next, 2);
  throw Error("Expected kill after durable write and before response");
} else {
  const e = JSON.parse(readFileSync(marker, "utf8"));
  const a = await rt.enter(h("a")),
    b = await rt.enter(h("b"));
  assert.deepEqual(a?.duel?.scores, [3, 3]);
  assert.equal(a?.seatId, "sa");
  assert.equal(a?.roundId, e.next);
  assert.equal(b?.seatId, "sb");
  assert.equal(b?.attempts, 1);
  assert.equal(rt.nativeSnapshot().round?.guesses.filter((g) => g.character.id === 2).length, 1);
  assert.equal(rt.broadcastSource().authorizedReveal, undefined);
  const rev = db.read(matchId)!.revision;
  assert.deepEqual(await rt.publishAnswer(h("o"), e.op), e.receipt);
  assert.equal(db.read(matchId)!.revision, rev);
  assert(a?.pause?.state === "paused");
  const expectedRemaining = e.wake.wakeAt - e.stamp;
  assert(
    a.pause.remainingMs !== null &&
      a.pause.remainingMs > 0 &&
      a.pause.remainingMs <= expectedRemaining
  );
  present();
  assert(await rt.resume(h("o")));
  now += 3000;
  await rt.enter(h("a"));
  assert.equal(await rt.guess(h("a"), e.next, 2), null);
  console.log(
    JSON.stringify({
      total: e.total,
      pages: e.pages,
      score: a.duel?.scores,
      pausedRemaining: a.pause.remainingMs,
      attempts: b?.attempts,
      receiptReplay: true,
    })
  );
  db.close();
}
