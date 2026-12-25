import { afterEach, describe, expect, test } from "bun:test";
import type { CEETournamentInfo } from "../src/shared/CEETournament";
import type { AdminTournament, AdminTournamentDetail, AuditEntry } from "../src/shared/ApiContract";
import { createAccountTestApp } from "./AccountFixtures";
import { CEETournamentArena, openCup, openMatch, ORGANIZER } from "./support/CEETournamentArena";
import { chronicleRecord, HOUR, tournamentInfo } from "./support/CEETournamentRecords";

const ADMIN_QQ = "90001";
let arena: CEETournamentArena;
afterEach(() => {
  arena.finish();
});

/** 后台连着一个真的赛事服务：站长、两个普通账号，以及各种现成的写法。 */
async function office() {
  arena = new CEETournamentArena();
  const app = createAccountTestApp({
    adminQqNumbers: [ADMIN_QQ],
    tournaments: arena.service.admin,
    now: () => arena.now,
  });
  const signIn = async (qqNumber: string, name: string) => {
    const { cookie } = await app.signIn(qqNumber, name);
    const { id } = (await app.rpc("account/me", undefined, cookie)).body as { id: string };
    return { id, name, cookie };
  };
  const admin = await signIn(ADMIN_QQ, "站长");
  const alice = await signIn("10001", "Alice");
  const bob = await signIn("20002", "Bob");
  const call = async <B>(path: string, input: unknown, cookie = admin.cookie) => {
    const { status, body } = await app.rpc(`admin/tournaments/${path}`, input, cookie);
    return { status, body: body as B, code: (body as { code?: string }).code };
  };
  const list = async (input: Record<string, unknown> = {}) =>
    (await call<{ items: AdminTournament[]; total: number }>("list", input)).body;
  const create = async (info: Partial<CEETournamentInfo> = {}, more: object = {}) =>
    (
      await call<AdminTournamentDetail>("create", {
        info: tournamentInfo(info),
        official: false,
        ...more,
      })
    ).body;
  const audits = async () => {
    const { body } = await app.rpc("admin/audit/list", {}, admin.cookie);
    return (body as { items: AuditEntry[] }).items
      .filter(({ targetType }) => targetType === "tournament")
      .map(({ action, targetId, detail }) => ({ action, targetId, detail }));
  };
  return { ...app, admin, alice, bob, call, list, create, audits };
}

describe("管理后台：赛事", () => {
  test("只有管理员能用；没有启用锦标赛时说明白", async () => {
    const { call, alice } = await office();
    for (const [path, input] of [
      ["list", {}],
      ["get", { tournamentId: "x" }],
      ["remove", { tournamentId: "x" }],
    ] as const)
      expect((await call(path, input, alice.cookie)).status).toBe(403);
    const { rpc, signIn } = createAccountTestApp({ adminQqNumbers: [ADMIN_QQ] });
    const { cookie } = await signIn(ADMIN_QQ, "站长");
    expect(await rpc("admin/tournaments/list", {}, cookie)).toMatchObject({
      status: 503,
      body: { code: "TOURNAMENT_DISABLED" },
    });
  });

  test("全部赛事都列得出来，不公开的也在；按名称、编号、是否结束与官方筛选，能翻页", async () => {
    const { list, create, alice, admin } = await office();
    const hidden = await create(
      { title: "私下约战", visibility: "members" },
      { ownerUserId: alice.id }
    );
    arena.now += 1;
    const cup = await create({ title: "官方夏季赛" }, { official: true });
    arena.now += 1;
    const short = await create({ title: "一小时快打", endAt: arena.now + HOUR });
    arena.now += 2 * HOUR;
    await arena.housekeep();

    const { items, total } = await list();
    expect(total).toBe(3);
    expect(
      items.map(({ title, phase, official, visibility }) => [title, phase, official, visibility])
    ).toEqual([
      ["一小时快打", "finished", false, "public"],
      ["官方夏季赛", "running", true, "public"],
      ["私下约战", "running", false, "members"],
    ]);
    expect(items.map(({ owner }) => owner?.name)).toEqual([admin.name, admin.name, alice.name]);
    const ids = async (input: Record<string, unknown>) =>
      (await list(input)).items.map(({ id }) => id);
    expect(await ids({ query: " 夏季 " })).toEqual([cup.id]);
    expect(await ids({ query: hidden.id })).toEqual([hidden.id]);
    expect(await ids({ finished: true })).toEqual([short.id]);
    expect(await ids({ finished: false, official: false })).toEqual([hidden.id]);
    expect(await list({ limit: 1, offset: 1 })).toMatchObject({
      total: 3,
      items: [{ id: cup.id }],
    });
  });

  test("新建时可以指定创建者，他打开赛事就能管理；指定的账号不存在就不建", async () => {
    const { call, create, list, audits, alice } = await office();
    const cup = await create({ title: "春季赛" }, { official: true, ownerUserId: alice.id });
    expect(cup).toMatchObject({
      title: "春季赛",
      official: true,
      revision: 1,
      matches: 0,
      owner: { id: alice.id, qqNumber: "10001" },
    });
    const owner = arena.client(alice.id);
    await owner.send("cee.tournament.open", { tournamentId: cup.id });
    expect(owner.self).toMatchObject({ own: true, manage: true });
    expect(await audits()).toEqual([
      {
        action: "tournament.create",
        targetId: cup.id,
        detail: { title: "春季赛", official: true, owner: "Alice" },
      },
    ]);

    const missing = { info: tournamentInfo(), official: false, ownerUserId: "nobody" };
    expect((await call("create", missing)).status).toBe(404);
    const reversed = tournamentInfo({ endAt: arena.now - HOUR });
    expect((await call("create", { info: reversed, official: false })).status).toBe(400);
    expect([(await list()).total, (await audits()).length]).toEqual([1, 1]);
  });

  test("改动马上推给开着赛事页的人；换了创建者，原来那位留在名单上但不再能管", async () => {
    const { call, create, audits, alice, bob } = await office();
    const cup = await create({ title: "春季赛" }, { ownerUserId: alice.id });
    const [before, after] = [arena.client(alice.id), arena.client(bob.id)];
    for (const client of [before, after])
      await client.send("cee.tournament.open", { tournamentId: cup.id });
    const change = {
      tournamentId: cup.id,
      revision: cup.revision,
      info: { ...cup.info, title: "春季赛（延期）", endAt: cup.info.endAt + HOUR },
      official: true,
      ownerUserId: bob.id,
    };
    const { body } = await call<AdminTournamentDetail>("update", change);
    expect(body).toMatchObject({
      title: "春季赛（延期）",
      official: true,
      revision: cup.revision + 1,
      owner: { id: bob.id },
    });
    expect(after.tournament!.info.title).toBe("春季赛（延期）");
    expect(after.self).toMatchObject({ own: true, manage: true });
    expect(before.self).toMatchObject({
      own: false,
      manage: false,
      duties: ["referee", "director"],
    });
    // 名单与主页上写的都是账号昵称，看得出是谁在办。
    expect(after.tournament!.staff.map(({ label }) => label)).toEqual(["Alice", "Bob"]);
    expect(after.tournament!.owner).toBe("Bob");
    expect((await audits())[0]).toEqual({
      action: "tournament.update",
      targetId: cup.id,
      detail: {
        title: "春季赛",
        changes: ["title", "endAt", "official", "owner"],
        official: true,
        owner: "Bob",
      },
    });

    // 照着旧内容再存一次：拒绝，也不留审计。
    expect(await call("update", change)).toMatchObject({ status: 409, code: "TOURNAMENT_CHANGED" });
    expect(await audits()).toHaveLength(2);
  });

  test("往届记录标得出来、写明时间准到哪一级，信息与官方标记能改，也能删", async () => {
    const { call, list, alice } = await office();
    const record = chronicleRecord({ rosterNote: "只留下了出线的选手", precision: "year" });
    arena.plant({ ...record, ownerAccountId: alice.id });
    const target = { tournamentId: record.id };
    expect((await list({ finished: true })).items).toMatchObject([
      {
        chronicle: { precision: "year" },
        players: null,
        champions: ["队伍2"],
        owner: { name: "Alice" },
      },
    ]);
    const change = {
      ...target,
      revision: record.revision,
      info: { ...record.info, title: "第一届春季赛（2025）" },
      official: false,
      ownerUserId: alice.id,
    };
    expect((await call<AdminTournamentDetail>("update", change)).body).toMatchObject({
      title: "第一届春季赛（2025）",
      phase: "finished",
      official: false,
      chronicle: { precision: "year" },
    });
    expect((await call("remove", target)).body).toEqual({ ok: true });
    expect((await list()).total).toBe(0);
  });

  test("打过的赛事也能删，开着的页面随即关掉；不存在的报 404", async () => {
    const { call, list, audits } = await office();
    const cup = await openCup(arena);
    await openMatch(cup);
    await cup.owner.start();
    expect((await call("remove", { tournamentId: cup.id })).body).toEqual({ ok: true });
    expect([cup.owner.tournament, cup.owner.match]).toEqual([null, null]);
    expect((await list()).total).toBe(0);
    expect(await audits()).toEqual([
      {
        action: "tournament.remove",
        targetId: cup.id,
        // 赛场里的账号不在账号库里，查不到昵称。
        detail: { title: "夏季赛", phase: "running", players: 2, owner: null },
      },
    ]);
    expect((await call("remove", { tournamentId: cup.id })).status).toBe(404);
    expect((await call("get", { tournamentId: cup.id })).status).toBe(404);
  });

  test("内容坏了、读不出来的赛事打不开，但列得到、删得掉", async () => {
    const { create, alice } = await office();
    const cup = await create({ title: "坏掉的" }, { ownerUserId: alice.id });
    await arena.advance(0);
    arena.tamper(cup.id, (record) => {
      record.members = "没有名单";
    });
    await arena.restart("crash");
    expect(arena.takeErrors()).toEqual(["有赛事读不出来，已跳过，原数据没有改动"]);
    const { admin } = arena.service;
    expect(await admin.find(cup.id)).toMatchObject({ card: { title: "坏掉的" } });
    await expect(admin.read(cup.id)).rejects.toThrow("这个赛事的数据读不出来");
    arena.takeErrors();
    await admin.remove(cup.id);
    expect(await admin.find(cup.id)).toBeNull();
    expect(arena.disk.rows.size).toBe(0);
  });

  test("正有人在打开的赛事也能删干净，不会又冒出来", async () => {
    await office();
    const owner = arena.client(ORGANIZER);
    const { tournamentId } = await owner.send("cee.tournament.create", {
      info: tournamentInfo({ endAt: arena.now + HOUR }),
    });
    arena.now += 2 * HOUR;
    await arena.housekeep();
    await arena.restart();
    const fan = arena.client("观众");
    const opening = fan.code("cee.tournament.open", { tournamentId });
    await arena.service.admin.remove(tournamentId);
    await opening;
    expect(fan.tournament ?? null).toBeNull();
    expect(await fan.code("cee.tournament.open", { tournamentId })).toBe("TOURNAMENT_NOT_FOUND");
  });
});
