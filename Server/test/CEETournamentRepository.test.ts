import { describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import {
  ceeTournamentRowOf,
  type CEETournamentRow,
} from "../src/application/tournament/CEETournamentListing";
import {
  CEETournamentUnreadable,
  type CEETournamentBatch,
} from "../src/application/tournament/CEETournamentStore";
import type { CEETournamentEvent } from "../src/domain/tournament/CEETournamentEvents";
import type { CEETournamentTalliedStats } from "../src/domain/tournament/CEETournamentTally";
import { blankCEETournamentWallet } from "../src/domain/tournament/CEETournamentWallets";
import { CEETournamentRepository } from "../src/infrastructure/db/CEETournamentRepository";
import { createDrizzleStub, stamp, tupleOf } from "./DrizzleStub";
import { blankCEETournamentStats } from "../src/shared/CEETournamentStats";
import {
  TOURNAMENT_NOW,
  tournamentCharacter,
  tournamentRecord,
  withPlayers,
} from "./support/CEETournamentRecords";

const setup = () => {
  const stub = createDrizzleStub();
  return { stub, repository: new CEETournamentRepository(stub.database, "staging") };
};
const RECORD = withPlayers(tournamentRecord(), ["a"]);
const rowOf = (): CEETournamentRow => ceeTournamentRowOf(RECORD, TOURNAMENT_NOW);
const paused = (at: number): CEETournamentEvent => ({ type: "paused", at });
const packedBlock = (rows: unknown[], count = rows.length) => {
  const bytes = Buffer.from(JSON.stringify(rows));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(bytes.length);
  return tupleOf(count, Buffer.concat([header, deflateSync(bytes)]));
};
const eventsOf = (count: number) =>
  Array.from({ length: count }, (_, seq) => ({ matchId: "m1", seq, event: paused(seq) }));
/** 一道题的开始；角色带着图片地址，进出数据库都该被去掉。 */
const startedWith = (imageUrl?: string): CEETournamentEvent => ({
  type: "started",
  at: 3,
  answer: tournamentCharacter(100, imageUrl ? { imageUrl } : {}),
  franchise: null,
  by: [],
  waived: null,
});
const LINES = [{ ...blankCEETournamentStats(), memberId: "a", entrantId: "a", rating: 1.2 }];
const STATS: CEETournamentTalliedStats = {
  matchId: "m1",
  questions: 3,
  lines: LINES,
  games: [
    { game: 1, questions: 2, lines: LINES },
    { game: 2, questions: 1, lines: [] },
  ],
  yardstick: { questions: 3, parts: blankCEETournamentStats().parts },
};
const WALLET = blankCEETournamentWallet("老玩家");
const batchOf = (changes: Partial<CEETournamentBatch>): CEETournamentBatch => ({
  row: null,
  events: [],
  stats: [],
  wallets: new Map(),
  ...changes,
});

describe("赛事仓储：读", () => {
  test("只读自己部署环境里没结束的；读不出来的单独列出，不影响别的", async () => {
    const { stub, repository } = setup();
    stub.reply(
      [
        tupleOf("cup", structuredClone(RECORD)),
        tupleOf("other", structuredClone(RECORD)),
        tupleOf("bad", { ...structuredClone(RECORD), id: "bad", revision: "x" }),
        tupleOf("poor", { ...structuredClone(RECORD), id: "poor" }),
      ],
      [tupleOf("cup", STATS)],
      [tupleOf("cup", "user-1", WALLET), tupleOf("poor", "user-1", { ...WALLET, claims: -1 })]
    );
    expect(await repository.loadActive()).toEqual({
      saved: [{ record: RECORD, stats: [STATS], wallets: new Map([["user-1", WALLET]]) }],
      broken: [
        { id: "other", reason: "赛事记录与编号不符" },
        { id: "bad", reason: "赛事记录格式不正确：/revision" },
        { id: "poor", reason: "钱包格式不正确：/claims" },
      ],
    });
    // 数据与钱包跟着赛事一起选，用同一个条件。
    expect(stub.queries).toHaveLength(3);
    for (const { statement, params } of stub.queries) {
      expect(statement).toEndWith(
        "where (`cee_tournament`.`environment` = ? and `cee_tournament`.`finished` = ?)"
      );
      expect(params).toEqual(["staging", false]);
    }
  });

  test("按编号读一个：别的环境的不算；没有返回空；内容坏了报错但不带内容", async () => {
    const { stub, repository } = setup();
    stub.reply([tupleOf("cup", RECORD)], [tupleOf("cup", STATS)], []);
    expect(await repository.load("cup")).toEqual({
      record: RECORD,
      stats: [STATS],
      wallets: new Map(),
    });
    expect(stub.queryAt(0).params).toEqual(["cup", "staging"]);
    expect(await repository.load("cup")).toBeNull();
    stub.reply([tupleOf("cup", { ...RECORD, members: "账号" })]);
    const broken = repository.load("cup");
    await expect(broken).rejects.toBeInstanceOf(CEETournamentUnreadable);
    await expect(broken).rejects.toThrow("赛事记录格式不正确：/members");
  });

  test("同一条语句按块取整场，块与块内事件都可乱序，空场不再查库", async () => {
    const { stub, repository } = setup();
    const rows = eventsOf(66).map(({ seq, event }) => [seq, event]);
    stub.reply(
      [packedBlock(rows.slice(64).reverse()), packedBlock(rows.slice(0, 64).reverse())],
      []
    );
    expect(await repository.events("m1")).toEqual(eventsOf(66).map(({ event }) => event));
    const { statement, params } = stub.queryAt(0);
    expect(statement).toContain("compress(cast(json_arrayagg(json_array(");
    expect(statement).toEndWith("group by `cee_tournament_event`.`seq` div ?");
    expect(params).toEqual(["m1", 64]);
    expect(await repository.events("empty")).toEqual([]);
    expect(stub.queries).toHaveLength(2);
  });

  test("序号缺失、重复或事件内容损坏仍判坏档，不拿另一次快照补洞", async () => {
    const { stub, repository } = setup();
    stub.reply(
      [
        packedBlock([
          [0, paused(1)],
          [2, paused(3)],
        ]),
      ],
      [
        packedBlock([
          [0, paused(1)],
          [0, paused(2)],
        ]),
      ],
      [packedBlock([[0, { type: "秘密内容" }]])]
    );
    await expect(repository.events("m1")).rejects.toThrow("对局日志缺少第 1 条");
    await expect(repository.events("m1")).rejects.toThrow("对局日志缺少第 1 条");
    await expect(repository.events("m1")).rejects.toBeInstanceOf(CEETournamentUnreadable);
    expect(stub.queries).toHaveLength(3);
  });

  test("压缩不可用、块损坏、长度异常或聚合缺行都整场改读原行", async () => {
    const { stub, repository } = setup();
    for (const block of [
      tupleOf(1, null),
      tupleOf(1, Buffer.alloc(2)),
      tupleOf(1, Buffer.from([255, 255, 255, 255, 0])),
      tupleOf(1, Buffer.from([20, 0, 0, 0, 0])),
      packedBlock([[1, paused(2)]], 2),
      packedBlock([["1", paused(2)]]),
    ]) {
      stub.reset().reply([packedBlock([[0, paused(1)]]), block], [tupleOf(0, paused(42))]);
      expect(await repository.events("m1")).toEqual([paused(42)]);
      expect(stub.queryAt(1).statement).toEndWith("order by `cee_tournament_event`.`seq` asc");
      expect(stub.queryAt(1).params).toEqual(["m1"]);
      expect(stub.queries).toHaveLength(2);
    }
  });

  test("查询报错不额外发起第二次全量读取", async () => {
    const { stub, repository } = setup();
    stub.reject(0, new Error("connection lost"));
    await expect(repository.events("m1")).rejects.toThrow();
    expect(stub.queries).toHaveLength(1);
  });

  test("日志里不留角色图地址：写进去时去掉，早先存着的读出来也不带", async () => {
    const { stub, repository } = setup();
    const event = startedWith("https://old.example/100.jpg");
    await repository.save("cup", batchOf({ events: [{ matchId: "m1", seq: 0, event }] }));
    expect(stub.queryAt(1).params.at(-1)).toBe(JSON.stringify(startedWith()));
    stub.reply([packedBlock([[0, event]])]);
    const [read] = await repository.events("m1");
    expect(JSON.stringify(read)).toBe(JSON.stringify(startedWith()));
  });

  test("后台查找：名称里的通配符按原字匹配，条件都落在自己的部署环境里", async () => {
    const { stub, repository } = setup();
    const { card } = rowOf();
    stub.reply([tupleOf(card, "owner", stamp(TOURNAMENT_NOW))], [tupleOf(41)]);
    const everything = { query: null, finished: null, official: null, offset: 20, limit: 10 };
    expect(await repository.search(everything)).toEqual({
      items: [{ card, ownerAccountId: "owner", createdAt: TOURNAMENT_NOW }],
      total: 41,
    });
    expect(stub.queryAt(0).statement).toEndWith(
      "where `cee_tournament`.`environment` = ? order by `cee_tournament`.`created_at` desc, `cee_tournament`.`id` desc limit ? offset ?"
    );
    expect(stub.queryAt(0).params).toEqual(["staging", 10, 20]);
    expect(stub.queryAt(1).params).toEqual(["staging"]);

    stub.reply([], [tupleOf(0)]);
    await repository.search({ ...everything, query: "100%", finished: true, official: false });
    expect(stub.queryAt(2).params.slice(0, 5)).toEqual([
      "staging",
      "100%",
      "%100\\%%",
      true,
      false,
    ]);
    expect(await repository.find("cup")).toBeNull();
    expect(stub.queryAt(4).params.slice(0, 2)).toEqual(["cup", "staging"]);
  });

  test("翻看已完成的：没登录只看公开的；登录了再加上自己在名单上的，并带回身份", async () => {
    const { stub, repository } = setup();
    const { card } = rowOf();
    stub.reply([tupleOf(card, null)], [tupleOf(card, ["owner", "referee"])]);
    const query = { official: false, accountId: null, before: null, limit: 20 };
    expect(await repository.archive(query)).toEqual([{ card, duties: [] }]);
    const guest = stub.queryAt(0);
    expect(guest.statement).not.toContain("json_");
    expect(guest.statement).toEndWith(
      "order by `cee_tournament`.`end_at` desc, `cee_tournament`.`id` desc limit ?"
    );
    expect(guest.params).toEqual(["staging", true, true, 20]);

    expect(
      await repository.archive({
        official: true,
        accountId: 'a-1"b',
        before: { endAt: TOURNAMENT_NOW, id: "CUP1" },
        limit: 20,
      })
    ).toEqual([{ card, duties: ["owner", "referee"] }]);
    const mine = stub.queryAt(1);
    expect(mine.statement).toContain("json_extract(`people`, ?)");
    expect(mine.statement).toContain(
      "(`cee_tournament`.`listed` = ? or json_contains_path(`cee_tournament`.`people`, 'one', ?))"
    );
    const path = String.raw`$."a-1\"b"`;
    const before = stamp(TOURNAMENT_NOW);
    expect(mine.params).toEqual([
      path,
      "staging",
      true,
      true,
      true,
      path,
      before,
      before,
      "CUP1",
      20,
    ]);
  });

  test("数据库没就绪时整体失败，不发半截语句", async () => {
    const stub = createDrizzleStub({ ready: Promise.reject(new Error("db down")) });
    const repository = new CEETournamentRepository(stub.database, "staging");
    await expect(repository.loadActive()).rejects.toThrow("db down");
    await expect(repository.save("cup", batchOf({ row: rowOf() }))).rejects.toThrow("db down");
    expect(stub.queries).toHaveLength(0);
  });
});

describe("赛事仓储：写", () => {
  test("新建写下整份记录与供筛选的各列", async () => {
    const { stub, repository } = setup();
    const row = rowOf();
    await repository.insert(row);
    const { statement, params } = stub.queryAt(0);
    const columns = /\(([^)]*)\) values/.exec(statement)![1]!.split(", ");
    const values = Object.fromEntries(columns.map((name, index) => [name, params[index]]));
    expect(values).toMatchObject({
      "`id`": "cup",
      "`environment`": "staging",
      "`title`": RECORD.info.title,
      "`owner_user_id`": "owner",
      "`finished`": false,
      "`official`": false,
      "`listed`": true,
      "`end_at`": stamp(RECORD.info.endAt),
      "`created_at`": stamp(RECORD.createdAt),
    });
    expect(JSON.parse(values["`record`"] as string)).toEqual(RECORD);
    expect(JSON.parse(values["`people`"] as string)).toEqual(row.people);
  });

  test("记录与事件在同一个事务里；重发同一条事件只是覆盖，攒多了分批发", async () => {
    const { stub, repository } = setup();
    await repository.save("cup", batchOf({ row: rowOf(), events: eventsOf(201) }));
    const statements = stub.queries.map(({ statement }) => statement);
    expect(statements.map((text) => text.split(" ")[0])).toEqual([
      "begin",
      "update",
      "insert",
      "insert",
      "commit",
    ]);
    expect(statements[1]).toEndWith(
      "where (`cee_tournament`.`id` = ? and `cee_tournament`.`environment` = ?)"
    );
    expect(stub.queryAt(1).params.slice(-2)).toEqual(["cup", "staging"]);
    expect(statements[2]).toEndWith("on duplicate key update `event` = values(`event`)");
    expect(stub.queryAt(3).params).toEqual(["m1", 200, "cup", JSON.stringify(paused(200))]);

    stub.reset();
    await repository.save("cup", batchOf({ events: eventsOf(1) }));
    expect(stub.queries.map(({ statement }) => statement.split(" ")[0])).toEqual([
      "begin",
      "insert",
      "commit",
    ]);
  });

  test("选手数据与钱包也在这个事务里，重写一遍结果不变", async () => {
    const { stub, repository } = setup();
    await repository.save(
      "cup",
      batchOf({ stats: [STATS], wallets: new Map([["user-1", WALLET]]) })
    );
    const [begin, stats, wallets, commit] = stub.queries;
    expect([begin!.statement, commit!.statement]).toEqual(["begin", "commit"]);
    expect(stats!.statement).toEndWith("on duplicate key update `stats` = values(`stats`)");
    expect(stats!.params).toEqual(["m1", "cup", JSON.stringify(STATS)]);
    expect(wallets!.statement).toEndWith("on duplicate key update `wallet` = values(`wallet`)");
    expect(wallets!.params).toEqual(["cup", "user-1", JSON.stringify(WALLET)]);
  });

  test("库里已经没有这个赛事、或格式不对时整批不写", async () => {
    const { stub, repository } = setup();
    stub.reply({}, { affectedRows: 0 });
    const batch = batchOf({ row: rowOf(), events: eventsOf(1) });
    await expect(repository.save("cup", batch)).rejects.toThrow("赛事已经不在库里");
    expect(stub.queries.map(({ statement }) => statement.split(" ")[0])).toEqual([
      "begin",
      "update",
      "rollback",
    ]);
    stub.reset();
    const broken = { ...eventsOf(1)[0]!, event: { type: "paused" } as CEETournamentEvent };
    await expect(repository.save("cup", batchOf({ events: [broken] }))).rejects.toThrow(
      "对局事件格式不正确"
    );
    const poor = batchOf({ wallets: new Map([["user-1", { ...WALLET, claims: -1 }]]) });
    await expect(repository.save("cup", poor)).rejects.toThrow("钱包格式不正确");
    expect(stub.queries).toHaveLength(0);
  });

  test("别的环境的赛事不能删，也不能凭同一个编号清它的日志和钱包", async () => {
    const { stub, repository } = setup();
    stub.reply({ affectedRows: 0 });
    await repository.remove("cup");
    expect(stub.queries).toHaveLength(1);
    expect(stub.queryAt(0).params.slice(-2)).toEqual(["cup", "staging"]);
    expect(() => new CEETournamentRepository(stub.database, "")).toThrow();
  });

  test("删除只留下带来源的清理标记，之后各批都要核对标记，最后才释放编号", async () => {
    const { stub, repository } = setup();
    await repository.remove("cup");
    expect(stub.queryAt(0).statement).toStartWith("update `cee_tournament` set");
    expect(stub.queryAt(0).params.slice(-2)).toEqual(["cup", "staging"]);
    expect(stub.queryAt(0).params).toContain(JSON.stringify({ removedFrom: "staging" }));
    stub.reset();
    stub.reply([tupleOf("cup")], { affectedRows: 1_000 }, { affectedRows: 12 });
    await repository.purgeRemoved(() => false);
    expect(stub.queries.map(({ statement }) => statement.split(" where")[0])).toEqual([
      "select `id` from `cee_tournament`",
      "delete from `cee_tournament_event`",
      "delete from `cee_tournament_event`",
      "delete from `cee_tournament_stat`",
      "delete from `cee_tournament_wallet`",
      "delete from `cee_tournament`",
    ]);
    for (const { statement, params } of stub.queries) {
      expect(statement).toContain("removedFrom");
      expect(params).toContain("staging");
    }
    expect(stub.queryAt(1).statement).toContain("exists (select");
    expect(stub.queryAt(1).params.at(-1)).toBe(1_000);
    expect(stub.queryAt(5).params).toContain("cup");
  });

  test("分批清理中途开始停机，保留标记且不再开下一批", async () => {
    const { stub, repository } = setup();
    stub.reply([tupleOf("cup")], { affectedRows: 1_000 });
    await repository.purgeRemoved(() => stub.queries.length >= 2);
    expect(stub.queries).toHaveLength(2);
    expect(stub.queryAt(1).statement).toStartWith("delete from `cee_tournament_event`");
  });
});
