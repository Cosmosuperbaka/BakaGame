import { expect, test } from "bun:test";
import { Elysia } from "elysia";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchRuntime } from "../src/application/CEEPrivateMatchRuntime";
import { createCEEMatchRoster } from "../src/domain/CEEMatchRoster";
import { createDefaultCEESettings } from "../src/shared/Index";
import { character } from "./CEENativeFixtures";
import { ceePrivateMatchCompetitionConfigRoutes } from "../src/transport/routes/CEEPrivateMatchCompetitionConfig";
import type { CEEDuelRules } from "../src/domain/CEEMatchDuel";
import { ceePrivateMatchDuelRulesRoutes } from "../src/transport/routes/CEEPrivateMatchDuelRules";

test("only owner can read/update strict rules; denied/stale requests don't overwrite", async () => {
  const origin = "http://operator.test";
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (request) => request.get("cookie") },
    (matchId) =>
      matchId === "match"
        ? {
            matchId,
            grant: (id) => (id === "owner" ? { role: "owner" } : { role: "referee" }),
          }
        : null
  );
  let revision = 1;
  let editable = true;
  let rules: CEEDuelRules = {
    seriesPoints: 1,
    exactPoints: 3,
    matchPoint: 30,
    resetBPOnOvertime: true,
    overtime: { mode: "cs" },
  };
  const newRules = {
    bestOf: 3,
    resetBPBetweenGames: true,
    seriesPoints: 0,
    exactPoints: 2,
    matchPoint: 6,
    resetBPOnOvertime: false,
    overtime: { mode: "race", target: 2 },
  };
  const readDuelRules = async () => ({ rules, revision, editable, privateAnswer: "never" });
  let resolverReads = 0;
  const app = new Elysia().use(
    ceePrivateMatchDuelRulesRoutes(
      access,
      () => {
        resolverReads++;
        return {
          readDuelRules,
          nextDuelGame: async (_, { game, expectedRevision }) => {
            if (game !== 1 || expectedRevision !== revision) return null;
            revision++;
            return { internal: "never disclose" };
          },
          updateDuelRules: async (_, replacement, expectedRevision) => {
            if (!editable || expectedRevision !== revision) return null;
            if (replacement.exactPoints === 111) throw new Error("discard private data");
            rules = {
              ...replacement,
              resetBPOnOvertime: replacement.resetBPOnOvertime ?? rules.resetBPOnOvertime,
            };
            revision++;
            return readDuelRules();
          },
        };
      },
      origin
    )
  );
  const url = `${origin}/api/cee/private-matches/match/duel-rules`;
  const get = (cookie: string) => new Request(url, { headers: { cookie } });
  const post = (cookie: string, value: unknown, from = origin) =>
    new Request(url, {
      method: "POST",
      body: JSON.stringify(value),
      headers: { cookie, origin: from, "content-type": "application/json" },
    });
  const change = { expectedRevision: 1, rules: newRules };
  for (const request of [
    get("referee"),
    post("referee", change),
    post("owner", change, "http://foreign.test"),
    post("owner", { ...change, role: "owner" }),
    post("owner", { ...change, rules: { ...newRules, overtime: { mode: "cs", target: 2 } } }),
    post("owner", { ...change, rules: { ...newRules, exactPoints: 0 } }),
    post("owner", { ...change, rules: { ...newRules, seriesPoints: 0.2 } }),
    ...["false", 0, null].map((invalid) =>
      post("owner", { ...change, rules: { ...newRules, resetBPOnOvertime: invalid } })
    ),
  ]) {
    const denied = await app.handle(request);
    expect(denied.status).toBe(404);
    expect(denied.headers.get("cache-control")).toBe("private, no-store");
    expect(await denied.json()).toEqual({ error: "not_found" });
  }
  expect(resolverReads).toBe(0);
  const next = (who: string, g: number, rev: number, from = origin) =>
    new Request(url.replace("/duel-rules", "/next-duel-game"), {
      method: "POST",
      headers: { cookie: who, origin: from, "content-type": "application/json" },
      body: JSON.stringify({ game: g, expectedRevision: rev }),
    });
  for (const req of [
    next("referee", 1, 1),
    next("owner", 1, 1, "http://foreign.test"),
    next("owner", 6, 1),
  ])
    expect((await app.handle(req)).status).toBe(404);
  expect(resolverReads).toBe(0);
  expect(await (await app.handle(get("owner"))).json()).toEqual({
    rules: {
      seriesPoints: 1,
      exactPoints: 3,
      matchPoint: 30,
      overtime: { mode: "cs" },
      resetBPOnOvertime: true,
    },
    revision: 1,
    editable: true,
  });
  expect(await (await app.handle(post("owner", change))).json()).toEqual({
    rules: newRules,
    revision: 2,
    editable: true,
  });
  const stale = await app.handle(
    post("owner", { ...change, rules: { ...newRules, exactPoints: 99 } })
  );
  expect(stale.status).toBe(409);
  expect(await stale.json()).toEqual({ error: "stale_revision" });
  const uncertain = await app.handle(
    post("owner", {
      expectedRevision: 2,
      rules: { ...newRules, exactPoints: 111 },
    })
  );
  expect(uncertain.status).toBe(503);
  expect(await uncertain.json()).toEqual({ error: "outcome_unknown" });
  editable = false;
  const locked = await app.handle(post("owner", { ...change, expectedRevision: 2 }));
  expect(locked.status).toBe(409);
  expect(await locked.json()).toEqual({ error: "rules_locked" });
  expect(await (await app.handle(get("owner"))).json()).toEqual({
    rules: newRules,
    revision: 2,
    editable: false,
  });
  expect(await (await app.handle(next("owner", 1, 2))).json()).toEqual({ ok: true });
  expect((await app.handle(next("owner", 1, 2))).status).toBe(409);
});

test("real native first-question start locks rules while answer selection is pending and after settlement", async () => {
  const origin = "http://operator.test";
  const matchId = "race";
  const entrants = [
    { userId: "red", seatId: "seat-red", teamId: "r" },
    { userId: "blue", seatId: "seat-blue", teamId: "b" },
    { userId: "red-two", seatId: "seat-red-two", teamId: "r" },
  ];
  const roster = createCEEMatchRoster({
    matchId,
    entrants,
    ownerUserId: "owner",
    refereeUserIds: [],
  });
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (request) => request.get("cookie") },
    () => roster
  );
  const selectionStarted = Promise.withResolvers<void>();
  const selection = Promise.withResolvers<ReturnType<typeof character>>();
  const runtime = new CEEPrivateMatchRuntime({
    matchId,
    roomId: "fixed",
    access,
    seats: entrants.map((seat) => ({ ...seat, name: seat.userId })),
    settings: { ...createDefaultCEESettings(2026), nonstopMode: true, timeLimit: 0 },
    pickAnswer: () => {
      selectionStarted.resolve();
      return selection.promise;
    },
    getCharacter: async (id) => character(id),
    catalog: { version: "1", seriesKeyFor: () => "series" },
    duel: { teams: ["r", "b"] },
  });
  const app = new Elysia()
    .use(ceePrivateMatchDuelRulesRoutes(access, () => runtime, origin))
    .use(ceePrivateMatchCompetitionConfigRoutes(access, () => runtime, origin));
  const url = `${origin}/api/cee/private-matches/${matchId}/duel-rules`;
  const get = async () =>
    (await app.handle(new Request(url, { headers: { cookie: "owner" } }))).json();
  const update = (
    expectedRevision: number,
    rules: Omit<CEEDuelRules, "resetBPOnOvertime"> & { resetBPOnOvertime?: boolean }
  ) =>
    app.handle(
      new Request(url, {
        method: "POST",
        body: JSON.stringify({ expectedRevision, rules }),
        headers: { cookie: "owner", origin, "content-type": "application/json" },
      })
    );
  const starting = await get();
  expect(starting.rules.resetBPOnOvertime).toBe(true);
  const saved = await (
    await update(starting.revision, { ...starting.rules, resetBPOnOvertime: false })
  ).json();
  expect(saved.rules.resetBPOnOvertime).toBe(false);
  const { resetBPOnOvertime: omitted, ...legacy } = saved.rules;
  expect(omitted).toBe(false);
  const edited = await (await update(saved.revision, { ...legacy, seriesPoints: 2 })).json();
  expect(edited.rules.resetBPOnOvertime).toBe(false);
  const modeUrl = `${origin}/api/cee/private-matches/${matchId}/competition-config`;
  const modeChange = (revision: number, mode: string, extra = {}) =>
    app.handle(
      new Request(modeUrl, {
        method: "POST",
        headers: { cookie: "owner", origin, "content-type": "application/json" },
        body: JSON.stringify({
          expectedRevision: revision,
          config: { mode, qualifierQuestions: 4, matchPoint: 12, ...extra },
        }),
      })
    );
  expect(
    (await modeChange(edited.revision, "individualQualifier", { resetBPOnOvertime: true })).status
  ).toBe(404);
  const qualifier = await (await modeChange(edited.revision, "individualQualifier")).json();
  expect(qualifier.config).not.toHaveProperty("resetBPOnOvertime");
  expect((await modeChange(qualifier.revision, "duel")).status).toBe(200);
  const before = await get();
  expect(before.rules.resetBPOnOvertime).toBe(false);
  const opening = runtime.open(new Headers({ cookie: "owner" }));
  await selectionStarted.promise;
  try {
    expect((await get()).editable).toBe(false);
    expect((await update(before.revision, { ...before.rules, exactPoints: 9 })).status).toBe(409);
  } finally {
    selection.resolve(character(1));
  }
  const view = await opening;
  if (!view?.roundId) throw new Error("Round was not opened");
  await runtime.guess(new Headers({ cookie: "red" }), view.roundId, 1);
  expect((await runtime.guess(new Headers({ cookie: "blue" }), view.roundId, 1))?.phase).toBe(
    "settled"
  );
  const after = await get();
  expect(after).toMatchObject({ editable: false, rules: before.rules });
  expect((await update(after.revision, { ...after.rules, exactPoints: 9 })).status).toBe(409);
  expect((await get()).rules).toEqual(before.rules);
});
