import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CEEPrivateMatchProvisionService } from "../src/application/CEEPrivateMatchProvisionService";
import { CEEPrivateMatchProvisionRegistry } from "../src/application/CEEPrivateMatchProvisionRegistry";
import { createCEEPrivateMatchProvisionStore } from "../src/infrastructure/CEEPrivateMatchProvisionStore";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createCEEProvisionedMatchTransport } from "../src/transport/routes/CEEProvisionedMatchTransport";
import { createDefaultCEESettings } from "../src/shared/Index";
import { character } from "./CEENativeFixtures";
import { removeOwnedFixtureDirectory } from "./support/CEEPrivateFixtureCleanup";
import type { BracketMatchView } from "../src/domain/CEETournamentBracket";

test("owner configures and runs real durable double elimination with automatic winner and loser routing", async () => {
  const root = realpathSync(tmpdir()),
    dir = mkdtempSync(join(root, "cee-bracket-flow-"));
  const store = createCEEPrivateMatchProvisionStore(join(dir, "event.sqlite"));
  const gameplay = new CEEPrivateMatchRuntimeStore({
    path: join(dir, "gameplay.sqlite"),
    create: true,
  });
  const now = Date.now(),
    origin = "http://127.0.0.1:41234";
  const actor = (key: string) =>
    new Headers({ fixture: key, origin, "content-type": "application/json" });
  const svc = new CEEPrivateMatchProvisionService({
    accounts: { currentUserId: async (h) => h.get("fixture") },
    store,
    now: () => now,
    mayCreate: (id) => id === "owner",
  });
  const registry = new CEEPrivateMatchProvisionRegistry({
    provision: svc,
    checkpointStore: gameplay,
    configure: () => ({
      now: () => now,
      pickAnswer: async () => character(1),
      getCharacter: async (id) => character(id),
      catalog: { version: "bracket-fixture", seriesKeyFor: (id) => "series-" + id },
      settings: {
        ...createDefaultCEESettings(2026),
        maxAttempts: 1,
        timeLimit: 0,
        syncMode: false,
      },
      duelRules: { matchPoint: 1, bestOf: 5 },
    }),
  });
  const http = createCEEProvisionedMatchTransport(svc, {
    trustedOrigin: origin,
    eventDirectory: true,
    findRuntime: registry.findRuntime,
    findBroadcast: () => undefined,
  });
  const call = (who: string, path: string, body?: unknown) =>
    http.handle(
      new Request(origin + "/api/cee/tournament-events" + path, {
        method: body === undefined ? "GET" : "POST",
        headers: actor(who),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    );
  const send = async (who: string, path: string, body?: unknown) => {
    const response = await call(who, path, body);
    expect(response.status).toBe(200);
    return response.json();
  };
  try {
    const created = await send("owner", "", {
      title: "测试杯",
      teamNames: ["甲", "乙", "丙", "丁"],
    });
    const path = "/" + created.eventId,
      players = new Map<string, { user: string; applicationId: string }>();
    for (let i = 1; i <= 4; i++) {
      const user = "player-" + i,
        team = "team-" + i;
      const app = await send(user, path + "/applications", { label: "选手" + i });
      const before = await send("owner", path);
      await send("owner", path + "/review", {
        applicationId: app.own.applicationId,
        teamId: team,
        expectedRevision: before.revision,
      });
      players.set(team, { user, applicationId: app.own.applicationId });
    }
    const before = await send("owner", path);
    const cfg = {
      seeds: [...players.keys()],
      bestOf: 1,
      finalBestOf: 1,
      resetFinal: true,
      expectedRevision: before.revision,
    };
    expect((await call("player-1", path + "/stage/elimination", cfg)).status).toBe(404);
    const seeded = await send("owner", path + "/stage/elimination", cfg);
    expect(seeded.stage.matches.filter((m: BracketMatchView) => m.status === "ready")).toHaveLength(
      2
    );
    expect((await call("outsider", path)).status).toBe(404);
    const play = async (nodeId: string, winner: 0 | 1) => {
      const v = await send("owner", path);
      const node = (v.stage.matches as BracketMatchView[]).find((m) => m.id === nodeId)!;
      expect(node.status).toBe("ready");
      const teams = node.teams as [string, string];
      const body = {
        expectedRevision: v.revision,
        title: nodeId,
        startAt: now - 1000,
        endAt: now + 3600000,
        timeZone: "UTC",
        mode: "duel",
        teamIds: teams,
        applicationIds: teams.map((t) => players.get(t)!.applicationId),
        bracketNodeId: nodeId,
      };
      expect(
        (await call("owner", path + "/rooms", { ...body, teamIds: [...teams].reverse() })).status
      ).toBe(404);
      const made = await send("owner", path + "/rooms", body);
      const bound = (made.stage.matches as BracketMatchView[]).find((m) => m.id === nodeId)!;
      expect(bound.status).toBe("scheduled");
      const matchId = bound.matchId!;
      expect((await call("owner", path + "/rooms", body)).status).toBe(404);
      expect(
        (
          await call("owner", path + "/stage/elimination", {
            ...cfg,
            expectedRevision: made.revision,
          })
        ).status
      ).toBe(404);
      const rt = registry.findRuntime(matchId)!;
      const rules = (await rt.readDuelRules(actor("owner")))!;
      expect(rules.rules.bestOf ?? 1).toBe(1);
      expect(
        await rt.updateDuelRules(actor("owner"), { ...rules.rules, bestOf: 3 }, rules.revision)
      ).toBeNull();
      expect(rt.committedDuelResult()).toBeNull();
      const winning = players.get(teams[winner])!.user,
        losing = players.get(teams[winner === 0 ? 1 : 0])!.user;
      for (let q = 0; q < 2; q++) {
        const round = (await rt.open(actor("owner")))!.roundId!;
        expect(await rt.guess(actor(winning), round, 1)).not.toBeNull();
        expect(await rt.guess(actor(losing), round, 2 + q)).not.toBeNull();
      }
      expect(rt.committedDuelResult()).toMatchObject({
        winner,
        wins: winner === 0 ? [1, 0] : [0, 1],
      });
      expect(registry.reload(matchId)).toBe(true);
      const synced = await send("owner", path);
      expect(
        (synced.stage.matches as BracketMatchView[]).find((m) => m.id === nodeId)
      ).toMatchObject({ status: "complete", winner: teams[winner] });
      const outsider = players.get([...players.keys()].find((t) => !teams.includes(t))!)!.user;
      const publicView = await send(outsider, path);
      expect(
        (publicView.stage.matches as BracketMatchView[]).find((m) => m.id === nodeId)?.matchId
      ).toBeUndefined();
    };
    await play("U1-0", 0);
    await play("U1-1", 0);
    await play("U2-0", 0);
    await play("L1-0", 0);
    await play("L2-0", 0);
    await play("F1", 1);
    await play("F2", 0);
    const finished = await send("owner", path);
    expect(finished.stage.champion).toBe("team-1");
    expect(finished.stage.matches.every((m: BracketMatchView) => m.status === "complete")).toBe(
      true
    );
    expect(store.events?.read(created.eventId)?.stage?.bindings.every((b) => b.result)).toBe(true);
  } finally {
    gameplay.close();
    store.close();
    removeOwnedFixtureDirectory(dir, root, "cee-bracket-flow-");
  }
});
