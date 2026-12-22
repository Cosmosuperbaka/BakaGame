import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CEEPrivateMatchProvisionService } from "../src/application/CEEPrivateMatchProvisionService";
import { createCEEPrivateMatchProvisionStore } from "../src/infrastructure/CEEPrivateMatchProvisionStore";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createCEEPrivateMatchBackup } from "../src/infrastructure/CEEPrivateMatchBackup";
import { createCEEProvisionedMatchTransport } from "../src/transport/routes/CEEProvisionedMatchTransport";
import { createDefaultCEESettings } from "../src/shared/Index";
import { makeOfflineData } from "./support/CEEOfflineAnimeDirectory";
const origin = "http://127.0.0.1:47851",
  base = "/api/cee/tournament-events";
const scopes = new Map([
  ["first", "fixture-account-a"],
  ["second", "fixture-account-b"],
  ["player", "fixture-account-c"],
  ["other", "fixture-account-d"],
]);

test("event HTTP boundary: identity before query, nested lists, independent teams, private rooms, strict origin and old backup refusal", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cee-local-event-boundary-"));
  const provisionPath = join(dir, "provision.sqlite"),
    gameplayPath = join(dir, "gameplay.sqlite");
  const store = createCEEPrivateMatchProvisionStore(provisionPath);
  const gameplay = new CEEPrivateMatchRuntimeStore({ path: gameplayPath, create: true });
  let closed = false;
  try {
    const svc = new CEEPrivateMatchProvisionService({
      accounts: { currentUserId: async (h) => scopes.get(h.get("cookie") ?? "") ?? null },
      store,
      mayCreate: (id) => id === scopes.get("first") || id === scopes.get("second"),
    });
    const opt = {
      trustedOrigin: origin,
      findRuntime: () => undefined,
      findBroadcast: () => undefined,
    };
    const closedApp = createCEEProvisionedMatchTransport(svc, opt);
    expect(
      (await closedApp.handle(new Request(origin + base, { headers: { cookie: "first" } }))).status
    ).toBe(404);
    const http = createCEEProvisionedMatchTransport(svc, { ...opt, eventDirectory: true });
    const send = (who: string, path: string, body?: unknown, site = origin) =>
      http.handle(
        new Request(origin + base + path, {
          method: body === undefined ? "GET" : "POST",
          headers: { cookie: who, origin: site, "content-type": "application/json" },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        })
      );
    const sendJSON = async (w: string, p: string, b?: unknown) => (await send(w, p, b)).json();
    const denied = async (r: Response) => {
      expect(r.status).toBe(404);
      expect(await r.json()).toEqual({ error: "not_found" });
      expect(r.headers.get("cache-control")).toContain("no-store");
    };
    await denied(await send("", ""));
    await denied(await send("player", "", { title: "越权", teamNames: [] }));
    await denied(
      await send("first", "", { title: "外来请求", teamNames: [] }, "http://different.test")
    );
    await denied(
      await send("first", "", { title: "夹具", teamNames: [], ownerUserId: "invented" })
    );
    const a = await sendJSON("first", "", { title: "第一季", teamNames: ["星海", "冬木"] });
    const b = await sendJSON("second", "", { title: "第二季", teamNames: [] });
    expect(a.role).toBe("owner");
    expect(b.role).toBe("owner");
    expect(a.eventId).not.toEqual(b.eventId);
    expect((await sendJSON("first", "")).events.map((v: { eventId: string }) => v.eventId)).toEqual(
      [a.eventId]
    );
    expect(await sendJSON("other", "")).toEqual({ canCreate: false, events: [] });
    await denied(await send("other", "/" + a.eventId));
    const post = async (key: string, label: string, teamId: string) => {
      const applied = await sendJSON(key, "/" + a.eventId + "/applications", { label });
      expect(applied.role).toBe("applicant");
      expect(applied.rooms).toEqual([]);
      expect(applied.teams).toEqual([]);
      expect(applied.applications).toBeUndefined();
      const before = await sendJSON("first", "/" + a.eventId);
      const approved = await sendJSON("first", "/" + a.eventId + "/review", {
        expectedRevision: before.revision,
        applicationId: applied.own.applicationId,
        teamId,
      });
      expect(
        approved.applications.some(
          (u: { applicationId: string; teamId: string }) =>
            u.applicationId === applied.own.applicationId && u.teamId === teamId
        )
      ).toBe(true);
      return applied.own.applicationId as string;
    };
    const one = await post("player", "一号", "team-1"),
      two = await post("other", "二号", "team-2");
    const before = await sendJSON("first", "/" + a.eventId);
    const startAt = Date.now() - 500,
      endAt = startAt + 3600000;
    const room = await sendJSON("first", "/" + a.eventId + "/rooms", {
      expectedRevision: before.revision,
      title: "第一场",
      timeZone: "Asia/Shanghai",
      startAt,
      endAt,
      mode: "duel",
      teamIds: ["team-1", "team-2"],
      applicationIds: [one, two],
    });
    expect(room.rooms.length).toBe(1);
    const matchId = room.rooms[0].matchId;
    const pub = await sendJSON("player", "/" + a.eventId);
    expect(pub.rooms[0].matchId).toBe(matchId);
    expect(pub.applications).toBeUndefined();
    expect(JSON.stringify(pub)).not.toContain("fixture-account");
    await denied(await send("second", "/" + a.eventId));
    expect((await sendJSON("first", "/import", { matchId })).eventId).toBe(a.eventId);
    const oldPath = origin + "/api/cee/organizer-matches/" + matchId + "/application";
    await denied(await http.handle(new Request(oldPath, { headers: { cookie: "second" } })));
    expect(
      (await http.handle(new Request(oldPath, { headers: { cookie: "player" } }))).status
    ).toBe(200);
    await denied(await send("second", "/import", { matchId }));
    // The backup source below must contain exactly *one* normal room: its refusal must be
    // caused by event/link rows, not an unrelated second legacy/native room.
    store.close();
    gameplay.close();
    closed = true;
    const copy = readFileSync(provisionPath);
    const target = join(dir, "backup");
    expect(() =>
      createCEEPrivateMatchBackup({
        matchId,
        provisionPath,
        gameplayPath,
        artifactDirectory: target,
        configure: { ...makeOfflineData(), settings: createDefaultCEESettings(2026) },
      })
    ).toThrow("exactly one requested match");
    expect(existsSync(target)).toBe(false);
    expect(readFileSync(provisionPath).equals(copy)).toBe(true);
    const oldStore = createCEEPrivateMatchProvisionStore(join(dir, "independent-legacy.sqlite"));
    try {
      const oldSvc = new CEEPrivateMatchProvisionService({
        accounts: { currentUserId: async (h) => scopes.get(h.get("cookie") ?? "") ?? null },
        store: oldStore,
        mayCreate: () => true,
      });
      const oldHttp = createCEEProvisionedMatchTransport(oldSvc, { ...opt, eventDirectory: true });
      const oldStart = Date.now() - 500;
      const legacy = await oldSvc.create(new Headers({ cookie: "first" }), {
        title: "旧房单独报名",
        timeZone: "Asia/Shanghai",
        startAt: oldStart,
        endAt: oldStart + 3600000,
        mode: "duel",
        seatLimit: 2,
      });
      expect(legacy).toBeTruthy();
      const legacyPrefix = origin + "/api/cee/organizer-matches/" + legacy!.matchId;
      const untouched = await oldHttp.handle(
        new Request(legacyPrefix + "/application", { headers: { cookie: "second" } })
      );
      expect(untouched.status).toBe(200);
      expect((await untouched.json()).title).toBe("旧房单独报名");
    } finally {
      oldStore.close();
    }
  } finally {
    if (!closed) {
      store.close();
      gameplay.close();
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
