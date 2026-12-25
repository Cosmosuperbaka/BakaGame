import { describe, expect, it } from "vitest";
import type {
  CEETournamentMemberView,
  CEETournamentSelfView,
  CEETournamentStaffRole,
} from "@bakagame/shared";
import {
  inviteBatches,
  isOwnAdminRow,
  isWrongQqNumber,
  lockedAdminText,
  memberChange,
  missingTeams,
  parseRoster,
  personProblem,
  rosterEntries,
  rosterRows,
  teamDrafts,
  teamProblems,
  wishedTeam,
} from "./Roster";

const TEAMS = [
  { id: "t1", name: "青空文库" },
  { id: "t2", name: "Blue Sky" },
];
const parse = (text: string) => parseRoster(text, TEAMS);

describe("读粘贴进来的名单", () => {
  it("空格、逗号、制表符隔开的都认得，队伍可以不写", () => {
    expect(parse("10001 雾切 青空文库\n10002，小满，青空文库\n10003\t阿绫\n")).toMatchObject([
      { line: 1, qqNumber: "10001", label: "雾切", teamId: "t1", problem: null },
      { line: 2, qqNumber: "10002", label: "小满", teamId: "t1", problem: null },
      { line: 3, qqNumber: "10003", label: "阿绫", teamName: null, teamId: null, problem: null },
    ]);
  });

  it("队伍名不分大小写，名字里有空格时靠现有的队伍分清", () => {
    expect(parse("10001 Baka Cirno blue sky")).toMatchObject([
      { label: "Baka Cirno", teamName: "Blue Sky", teamId: "t2", problem: null },
    ]);
    expect(parse("10001\tBaka Cirno\tBlue Sky")).toMatchObject([
      { label: "Baka Cirno", teamId: "t2" },
    ]);
  });

  it("只用空格隔开、末尾不是现有队伍的，整个算名字", () => {
    expect(parse("10001 Ave Mujica 的 Oblivionis\n10002 雾切 响子 青空文库")).toMatchObject([
      { label: "Ave Mujica 的 Oblivionis", teamName: null, problem: null },
      { label: "雾切 响子", teamId: "t1", problem: null },
    ]);
  });

  it("空格与逗号混着用也分得清；名字里的顿号不当分隔", () => {
    expect(
      parse("10001 雾切, 青空文库\n10002 A、B\n10003，阿、绫，青空文库\n10004,,青空文库")
    ).toMatchObject([
      { qqNumber: "10001", label: "雾切", teamId: "t1", problem: null },
      { qqNumber: "10002", label: "A、B", teamName: null, problem: null },
      { qqNumber: "10003", label: "阿、绫", teamId: "t1", problem: null },
      { qqNumber: "10004", label: "", problem: "QQ 号后面要写参赛名" },
    ]);
  });

  it("表头与空行跳过，行号仍按原文", () => {
    expect(parse("QQ号\t参赛名\t队伍\n\n10001\t雾切\t")).toMatchObject([
      { line: 3, qqNumber: "10001", label: "雾切", teamName: null },
    ]);
  });

  it("有错的行各写各的原因", () => {
    const problems = parse(
      [
        "雾切 10001",
        "10001",
        "10002 小满",
        "10002 阿绫",
        "10003 小满",
        "10004，豆沙包，新队伍",
      ].join("\n")
    ).map(({ problem }) => problem);
    expect(problems).toEqual([
      expect.stringContaining("QQ 号"),
      expect.stringContaining("参赛名"),
      null,
      expect.stringContaining("第 3 行"),
      expect.stringContaining("第 3 行"),
      expect.stringContaining("新队伍"),
    ]);
  });

  it("还没有的队伍各列一次；建好之后同一份名单就对得上了", () => {
    const text = "10001、雾切、星屑航线\n10002、小满、星屑航线";
    expect(missingTeams(parse(text))).toEqual(["星屑航线"]);
    const created = parseRoster(text, [...TEAMS, { id: "t3", name: "星屑航线" }]);
    expect(created.every(({ teamId, problem }) => teamId === "t3" && !problem)).toBe(true);
  });

  it("没写队伍的归到整批设定的那一支；只当工作人员的不分队", () => {
    const lines = parse("10001 雾切 青空文库\n10002 小满");
    const teams = (player: boolean) =>
      rosterEntries(lines, { staff: ["referee"], player, teamId: "t2" }).map(
        ({ grant }) => grant.teamId
      );
    expect(teams(true)).toEqual(["t1", "t2"]);
    expect(teams(false)).toEqual([null, null]);
  });
});

describe("一个一个填", () => {
  it("号码、名字填齐了才能加，名字里可以有空格", () => {
    const problems = [
      { qqNumber: "", label: "" },
      { qqNumber: "1000", label: "雾切" },
      { qqNumber: " 10001 ", label: "  " },
      { qqNumber: " 10001 ", label: "Baka Cirno" },
    ].map(personProblem);
    expect(problems).toEqual(["先填他的 QQ 号", "先填他的 QQ 号", "再填参赛名", null]);
  });

  it.each([
    ["1000", "", false],
    ["1000", "雾切", true],
    ["雾切", "", true],
    ["123456789012", "", true],
    ["10001", "雾切", false],
  ])("号码填成「%s」、名字填成「%s」", (qqNumber, label, wrong) => {
    expect(isWrongQqNumber({ qqNumber, label })).toBe(wrong);
  });
});

const member = (
  id: string,
  patch: Partial<CEETournamentMemberView> = {}
): CEETournamentMemberView => ({
  id,
  label: id,
  creator: false,
  staff: [],
  player: "approved",
  teamId: null,
  teamWish: null,
  awaiting: null,
  seated: false,
  ...patch,
});

describe("改名单", () => {
  it("只改写明的几项；待审核的一经改动就算通过", () => {
    const applicant = member("甲", { player: "pending", staff: ["referee"] });
    expect(memberChange(applicant, { teamId: "t1" })).toEqual({
      memberId: "甲",
      qqNumber: null,
      label: "甲",
      staff: ["referee"],
      player: "approved",
      teamId: "t1",
    });
  });

  it("不再是选手的不留在队里；没提队伍的不动", () => {
    const player = member("甲", { teamId: "t1" });
    expect(memberChange(player, { player: "none" }).teamId).toBeNull();
    expect(memberChange(player, { label: "乙" }).teamId).toBe("t1");
    expect(memberChange(player, { teamId: null }).teamId).toBeNull();
  });

  it("只有自己当管理员的那一行撤不掉；创建者、别人和不是管理员的自己都不受限", () => {
    const admin = { id: "me", staff: ["admin", "referee"] as CEETournamentStaffRole[] };
    const self = (changes: object) =>
      ({ own: false, member: { id: "me" }, ...changes }) as CEETournamentSelfView;
    expect(isOwnAdminRow(self({}), admin)).toBe(true);
    expect(isOwnAdminRow(self({ own: true }), admin)).toBe(false);
    expect(isOwnAdminRow(self({}), { ...admin, id: "other" })).toBe(false);
    // 站点管理员也可能在名单上，但不靠名单上的身份管赛事。
    expect(isOwnAdminRow(self({}), { ...admin, staff: ["referee"] })).toBe(false);
    expect(isOwnAdminRow(self({ member: null }), admin)).toBe(false);
  });

  it("创建者的那一格写创建者，自己的写管理员，都点不动；别人的照常能点", () => {
    const self = { own: false, member: { id: "me" } } as CEETournamentSelfView;
    const row = (id: string, creator: boolean) =>
      lockedAdminText(self, { id, creator, staff: ["admin"] });
    expect(row("me", false)).toBe("管理员");
    expect(row("other", true)).toBe("创建者");
    expect(row("other", false)).toBeNull();
  });

  it("队伍要有名字、不能重名", () => {
    const drafts = [
      ...teamDrafts(TEAMS),
      { key: "n1", id: null, name: " blue sky " },
      { key: "n2", id: null, name: " " },
    ];
    expect([...teamProblems(drafts).keys()]).toEqual(["n1", "n2"]);
  });

  it("没用掉的邀请码按给的身份归在一起", () => {
    const player = { staff: [], player: true, teamId: null };
    const invite = (code: string, memberId: string | null = null) => ({
      code,
      grant: player,
      memberId,
    });
    const batches = inviteBatches([
      invite("A"),
      { code: "B", grant: { ...player, player: false, staff: ["referee"] }, memberId: null },
      invite("C"),
      invite("D", "m1"),
    ]);
    expect(batches.map(({ codes }) => codes)).toEqual([["A", "C"], ["B"]]);
  });
});

describe("名单上找人", () => {
  const members = [
    member("落选", { player: "rejected" }),
    member("散人"),
    member("乙", { teamId: "t2" }),
    member("甲", { teamId: "t1", staff: ["referee"] }),
    member("主办方", { player: "none", staff: ["admin"] }),
    member("新报名", { player: "pending" }),
  ];
  const ids = (filter: Parameters<typeof rosterRows>[2]["filter"], query = "") =>
    rosterRows(members, TEAMS, { filter, query }).map(({ id }) => id);

  it("工作人员在前，选手按队伍次序，没通过的垫底；待审核的不在内", () => {
    expect(ids("all")).toEqual(["主办方", "甲", "乙", "散人", "落选"]);
  });

  it("创建者打头，自己下场当选手也一样；找管理员时算他一个", () => {
    const owner = member("创建者", { creator: true, teamId: "t2" });
    const found = (filter: "all" | "admin") =>
      rosterRows([...members, owner], TEAMS, { filter, query: "" }).map(({ id }) => id);
    expect(found("all").slice(0, 2)).toEqual(["创建者", "主办方"]);
    expect(found("admin")).toEqual(["创建者", "主办方"]);
  });

  it("按身份、队伍与名字筛", () => {
    expect(ids("referee")).toEqual(["甲"]);
    expect(ids("teamless")).toEqual(["散人"]);
    expect(ids("team:t2")).toEqual(["乙"]);
    expect(ids("all", " 主办")).toEqual(["主办方"]);
  });

  it("想去的队伍已经有了才认", () => {
    expect(wishedTeam({ teamWish: "BLUE SKY" }, TEAMS)?.id).toBe("t2");
    expect(wishedTeam({ teamWish: "没有这支" }, TEAMS)).toBeNull();
  });
});
