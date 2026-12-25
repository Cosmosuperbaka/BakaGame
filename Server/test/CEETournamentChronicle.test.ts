import { afterEach, describe, expect, test } from "bun:test";
import { changeCEETournamentInfo } from "../src/domain/tournament/CEETournamentDirectory";
import {
  ceeTournamentPhaseOf,
  isCEETournamentApplying,
} from "../src/domain/tournament/CEETournamentRecord";
import { checkCEETournamentRecord } from "../src/infrastructure/db/CEETournamentCodec";
import type { CEETournamentCommand, CEETournamentPayload } from "../src/shared/CEETournament";
import { CEETournamentArena } from "./support/CEETournamentArena";
import { chronicleRecord, HOUR } from "./support/CEETournamentRecords";

let arena: CEETournamentArena;
afterEach(() => {
  arena?.finish();
});
const ARCHIVE = { official: true, before: null } as const;
const target = { tournamentId: "cup" };

/** 库里放着一份往届记录，创建者的账号是 `owner`。 */
function shelf(record = chronicleRecord()) {
  arena = new CEETournamentArena();
  arena.plant(record);
  return record;
}

describe("往届记录", () => {
  test("抄进来就是打完的，把时间和报名方式改成什么都不会重新开始", () => {
    const record = chronicleRecord();
    const now = record.info.endAt + HOUR;
    const reopened = changeCEETournamentInfo(record, record.revision, {
      ...record.info,
      endAt: now + 100 * HOUR,
      registration: { mode: "open", until: null, approval: false },
    });
    expect(ceeTournamentPhaseOf(reopened, now)).toBe("finished");
    expect(isCEETournamentApplying(reopened, now)).toBe(false);
  });

  test("只知道年份的，改过时间就按日子写；只改标题的照旧", () => {
    const record = chronicleRecord({ precision: "year" });
    const change = (info: Partial<typeof record.info>) =>
      changeCEETournamentInfo(record, record.revision, { ...record.info, ...info }).chronicle!
        .precision;
    expect(change({ title: "换个名字" })).toBe("year");
    expect(change({ startAt: record.info.startAt - HOUR })).toBe("day");
  });

  test("在往届里列出前几名：替补出场的写当时的阵容，另写明怎么打、日期准到哪", async () => {
    shelf();
    const [entry] = (await arena.client().send("cee.tournament.archive", ARCHIVE)).tournaments;
    expect(entry).toMatchObject({
      title: "第一届春季赛",
      phase: "finished",
      outline: [],
      chronicle: { precision: "day", format: "三队同场，打一局定名次" },
      players: 6,
      tracks: [
        {
          title: null,
          finishers: [
            { rank: 1, name: "队伍2", members: ["team2-1", "team1-2"], points: 40 },
            { rank: 2, name: "队伍3", members: ["team3-1", "team3-2"], points: 31 },
            { rank: 3, name: "队伍1", members: ["team1-1", "team1-2"], points: null },
          ],
        },
      ],
    });
  });

  test("名单不全的不报人数；没决出名次的没有前几名", async () => {
    shelf(chronicleRecord({ rosterNote: "只留下了出线的选手", places: [] }));
    const [entry] = (await arena.client().send("cee.tournament.archive", ARCHIVE)).tournaments;
    expect(entry).toMatchObject({ players: null, tracks: [] });
  });

  test("打开后看得到整份记录；不公开的只给名单上的人，大厅里也不漏", async () => {
    const { chronicle } = shelf();
    const guest = arena.client();
    await guest.send("cee.tournament.open", target);
    expect(guest.tournament).toMatchObject({
      phase: "finished",
      stages: [],
      boards: [],
      chronicle,
    });

    shelf(chronicleRecord({}, { visibility: "members" }));
    const [outsider, owner] = [arena.client(), arena.client("owner")];
    expect((await outsider.send("cee.tournament.archive", ARCHIVE)).tournaments).toEqual([]);
    await outsider.send("cee.tournament.open", target);
    expect(outsider.tournament!.chronicle).toBeNull();
    await owner.send("cee.tournament.open", target);
    expect(owner.tournament!.chronicle).toEqual(chronicle);
  });

  test("只有赛事信息能改，报名、名单、赛制与对局一律改不动；创建者也删不掉", async () => {
    const record = shelf();
    const owner = arena.client("owner");
    await owner.send("cee.tournament.open", target);
    const revision = { ...target, revision: record.revision };
    const memberId = record.members.at(-1)!.id;
    const refused: { [C in CEETournamentCommand]?: CEETournamentPayload<C> } = {
      "cee.tournament.rosterAdd": { ...target, entries: [] },
      "cee.tournament.memberRemove": { ...target, memberId },
      "cee.tournament.inviteCreate": {
        ...target,
        count: 1,
        grant: { staff: [], player: true, teamId: null },
      },
      "cee.tournament.rules": { ...revision, rules: record.rules },
      "cee.tournament.teams": { ...revision, teams: [] },
      "cee.tournament.stages": { ...revision, stages: [] },
      "cee.tournament.matchCreate": { ...target, matches: [] },
      "cee.tournament.apply": { ...target, label: "补报", teamWish: null },
      "cee.tournament.join": { ...target, code: "ABCD2345EFGH", label: "补报" },
      "cee.tournament.inviteCheck": { ...target, code: "ABCD2345EFGH" },
      "cee.tournament.withdraw": target,
      "cee.tournament.predictionCreate": { ...target, specs: [] },
    };
    for (const [command, payload] of Object.entries(refused))
      expect([
        command,
        await owner.code(command as CEETournamentCommand, payload as never),
      ]).toEqual([command, "TOURNAMENT_CHRONICLE"]);
    expect(await owner.code("cee.tournament.remove", target)).toBe("TOURNAMENT_STARTED");

    const info = { ...record.info, notice: "补上了赛制说明" };
    await owner.send("cee.tournament.info", { ...revision, info });
    expect(owner.tournament!.info.notice).toBe("补上了赛制说明");
    expect(owner.tournament!.chronicle).toEqual(record.chronicle);
    expect(await arena.client("路人").code("cee.tournament.info", { ...revision, info })).toBe(
      "FORBIDDEN"
    );
  });

  test("存盘前按格式核对：缺字段、日子写错、多出字段、一轮都没有的阶段都拒绝", () => {
    const record = chronicleRecord();
    const heat = {
      name: null,
      record: null,
      day: "2025-03-01",
      bestOf: 1,
      up: 1,
      sides: [
        {
          entrantId: "team2",
          lineup: null,
          score: 40,
          adjust: 0,
          carry: 0,
          bonus: 0,
          status: null,
          note: null,
        },
      ],
      games: [],
      note: null,
      review: null,
    } as const;
    const withHeat = (change: object) =>
      chronicleRecord({
        stages: [
          {
            name: "决赛",
            note: null,
            table: null,
            rounds: [
              {
                lane: null,
                name: "决赛",
                note: null,
                heats: [{ ...heat, ...change } as never],
                exits: [],
              },
            ],
          },
        ],
      });
    expect(checkCEETournamentRecord(withHeat({}))).toBeTruthy();
    expect(() => checkCEETournamentRecord(withHeat({ day: "3 月 1 日" }))).toThrow("格式不正确");
    expect(() => checkCEETournamentRecord(withHeat({ bestOf: 2 }))).toThrow("格式不正确");
    expect(() => checkCEETournamentRecord(withHeat({ winner: "team2" }))).toThrow("格式不正确");
    const empty = { name: "决赛", note: null, table: null, rounds: [] };
    expect(() => checkCEETournamentRecord(chronicleRecord({ stages: [empty] }))).toThrow(
      "格式不正确"
    );
    expect(() => checkCEETournamentRecord({ ...record, chronicle: undefined } as never)).toThrow(
      "格式不正确"
    );
  });
});
