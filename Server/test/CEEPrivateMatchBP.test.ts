import { strict as assert } from "node:assert";
import { test } from "bun:test";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchBP } from "../src/application/CEEPrivateMatchBP";
import { createCEEMatchRoster } from "../src/domain/CEEMatchRoster";

test("private fixed match BP commits per team only upon settlement", async () => {
  const entrants = [
    { userId: "a", seatId: "a1", teamId: "red" },
    { userId: "b", seatId: "a2", teamId: "red" },
    { userId: "c", seatId: "b1", teamId: "blue" },
  ];
  const roster = createCEEMatchRoster({
    matchId: "match-a",
    ownerUserId: "owner",
    refereeUserIds: [],
    entrants,
  });
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("fixture") },
    (id) => (id === roster.matchId ? roster : null)
  );
  const catalog = { version: "one", seriesKeyFor: (id: number) => (id < 3 ? "series" : "another") };
  const ledger = new CEEPrivateMatchBP("match-a", access, catalog, entrants);
  const another = new CEEPrivateMatchBP("match-b", access, catalog, entrants);
  const h = (user: string) => new Headers({ fixture: user });
  ledger.open("q1", 9);
  assert.equal(await ledger.submit(h("a"), "q1", 9, () => false), false);
  assert.equal(await ledger.submit(h("a"), "q1", 1, (seat) => seat === "a1"), true);
  assert.deepEqual(ledger.view().lockedSeriesByEntrant["team:red"], []);
  assert.equal(await ledger.submit(h("b"), "q1", 2, (seat) => seat === "a2"), true);
  ledger.close("q1", true);
  assert.deepEqual(ledger.view().lockedSeriesByEntrant["team:red"], ["series"]);
  assert.deepEqual(another.view().lockedSeriesByEntrant["team:red"], []);
  ledger.open("q2", 2);
  another.open("q2", 2);
  assert.equal(await ledger.submit(h("a"), "q2", 1, () => true), false);
  assert.equal(await ledger.submit(h("b"), "q2", 2, () => true), true);
  assert.equal(await ledger.submit(h("c"), "q2", 1, () => true), true);
  assert.equal(await another.submit(h("a"), "q2", 2, () => true), false);
  ledger.close("q2", false);
  assert.deepEqual(ledger.view().lockedSeriesByEntrant["team:blue"], []);
});
