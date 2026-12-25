import { Database as SqliteDatabase } from "bun:sqlite";
import { describe, expect, test } from "bun:test";

import {
  DatabaseSiteStatsRepository,
  type PageDelta,
  type VisitorDelta,
} from "../src/infrastructure/db/SiteStatsRepository";
import { createDrizzleStub, stamp, tupleOf } from "./DrizzleStub";

const T0 = Date.parse("2026-01-02T03:04:05.678Z");

const visitors = (count: number): VisitorDelta[] =>
  Array.from({ length: count }, (_, index) => ({
    day: "2026-01-02",
    visitorHash: `h${index}`,
    userId: index % 2 === 0 ? `u${index}` : null,
    views: index + 1,
  }));

const pages = (count: number): PageDelta[] =>
  Array.from({ length: count }, (_, index) => ({
    day: "2026-01-02",
    path: `/page-${index}`,
    views: index + 1,
  }));

describe("站点访问统计仓储（连接桩）", () => {
  test("访客与页面在同一事务里累加，浏览数按主键相加而不是覆盖", async () => {
    const stub = createDrizzleStub();
    const repository = new DatabaseSiteStatsRepository(stub.database);

    await repository.addVisits(visitors(2), pages(1));

    const statements = stub.queries.map((query) => query.statement);
    expect(statements[0]).toBe("begin");
    expect(statements.at(-1)).toBe("commit");
    const visit = stub.queryAt(1);
    expect(visit.statement).toContain("insert into `site_visit_daily`");
    // 同一访客同一天多次刷写只加浏览数；账号以最近一次非空为准。
    expect(visit.statement).toContain(
      "on duplicate key update `user_id` = coalesce(values(`user_id`), `site_visit_daily`.`user_id`), `views` = `site_visit_daily`.`views` + values(`views`)"
    );
    expect(visit.params).toEqual(["2026-01-02", "h0", "u0", 1, "2026-01-02", "h1", null, 2]);

    const page = stub.queryAt(2);
    expect(page.statement).toContain("insert into `site_page_daily`");
    expect(page.statement).toContain(
      "on duplicate key update `views` = `site_page_daily`.`views` + values(`views`)"
    );
    expect(page.params).toEqual(["2026-01-02", "/page-0", 1]);
  });

  test("空批次不开事务写空语句，超大批次按 500 行分片", async () => {
    const stub = createDrizzleStub();
    const repository = new DatabaseSiteStatsRepository(stub.database);

    await repository.addVisits([], []);
    expect(stub.queries).toHaveLength(2);
    expect(stub.queryAt(0).statement).toBe("begin");
    expect(stub.queryAt(1).statement).toBe("commit");

    stub.reset();
    await repository.addVisits(visitors(501), pages(500));
    // 两条访客插入 + 一条页面插入，夹在 begin / commit 之间。
    expect(stub.queries).toHaveLength(5);
    expect(stub.queryAt(1).params).toHaveLength(500 * 4);
    expect(stub.queryAt(2).params).toHaveLength(1 * 4);
  });

  test("清理一条限量删除语句，只动早于阈值的访客行并返回条数", async () => {
    const stub = createDrizzleStub();
    const repository = new DatabaseSiteStatsRepository(stub.database);
    stub.reply({ affectedRows: 3 });

    expect(await repository.purgeVisitors("2026-01-01", 100)).toBe(3);
    expect(stub.queries).toHaveLength(1);
    const query = stub.queryAt(0);
    expect(query.statement).toBe(
      "delete from `site_visit_daily` where `site_visit_daily`.`day` < ? limit ?"
    );
    expect(query.params).toEqual(["2026-01-01", 100]);
  });

  test("没有到期数据时返回零", async () => {
    const stub = createDrizzleStub();
    const repository = new DatabaseSiteStatsRepository(stub.database);
    stub.reply({ affectedRows: 0 });

    expect(await repository.purgeVisitors("2026-01-01", 100)).toBe(0);
    expect(stub.queries).toHaveLength(1);
  });

  test("日格把驱动的字符串计数转成数字", async () => {
    const stub = createDrizzleStub();
    const repository = new DatabaseSiteStatsRepository(stub.database);
    stub.reply([tupleOf("2026-01-02", "12", "5", "88")]);

    expect(await repository.daily("2026-01-01")).toEqual([
      { day: "2026-01-02", visitors: 12, signedInVisitors: 5, views: 88 },
    ]);
    const query = stub.queryAt(0);
    expect(query.statement).toContain("group by `site_visit_daily`.`day`");
    expect(query.params).toEqual(["2026-01-01"]);
  });

  test("页面排行按浏览量倒序取前 N", async () => {
    const stub = createDrizzleStub();
    const repository = new DatabaseSiteStatsRepository(stub.database);
    stub.reply([tupleOf("/songuessr", "40"), tupleOf("/", "12")]);

    expect(await repository.pages("2026-01-01", 2)).toEqual([
      { path: "/songuessr", views: 40 },
      { path: "/", views: 12 },
    ]);
    const query = stub.queryAt(0);
    expect(query.statement).toContain("group by `site_page_daily`.`path`");
    expect(query.statement).toContain("order by sum(`site_page_daily`.`views`) desc");
    expect(query.params).toEqual(["2026-01-01", 2]);
  });

  test("新注册按北京时间切日并以别名分组，避开严格 only_full_group_by", async () => {
    const stub = createDrizzleStub();
    const repository = new DatabaseSiteStatsRepository(stub.database);
    stub.reply([tupleOf("2026-01-02", "3")]);

    expect(await repository.newUsers(new Date(T0))).toEqual([{ day: "2026-01-02", count: 3 }]);
    const query = stub.queryAt(0);
    // SELECT 里 Drizzle 会省略表名，GROUP BY 必须跟着用别名，否则严格 only_full_group_by 报错。
    expect(query.statement).toContain(
      "select date_format(date_add(`created_at`, interval 8 hour), '%Y-%m-%d') as `day`, count(*) from `user`"
    );
    expect(query.statement).toContain("group by day order by day");
    expect(query.params).toEqual([stamp(T0)]);
  });

  test("四个账号计数合成一条语句", async () => {
    const stub = createDrizzleStub();
    const repository = new DatabaseSiteStatsRepository(stub.database);
    stub.reply([tupleOf("9", "2", "1", "3")]);

    expect(await repository.userTotals(new Date(T0))).toEqual({
      total: 9,
      admins: 2,
      banned: 1,
      newToday: 3,
    });
    expect(stub.queries).toHaveLength(1);
    const query = stub.queryAt(0);
    expect(query.statement).toBe(
      "select count(*), count(case when `user`.`role` = ? then 1 end), count(case when `user`.`banned` = ? then 1 end), count(case when `user`.`created_at` >= ? then 1 end) from `user`"
    );
    expect(query.params).toEqual(["admin", true, stamp(T0)]);
  });

  test("账号计数的语句真跑一遍：空表直接得 0，条件为假或为空的行都不计", async () => {
    // 这条语句只用到 COUNT 与 CASE，SQLite 与 MySQL 语义一致，可以拿内存库执行生成的原文。
    const sqlite = new SqliteDatabase(":memory:");
    try {
      sqlite.run("create table `user` (`role` text, `banned` integer, `created_at` text)");
      const raw: unknown[][] = [];
      const stub = createDrizzleStub().fallback((query) => {
        const rows = sqlite.prepare(query.sql).values(...(query.params as string[]));
        raw.push(...rows);
        return rows;
      });
      const repository = new DatabaseSiteStatsRepository(stub.database);

      expect(await repository.userTotals(new Date(T0))).toEqual({
        total: 0,
        admins: 0,
        banned: 0,
        newToday: 0,
      });
      // 仓储会把 NULL 也转成 0，所以要看库里直接给出的值。
      expect(raw).toEqual([[0, 0, 0, 0]]);

      const insert = sqlite.prepare("insert into `user` values (?, ?, ?)");
      insert.run("admin", 0, stamp(T0 - 1));
      insert.run("admin", 1, stamp(T0));
      insert.run(null, null, stamp(T0 + 1));
      insert.run("user", 1, stamp(T0 - 86_400_000));
      insert.run("user", 1, stamp(T0 - 86_400_000));
      expect(await repository.userTotals(new Date(T0))).toEqual({
        total: 5,
        admins: 2,
        banned: 3,
        newToday: 2,
      });
    } finally {
      sqlite.close();
    }
  });

  test("数据库未就绪时统计写入整体失败", async () => {
    const stub = createDrizzleStub({ ready: Promise.reject(new Error("db down")) });
    const repository = new DatabaseSiteStatsRepository(stub.database);

    await expect(repository.daily("2026-01-01")).rejects.toThrow("db down");
    expect(stub.queries).toHaveLength(0);
  });
});
