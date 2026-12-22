import { expect, test } from "bun:test";
import { Elysia } from "elysia";
import { CEEPrivateMatchRuntime } from "../src/application/CEEPrivateMatchRuntime";
import { createCEEMatchRoster } from "../src/domain/CEEMatchRoster";
import { createDefaultCEESettings } from "../src/shared/Index";
import { character } from "./CEENativeFixtures";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { ceePrivateMatchCompetitionConfigRoutes } from "../src/transport/routes/CEEPrivateMatchCompetitionConfig";

test("private mode config authorizes owner, validates exact schema, and forwards only the current revision", async () => {
  const origin = "http://operator.test";
  const match = "registered-match";
  const path = `${origin}/api/cee/private-matches/${match}/competition-config`;
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("cookie") },
    (matchId) =>
      match === matchId
        ? {
            matchId,
            grant: (id) => (id === "owner" ? { role: "owner" } : { role: "referee" }),
          }
        : null
  );
  let runtimeReads = 0;
  let writes = 0;
  let editable = true;
  let revision = 1;
  type Config = Awaited<
    ReturnType<
      NonNullable<
        ReturnType<Parameters<typeof ceePrivateMatchCompetitionConfigRoutes>[1]>
      >["readCompetitionConfig"]
    >
  >;
  const modes = ["duel", "teamQualifier"] as const;
  let config: NonNullable<Config>["config"] = { mode: null, qualifierQuestions: 6, matchPoint: 30 };
  const view = () => ({
    config,
    availableModes: modes,
    editable,
    revision,
    undisclosed: "do not include",
  });
  const app = new Elysia().use(
    ceePrivateMatchCompetitionConfigRoutes(
      access,
      () => {
        runtimeReads++;
        return {
          readCompetitionConfig: async () => view(),
          updateCompetitionConfig: async (_, next, expectedRevision) => {
            if (!editable || revision !== expectedRevision) return null;
            const value = next as NonNullable<Config>["config"];
            if (value.mode !== "duel" && value.mode !== "teamQualifier") return null;
            config = value;
            revision++;
            writes++;
            return view();
          },
        };
      },
      origin
    )
  );
  const get = (cookie: string) => app.handle(new Request(path, { headers: { cookie } }));
  const post = (cookie: string, value: unknown, from?: string) =>
    app.handle(
      new Request(path, {
        method: "POST",
        body: JSON.stringify(value),
        headers: {
          cookie,
          "content-type": "application/json",
          ...(from ? { origin: from } : {}),
        },
      })
    );
  const change = {
    expectedRevision: 1,
    config: { mode: "teamQualifier", qualifierQuestions: 4, matchPoint: 8 },
  };
  for (const request of [
    () => get("referee"),
    () => post("referee", change, origin),
    () => post("owner", change),
    () => post("owner", change, "http://rejected.test"),
    () => post("owner", { ...change, config: { ...change.config, entrantIds: ["x"] } }, origin),
    () => post("owner", { ...change, config: { ...change.config, mode: null } }, origin),
    () =>
      post("owner", { ...change, config: { ...change.config, qualifierQuestions: 1001 } }, origin),
    () => post("owner", { ...change, config: { ...change.config, matchPoint: 1.25 } }, origin),
  ]) {
    const denied = await request();
    expect(denied.status).toBe(404);
    expect(denied.headers.get("cache-control")).toBe("private, no-store");
    expect(await denied.json()).toEqual({ error: "not_found" });
  }
  expect(runtimeReads).toBe(0);
  expect(await (await get("owner")).json()).toEqual({
    config,
    availableModes: modes,
    revision: 1,
    editable: true,
  });
  expect(
    (
      await post(
        "owner",
        { ...change, config: { ...change.config, mode: "individualQualifier" } },
        origin
      )
    ).status
  ).toBe(409);
  expect(await (await post("owner", change, origin)).json()).toEqual({
    config: change.config,
    availableModes: modes,
    revision: 2,
    editable: true,
  });
  expect(await (await post("owner", change, origin)).json()).toEqual({ error: "stale_revision" });
  editable = false;
  expect(await (await post("owner", { ...change, expectedRevision: 2 }, origin)).json()).toEqual({
    error: "rules_locked",
  });
  expect(writes).toBe(1);
});

test("real configuration route matches roster capabilities and refuses race against first question open", async () => {
  const matchId = "configured";
  const origin = "http://operator.test";
  const path = `${origin}/api/cee/private-matches/${matchId}/competition-config`;
  const entrants = ["a", "b", "c"].map((id) => ({ userId: id, seatId: id, teamId: id }));
  const roster = createCEEMatchRoster({
    matchId,
    entrants,
    ownerUserId: "owner",
    refereeUserIds: [],
  });
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("cookie") },
    () => roster
  );
  const pickerEntered = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<ReturnType<typeof character>>();
  const runtime = new CEEPrivateMatchRuntime({
    matchId,
    roomId: "fixed",
    access,
    seats: entrants.map((seat) => ({ ...seat, name: seat.userId })),
    settings: { ...createDefaultCEESettings(2026), nonstopMode: true, timeLimit: 0 },
    catalog: { version: "1", seriesKeyFor: () => "series" },
    getCharacter: async (id) => character(id),
    pickAnswer: () => {
      pickerEntered.resolve();
      return answer.promise;
    },
  });
  const app = new Elysia().use(
    ceePrivateMatchCompetitionConfigRoutes(access, () => runtime, origin)
  );
  const read = async () =>
    (await app.handle(new Request(path, { headers: { cookie: "owner" } }))).json();
  const write = (expectedRevision: number, mode: string) =>
    app.handle(
      new Request(path, {
        method: "POST",
        headers: { origin, cookie: "owner", "content-type": "application/json" },
        body: JSON.stringify({
          expectedRevision,
          config: { mode, qualifierQuestions: 1, matchPoint: 3 },
        }),
      })
    );
  const initial = await read();
  expect(initial.availableModes).toEqual(["teamQualifier", "individualQualifier"]);
  expect(await (await write(initial.revision, "duel")).json()).toEqual({
    error: "mode_unavailable",
  });
  const configured = await (await write(initial.revision, "teamQualifier")).json();
  expect(configured.config.mode).toBe("teamQualifier");
  const opening = runtime.open(new Headers({ cookie: "owner" }));
  await pickerEntered.promise;
  try {
    expect((await read()).editable).toBe(false);
    expect((await write(configured.revision, "individualQualifier")).status).toBe(409);
  } finally {
    answer.resolve(character(1));
  }
  expect((await opening)?.qualifier?.phase).toBe("qualifier");
  const locked = await read();
  expect(locked.config.mode).toBe("teamQualifier");
  expect((await write(locked.revision, "individualQualifier")).status).toBe(409);
});

test("read-only recovery marker is owner-only and belongs to durable qualifier, not any locked mode", async () => {
  const origin = "http://operator.test";
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("cookie") },
    (matchId) => ({ matchId, grant: (id) => ({ role: id === "owner" ? "owner" : "referee" }) })
  );
  const app = new Elysia().use(
    ceePrivateMatchCompetitionConfigRoutes(
      access,
      (matchId) => ({
        usesDurableAdjudication: () => matchId !== "ordinary",
        readCompetitionConfig: async () => ({
          config: {
            mode: matchId === "duel" ? "duel" : "teamQualifier",
            qualifierQuestions: 2,
            matchPoint: 8,
          },
          availableModes: ["teamQualifier", "duel"],
          editable: false,
          revision: 7,
        }),
        updateCompetitionConfig: async () => null,
      }),
      origin
    )
  );
  const get = (matchId: string, cookie = "owner") =>
    app.handle(
      new Request(`${origin}/api/cee/private-matches/${matchId}/competition-config`, {
        headers: { cookie },
      })
    );
  expect((await get("durable", "referee")).status).toBe(404);
  expect(await (await get("durable")).json()).toMatchObject({
    fixedForRecovery: true,
    editable: false,
  });
  expect(await (await get("ordinary")).json()).not.toHaveProperty("fixedForRecovery");
  expect(await (await get("duel")).json()).not.toHaveProperty("fixedForRecovery");
});
