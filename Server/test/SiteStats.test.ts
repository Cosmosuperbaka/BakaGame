import { describe, expect, test } from "bun:test";

import { SITE_PAGES } from "../src/mcp/SiteMap";
import { normalizeVisitPath, SiteStatsService } from "../src/application/SiteStatsService";
import { beijingDay } from "../src/domain/BeijingDay";
import { EventLogger } from "../src/infrastructure/EventLogger";
import { deriveSentryApiConfig, SentryApiClient } from "../src/infrastructure/SentryApi";
import {
  ACCOUNT_TEST_SECRET,
  createAccountTestApp,
  MemorySiteStatsRepository,
} from "./AccountFixtures";
import { requestUrlText } from "./RequestFixtures";

const VISITOR = "visitor-0123456789abcdef";

describe("站点访问统计", () => {
  test("路径只按板块折叠，房号与未知路径不落库", () => {
    expect(normalizeVisitPath("/")).toBe("/");
    expect(normalizeVisitPath("/WhoIsFaker?ref=x")).toBe("/whoisfaker");
    expect(normalizeVisitPath("/songuessr/room/4821")).toBe("/songuessr/room");
    expect(normalizeVisitPath("/songuessr/solo")).toBe("/songuessr/solo");
    expect(normalizeVisitPath("/cee/room/1234#chat")).toBe("/cee/room");
    expect(normalizeVisitPath("/admin/users/abc")).toBe("/admin");
    expect(normalizeVisitPath("/wp-login.php")).toBe("other");
  });

  test("站点地图登记的页面都有自己的板块，不再混进 other；页内标签与查询串折叠", () => {
    expect(normalizeVisitPath("/abouts")).toBe("/abouts");
    expect(normalizeVisitPath("/abouts?tab=credits")).toBe("/abouts");
    expect(normalizeVisitPath("/status")).toBe("/status");
    // 每个登记路径（含两段的单人练习）都能被统计到，漏登记会立刻在这里红。
    for (const page of SITE_PAGES) expect(normalizeVisitPath(page.path)).toBe(page.path);
    // 只有玩法大厅有房间页：别的板块下的第二段仍折叠到板块本身。
    expect(normalizeVisitPath("/status/anything")).toBe("/status");
    expect(normalizeVisitPath("/abouts/room/1")).toBe("/abouts");
  });

  test("同一访客同日累加浏览，跨天摘要不同且不含原始 ID", async () => {
    let clock = Date.parse("2026-10-20T15:30:00Z"); // 北京时间 10-20 23:30
    const repository = new MemorySiteStatsRepository();
    const visits = new SiteStatsService({
      repository,
      secret: ACCOUNT_TEST_SECRET,
      logger: new EventLogger(() => {}),
      now: () => clock,
    });

    visits.record({ visitorId: VISITOR, path: "/", userId: null });
    visits.record({ visitorId: VISITOR, path: "/cee/room/1234", userId: "user-1" });
    await visits.flush();
    visits.record({ visitorId: VISITOR, path: "/", userId: null });
    await visits.flush();
    clock += 60 * 60 * 1000; // 跨过北京时间零点
    visits.record({ visitorId: VISITOR, path: "/", userId: null });
    await visits.flush();

    const rows = [...repository.visitors.values()];
    expect(rows.map((row) => [row.day, row.views, row.userId])).toEqual([
      ["2026-10-20", 3, "user-1"],
      ["2026-10-21", 1, null],
    ]);
    expect(rows[0]!.visitorHash).not.toBe(rows[1]!.visitorHash);
    expect(rows.some((row) => row.visitorHash.includes(VISITOR))).toBe(false);
    expect(await repository.pages("2026-10-20", 10)).toEqual([
      { path: "/", views: 3 },
      { path: "/cee/room", views: 1 },
    ]);
  });

  test("写库失败丢弃本窗口，之后照常统计；过期访客行被清理", async () => {
    let clock = Date.parse("2026-10-20T04:00:00Z");
    const repository = new MemorySiteStatsRepository();
    const visits = new SiteStatsService({
      repository,
      secret: ACCOUNT_TEST_SECRET,
      logger: new EventLogger(() => {}),
      now: () => clock,
    });
    repository.failNext = true;
    visits.record({ visitorId: VISITOR, path: "/", userId: null });
    await visits.flush();
    expect(repository.visitors.size).toBe(0);
    visits.record({ visitorId: VISITOR, path: "/", userId: null });
    await visits.close();
    expect(repository.visitors.size).toBe(1);

    clock += 91 * 24 * 60 * 60 * 1000;
    expect(await visits.purge()).toBe(1);
    expect(repository.visitors.size).toBe(0);
    expect(repository.pageRows.size).toBe(1);
  });

  test("上报接口游客可用、登录后关联账号，非法访客 ID 被拒", async () => {
    const { rpc, signIn, visits, siteStats } = createAccountTestApp();
    const { cookie } = await signIn("10001", "Alice");
    expect((await rpc("site/visit", { visitorId: VISITOR, path: "/" })).body).toEqual({ ok: true });
    expect(
      (
        await rpc(
          "site/visit",
          { visitorId: "visitor-fedcba9876543210", path: "/whoisfaker" },
          cookie
        )
      ).status
    ).toBe(200);
    expect((await rpc("site/visit", { visitorId: "short", path: "/" })).status).toBe(400);
    await visits.flush();
    expect([...siteStats.visitors.values()].map((row) => Boolean(row.userId)).sort()).toEqual([
      false,
      true,
    ]);
  });
});

describe("后台概览", () => {
  test("汇总账号、反馈、实时房间与按日访问，缺日补零", async () => {
    const clock = Date.parse("2026-10-20T04:00:00Z");
    const ctx = createAccountTestApp({ adminQqNumbers: ["90001"], now: () => clock });
    const admin = await ctx.signIn("90001", "管理员");
    const alice = await ctx.signIn("10001", "Alice");
    await ctx.rpc("feedback/create", { kind: "bug", title: "t", content: "c" }, alice.cookie);
    await ctx.rpc("site/visit", { visitorId: VISITOR, path: "/cee" });
    await ctx.visits.flush();

    expect((await ctx.rpc("admin/stats/overview", { days: 3 }, alice.cookie)).status).toBe(403);
    const overview = await ctx.rpc("admin/stats/overview", { days: 3 }, admin.cookie);
    expect(overview.status).toBe(200);
    expect(overview.body).toMatchObject({
      // Better Auth 以真实时间写 createdAt，「今日新增」在下一个用例里用固定行断言。
      users: { total: 2, admins: 1, banned: 0 },
      feedback: { open: 1, processing: 0, resolved: 0, closed: 0 },
      antiCheatOpen: 0,
      live: { faker: { rooms: 0, onlinePlayers: 0 } },
      pages: [{ path: "/cee", views: 1 }],
    });
    const daily = overview.body.daily as Array<{
      day: string;
      visitors: number;
      games: Record<string, number>;
    }>;
    expect(daily.map((row) => [row.day, row.visitors])).toEqual([
      ["2026-10-18", 0],
      ["2026-10-19", 0],
      [beijingDay(clock), 1],
    ]);
    expect(daily.at(-1)!.games).toEqual({ faker: 0, song: 0, cee: 0 });
    expect((await ctx.rpc("admin/stats/overview", { days: 91 }, admin.cookie)).status).toBe(400);

    expect((await ctx.rpc("admin/stats/sentry", undefined, admin.cookie)).body).toMatchObject({
      configured: false,
    });
  });
});

describe("后台概览的计数", () => {
  const clock = Date.parse("2026-10-20T04:00:00Z");

  test("今日新增从北京时间零点算起，账号计数与待复核条数进概览", async () => {
    const ctx = createAccountTestApp({ now: () => clock });
    const dayStart = Date.parse("2026-10-20T00:00:00+08:00");
    ctx.db.user.push(
      { id: "a", role: "admin", banned: false, createdAt: new Date(dayStart - 1) },
      { id: "b", role: "admin", banned: true, createdAt: new Date(dayStart) },
      { id: "c", role: null, banned: null, createdAt: new Date(clock) },
      { id: "d", role: "user", banned: true, createdAt: new Date(dayStart - 86_400_000) }
    );
    for (const roundNumber of [1, 2, 3])
      ctx.antiCheatReviews.add({
        roomId: "1234",
        roomCreatedAt: clock,
        roundNumber,
        playerId: "p1",
        playerName: "Alice",
        userId: null,
        clientType: "web",
        recordedAt: clock,
        score: 5,
        reasons: [],
        features: {
          intervals: [],
          cv: null,
          noSearchGuesses: 0,
          unmatchedSearches: 0,
          guesses: 1,
          firstGuessCorrect: false,
        },
      });
    await ctx.antiCheatReviews.setStatus(ctx.antiCheatReviews.reviews[0]!.id, "cleared");

    const overview = await ctx.admin.overview(1);
    expect(overview.users).toEqual({ total: 4, admins: 2, banned: 2, newToday: 2 });
    expect(overview.antiCheatOpen).toBe(2);
  });
});

describe("Sentry 概览", () => {
  test("从 DSN 推出组织与区域，自建 DSN 报配置错误", () => {
    expect(
      deriveSentryApiConfig("https://key@o123.ingest.us.sentry.io/456", ["456", "789"], "tok")
    ).toEqual({
      baseUrl: "https://us.sentry.io",
      organizationId: "123",
      projectIds: ["456", "789"],
      token: "tok",
    });
    expect(
      deriveSentryApiConfig("https://key@o123.ingest.sentry.io/456", ["456"], "tok").baseUrl
    ).toBe("https://sentry.io");
    expect(() => deriveSentryApiConfig("https://key@sentry.example.com/1", ["1"], "tok")).toThrow(
      expect.objectContaining({ code: "CONFIG_ERROR" })
    );
  });

  test("三个查询各自容错、带令牌与项目参数，结果缓存 60 秒", async () => {
    let clock = 0;
    const calls: URL[] = [];
    const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(requestUrlText(input));
      calls.push(url);
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer tok");
      if (url.pathname.endsWith("/issues/")) {
        return Response.json(
          [
            {
              id: "1",
              shortId: "WEB-1",
              title: "TypeError",
              culprit: "app.js",
              level: "error",
              count: "12",
              userCount: 3,
              lastSeen: "2026-10-20T00:00:00Z",
              permalink: "https://sentry.io/i/1",
              project: { slug: "web" },
            },
          ],
          { headers: { "x-hits": "42" } }
        );
      }
      if (url.searchParams.get("dataset") === "errors")
        return Response.json({ data: [{ "count()": 17 }] });
      return new Response("forbidden", { status: 403 });
    }) as typeof fetch;
    const client = new SentryApiClient(
      deriveSentryApiConfig("https://key@o123.ingest.us.sentry.io/456", ["456", "789"], "tok"),
      new EventLogger(() => {}),
      fetcher,
      () => clock
    );

    const overview = await client.overview();
    expect(overview).toMatchObject({
      configured: true,
      errors24h: 17,
      unresolvedIssues: 42,
      transactions: null,
      warnings: ["接口耗时没取到（HTTP 403）"],
      issues: [{ shortId: "WEB-1", count: 12, project: "web" }],
    });
    expect(JSON.stringify(overview)).not.toContain("tok");
    expect(
      calls.every(
        (url) =>
          url.origin === "https://us.sentry.io" &&
          url.pathname.startsWith("/api/0/organizations/123/")
      )
    ).toBe(true);
    expect(calls.every((url) => url.searchParams.getAll("project").join() === "456,789")).toBe(
      true
    );
    expect(
      calls.find((url) => url.searchParams.get("dataset") === "spans")!.searchParams.getAll("field")
    ).toContain("p75(span.duration)");

    await client.overview();
    expect(calls).toHaveLength(3);
    clock += 61_000;
    await client.overview();
    expect(calls).toHaveLength(6);
  });

  test("分页列表保留问题，但缺失、不合法或比列表更小的总数不能当作总量", async () => {
    for (const hits of [null, "", "5.5", "-1", "0", "9007199254740992"]) {
      const issues = [
        {
          id: "1",
          shortId: "WEB-1",
          title: "TypeError",
          level: "error",
          count: "12",
          userCount: 3,
          lastSeen: "2026-10-20T00:00:00Z",
        },
      ];
      const fetcher = (async (input: string | URL | Request) =>
        new URL(requestUrlText(input)).pathname.endsWith("/issues/")
          ? Response.json(issues, { headers: hits === null ? {} : { "x-hits": hits } })
          : Response.json({ data: [{ "count()": 0 }] })) as typeof fetch;
      const client = new SentryApiClient(
        deriveSentryApiConfig("https://key@o123.ingest.us.sentry.io/456", ["456"], "tok"),
        new EventLogger(() => {}),
        fetcher
      );
      const overview = await client.overview();
      expect(overview.issues).toHaveLength(1);
      expect(overview.unresolvedIssues).toBeNull();
      expect(overview.errors24h).toBe(0);
    }
  });

  test("空聚合或非法统计不报零错误，独立取得的零个问题仍然有效", async () => {
    for (const data of [
      [],
      [{}],
      [{ "count()": null }],
      [{ "count()": -1 }],
      [{ "count()": 0.5 }],
    ]) {
      const fetcher = (async (input: string | URL | Request) =>
        new URL(requestUrlText(input)).pathname.endsWith("/issues/")
          ? Response.json([], { headers: { "x-hits": "0" } })
          : Response.json({ data })) as typeof fetch;
      const client = new SentryApiClient(
        deriveSentryApiConfig("https://key@o123.ingest.us.sentry.io/456", ["456"], "tok"),
        new EventLogger(() => {}),
        fetcher
      );
      const overview = await client.overview();
      expect(overview.errors24h).toBeNull();
      expect(overview.unresolvedIssues).toBe(0);
      expect(overview.warnings.join(" ")).toContain("报错次数");
    }
  });

  test("查询出现失败时只短暂缓存：令牌修好后不必等满一分钟才恢复", async () => {
    let clock = Date.parse("2026-10-20T00:00:00Z");
    let healthy = false;
    let calls = 0;
    const fetcher = (async (input: string | URL | Request) => {
      calls += 1;
      if (!healthy) return new Response("unauthorized", { status: 401 });
      const url = new URL(requestUrlText(input));
      if (url.pathname.endsWith("/issues/"))
        return Response.json([], { headers: { "x-hits": "0" } });
      return Response.json({ data: [{ "count()": 5 }] });
    }) as typeof fetch;
    const client = new SentryApiClient(
      deriveSentryApiConfig("https://key@o123.ingest.us.sentry.io/456", ["456"], "tok"),
      new EventLogger(() => {}),
      fetcher,
      () => clock
    );

    const failed = await client.overview();
    expect(failed.warnings).toHaveLength(3);
    // 极短时间内的重复刷新仍吃缓存，不把限额打满。
    await client.overview();
    expect(calls).toBe(3);

    healthy = true;
    clock += 6_000;
    const recovered = await client.overview();
    expect(recovered.warnings).toEqual([]);
    expect(recovered.errors24h).toBe(5);
  });
});
