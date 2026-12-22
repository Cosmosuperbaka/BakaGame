import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchRuntime } from "../src/application/CEEPrivateMatchRuntime";
import { createCEEMatchRoster } from "../src/domain/CEEMatchRoster";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createDefaultCEESettings } from "../src/shared/Index";
import { character } from "./CEENativeFixtures";

const matchId = "private-qualifier-checkpoint";
const seats = [
  { userId: "red", seatId: "opaque-red", name: "Red Fixture" },
  { userId: "blue", seatId: "opaque-blue", name: "Blue Fixture" },
  { userId: "green", seatId: "opaque-green", name: "Green Fixture" },
];
const teamSeats = seats.map((seat, index) => ({ ...seat, teamId: `opaque-team-${index + 1}` }));
const cleanup: { directory: string; store: CEEPrivateMatchRuntimeStore }[] = [];
const h = (id: string) => new Headers({ fixture: id });
const rules = { questions: 1, matchPoint: 3, seriesPoints: 1, exactPoints: 3 };

type RuntimeOptions = ConstructorParameters<typeof CEEPrivateMatchRuntime>[0];

function fixture(id = matchId) {
  const directory = mkdtempSync(join(tmpdir(), "cee-qualifier-journal-"));
  const store = new CEEPrivateMatchRuntimeStore({
    path: join(directory, "qualifier.sqlite"),
    create: true,
  });
  cleanup.push({ directory, store });
  let now = 100;

  function load(
    mode: "create" | "restore",
    overrides: Partial<RuntimeOptions> = {},
    rosterVersion = "seed-roster-v1"
  ) {
    const roster = createCEEMatchRoster({
      matchId: id,
      ownerUserId: "owner",
      refereeUserIds: [],
      entrants: seats,
    });
    const access = new CEEPrivateMatchAccess(
      { currentUserId: async (headers) => headers.get("fixture") },
      () => roster
    );
    return new CEEPrivateMatchRuntime({
      matchId: id,
      roomId: "private-fixture-room",
      seats,
      access,
      now: () => now,
      pickAnswer: async () => character(1),
      getCharacter: async (characterId) => character(characterId),
      settings: {
        ...createDefaultCEESettings(2026),
        timeLimit: 0,
        maxAttempts: 1,
        syncMode: false,
      },
      catalog: {
        version: "seed-catalog-v1",
        seriesKeyFor: (subjectId) => `fixture-series-${subjectId}`,
      },
      qualifier: rules,
      checkpoint: { store, mode, rosterVersion },
      ...overrides,
    });
  }

  function tick() {
    now += 10;
  }

  return { store, load, tick };
}

afterEach(() => {
  for (const { directory, store } of cleanup.splice(0)) {
    store.close();
    for (const file of readdirSync(directory)) unlinkSync(join(directory, file));
    rmdirSync(directory);
  }
});

async function open(runtime: CEEPrivateMatchRuntime) {
  const round = await runtime.open(h("owner"));
  if (!round?.roundId) throw new Error("Expected native round");
  return round.roundId;
}

test("fixed qualifier replay retains exactly one tiebreak pool and next-question eligibility, without storing a standings snapshot", async () => {
  const { store, load, tick } = fixture();
  const first = load("create");
  const q1 = await open(first);
  await first.guess(h("red"), q1, 1);
  await first.guess(h("blue"), q1, 2);
  await first.guess(h("green"), q1, 2);
  expect((await first.enter(h("red")))?.qualifier).toMatchObject({
    phase: "tiebreak",
    ownStatus: "waiting",
  });
  tick();

  const tiebreak = load("restore");
  expect((await tiebreak.enter(h("blue")))?.qualifier).toMatchObject({
    phase: "tiebreak",
    ownStatus: "competing",
  });
  const q2 = await open(tiebreak);
  expect(await tiebreak.guess(h("red"), q2, 1)).toBeNull();
  await tiebreak.guess(h("blue"), q2, 1);
  tick();

  const partial = load("restore");
  expect((await partial.enter(h("blue")))?.roundId).toEqual(q2);
  expect((await partial.enter(h("blue")))?.attempts).toBe(1);
  expect((await partial.enter(h("green")))?.qualifier?.phase).toBe("tiebreak");
  await partial.guess(h("green"), q2, 3);
  tick();

  const finals = load("restore");
  const finalists = (await finals.enter(h("red")))?.qualifier;
  expect(finalists?.phase).toBe("finals");
  expect(finalists?.standings.map(({ score, eligible }) => [score, eligible])).toEqual([
    [0, false],
    [0, false],
  ]);
  expect((await finals.enter(h("green")))?.qualifier?.ownStatus).toBe("eliminated");
  const q3 = await open(finals);
  await finals.guess(h("red"), q3, 1);
  await finals.guess(h("blue"), q3, 1);
  tick();

  const eligible = load("restore");
  const atPoint = (await eligible.enter(h("red")))?.qualifier;
  expect(atPoint?.phase).toBe("finals");
  expect(atPoint?.standings.map(({ score, eligible: ready }) => [score, ready])).toEqual([
    [3, true],
    [3, true],
  ]);
  expect(atPoint?.winner).toBeUndefined();
  const q4 = await open(eligible);
  await eligible.guess(h("blue"), q4, 1);
  await eligible.guess(h("red"), q4, 1);
  expect((await eligible.enter(h("red")))?.qualifier?.phase).toBe("finals");
  const q5 = await open(eligible);
  await eligible.guess(h("red"), q5, 4);
  await eligible.guess(h("blue"), q5, 1);
  tick();

  const recovered = load("restore");
  const winner = (await recovered.enter(h("owner")))?.qualifier;
  expect(winner?.phase).toBe("finished");
  expect(winner?.winner).toBeTruthy();
  expect(await recovered.open(h("owner"))).toBeNull();
  const snapshot = JSON.parse(store.read(matchId)!.snapshotJson);
  expect(Object.keys(snapshot).sort()).toEqual(["events", "identity", "matchId", "version"]);
  expect(
    snapshot.events.every((event: Record<string, unknown>) => !Object.hasOwn(event, "standings"))
  ).toBe(true);
  expect(JSON.stringify(winner)).not.toContain(character(1).name);
  expect(JSON.stringify(winner)).not.toContain("opaque-blue");
});

test("wrong mode, roster version, ordered seats, seeded rules or catalog refuse takeover", () => {
  const { store, load } = fixture();
  load("create");
  const old = store.read(matchId);
  const invalid: Array<Partial<RuntimeOptions>> = [
    { qualifier: undefined },
    { seats: teamSeats },
    { seats: [seats[1], seats[0], seats[2]] },
    { qualifier: { ...rules, matchPoint: 5 } },
    { catalog: { version: "changed-catalog", seriesKeyFor: () => undefined } },
  ];
  for (const override of invalid) {
    expect(() => load("restore", override)).toThrow("Invalid native checkpoint");
    expect(store.read(matchId)).toEqual(old);
  }
  expect(() => load("restore", {}, "different-roster-version")).toThrow(
    "Invalid native checkpoint"
  );
  expect(store.read(matchId)).toEqual(old);
  expect(load("restore").broadcastSource().qualifier?.phase).toBe("qualifier");
});

test("an older neutral classic journal restores as classic and never gains a qualifier", async () => {
  const id = "legacy-classic";
  const { store, load } = fixture(id);
  const classic = load("create", { qualifier: undefined });
  const q = await open(classic);
  await classic.guess(h("red"), q, 2);
  const old = store.read(id)!;
  expect(JSON.parse(old.snapshotJson).version).toBe(1);
  expect(() => load("restore")).toThrow("Invalid native checkpoint");
  expect(store.read(id)).toEqual(old);
  const restored = load("restore", { qualifier: undefined });
  expect((await restored.enter(h("red")))?.qualifier).toBeUndefined();
  expect((await restored.enter(h("red")))?.attempts).toBe(1);
});

test("team qualifier restores approved group membership rather than reconstructing teammate identities as solo entrants", async () => {
  const { store, load, tick } = fixture();
  const grouped = [
    ...teamSeats,
    {
      userId: "mate",
      seatId: "opaque-mate",
      name: "Fixture Teammate",
      teamId: teamSeats[0].teamId,
    },
  ];
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: "owner",
    refereeUserIds: [],
    entrants: grouped,
  });
  const teamAccess = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("fixture") },
    () => roster
  );
  const start = load("create", { seats: grouped, access: teamAccess });
  let ownerMode = await start.readCompetitionConfig(h("owner"));
  expect(ownerMode?.config.mode).toBe("teamQualifier");
  const q = await open(start);
  await start.guess(h("mate"), q, 1);
  expect(await start.guess(h("red"), q, 1)).toBeNull();
  await start.guess(h("blue"), q, 1);
  await start.guess(h("green"), q, 2);
  tick();

  const recovered = load("restore", { seats: grouped, access: teamAccess });
  ownerMode = await recovered.readCompetitionConfig(h("owner"));
  expect(ownerMode?.config.mode).toBe("teamQualifier");
  const finalRed = (await recovered.enter(h("red")))?.qualifier;
  const finalMate = (await recovered.enter(h("mate")))?.qualifier;
  expect(finalRed?.phase).toBe("finals");
  expect(finalRed?.standings).toHaveLength(2);
  expect(finalRed?.ownStatus).toBe("competing");
  expect(finalMate).toEqual(finalRed);
  expect((await recovered.enter(h("green")))?.qualifier?.ownStatus).toBe("eliminated");

  const before = store.read(matchId);
  const dissolved = grouped.map(({ userId, seatId, name }) => ({ userId, seatId, name }));
  expect(() => load("restore", { seats: dissolved })).toThrow("Invalid native checkpoint");
  expect(store.read(matchId)).toEqual(before);
});
