import { afterEach, describe, expect, test } from "bun:test";
import type { CEETournamentRecord } from "../src/domain/tournament/CEETournamentRecord";
import {
  CEE_TOURNAMENT_LIMITS as LIMITS,
  type CEETournamentArchivePage,
  type CEETournamentGrant,
  type CEETournamentInfo,
  type CEETournamentMatchDraft,
  type CEETournamentStaffRole,
} from "../src/shared/CEETournament";
import {
  CEETournamentArena,
  MISS,
  openCup,
  openMatch,
  openPlaying,
  ORGANIZER,
  SITE_ADMIN,
  type ArenaClient,
} from "./support/CEETournamentArena";
import {
  HOUR,
  tournamentInfo,
  tournamentRecord,
  withPlayers,
} from "./support/CEETournamentRecords";
import { seedsOf, stageOf } from "./support/CEETournamentSimulator";

let arena: CEETournamentArena;
afterEach(() => {
  arena.finish();
});
const setup = () => (arena = new CEETournamentArena());

const OPEN = { mode: "open", until: null, approval: false } as const;
const INVITE = { mode: "invite", until: null, approval: false } as const;
const CLOSED = { mode: "closed", until: null, approval: false } as const;
type Contest = CEETournamentMatchDraft["contest"];
const asPlayer: CEETournamentGrant = { staff: [], player: true, teamId: null };
const asStaff = (...staff: CEETournamentStaffRole[]): CEETournamentGrant => ({
  staff,
  player: false,
  teamId: null,
});

const create = async (client: ArenaClient, info: Partial<CEETournamentInfo> = {}) =>
  (await client.send("cee.tournament.create", { info: tournamentInfo(info) })).tournamentId;
/** 主办方建好一个赛事并开着它的页面。 */
async function hosting(info: Partial<CEETournamentInfo> = {}) {
  setup();
  const owner = arena.client(ORGANIZER);
  const tournamentId = await create(owner, info);
  await owner.send("cee.tournament.open", { tournamentId });
  return { owner, target: { tournamentId } };
}
const titlesOf = (client: ArenaClient) => client.lobby!.tournaments.map(({ title }) => title);
const memberOf = (client: ArenaClient, label: string) =>
  client.tournament!.members.find((member) => member.label === label);
const playersOf = (client: ArenaClient) => client.tournament!.players.map(({ label }) => label);

describe("赛事服务：建赛", () => {
  test("停机时挂起的建赛和名单请求不能在排空后落库", async () => {
    const lookup = Promise.withResolvers<ReadonlyMap<string, string>>();
    const identifying = Promise.withResolvers<void>();
    const querying = Promise.withResolvers<void>();
    const allowCreate = Promise.withResolvers<void>();
    arena = new CEETournamentArena({
      accounts: {
        identify: async (name) => {
          if (name === "另一位共建者") {
            identifying.resolve();
            await allowCreate.promise;
          }
          return { name, builder: true, admin: false, qqNumber: null };
        },
        findByQqNumbers: () => {
          querying.resolve();
          return lookup.promise;
        },
      },
    });
    const owner = arena.client(ORGANIZER);
    const tournamentId = await create(owner);
    await owner.send("cee.tournament.open", { tournamentId });
    const adding = owner.code("cee.tournament.rosterAdd", {
      tournamentId,
      entries: [{ qqNumber: "10002", label: "新人", grant: asPlayer }],
    });
    const creating = arena.client("另一位共建者").code("cee.tournament.create", {
      info: tournamentInfo(),
    });
    await Promise.all([identifying.promise, querying.promise]);
    arena.service.notifyShutdown();
    await arena.service.drainPendingWrites();
    const before = structuredClone(arena.disk.rows);
    lookup.resolve(new Map([["10002", "新人"]]));
    allowCreate.resolve();
    expect(await Promise.all([adding, creating])).toEqual([
      "TOURNAMENT_UNAVAILABLE",
      "TOURNAMENT_UNAVAILABLE",
    ]);
    expect(arena.disk.rows).toEqual(before);
    expect(memberOf(owner, "新人")).toBeUndefined();
  });

  test("共建者与 BakaGame 管理员能建赛，管理员建的就是官方赛事；别人不行", async () => {
    setup();
    const info = tournamentInfo();
    const denied = async (client: ArenaClient) => client.code("cee.tournament.create", { info });
    expect(await denied(arena.client())).toBe("LOGIN_REQUIRED");
    expect(await denied(arena.client("路人"))).toBe("FORBIDDEN");
    const flags: boolean[] = [];
    for (const userId of [ORGANIZER, SITE_ADMIN]) {
      const client = arena.client(userId);
      const tournamentId = await create(client);
      await client.send("cee.tournament.open", { tournamentId });
      flags.push(client.tournament!.official);
    }
    expect(flags).toEqual([false, true]);
    for (const [userId, canCreate] of [
      [ORGANIZER, true],
      [SITE_ADMIN, true],
      ["路人", false],
      [undefined, false],
    ] as const) {
      const client = arena.client(userId);
      await client.send("cee.tournament.lobbyOpen", {});
      expect(client.lobby!.canCreate).toBe(canCreate);
    }
  });

  test("徽章被收回后就不能再建；连点两下只建一个", async () => {
    setup();
    const owner = arena.client(ORGANIZER);
    const info = tournamentInfo();
    const both = await Promise.all([
      owner.code("cee.tournament.create", { info }),
      owner.code("cee.tournament.create", { info }),
    ]);
    expect(both).toEqual([null, "ACTION_PENDING"]);
    arena.accounts.delete(ORGANIZER);
    expect(await owner.code("cee.tournament.create", { info })).toBe("FORBIDDEN");
  });

  test("还没开打的赛事有数量上限，删掉就能再建；开打过的不占", async () => {
    setup();
    const { owner } = await openCup(arena);
    const ids = [owner.tournament!.id];
    while (ids.length < LIMITS.owned) ids.push(await create(owner));
    const info = tournamentInfo();
    expect(await owner.code("cee.tournament.create", { info })).toBe("TOURNAMENT_FULL");
    await owner.send("cee.tournament.remove", { tournamentId: ids.at(-1)! });
    await create(owner);
    expect(await owner.code("cee.tournament.create", { info })).toBe("TOURNAMENT_FULL");
    const cup = await openCup(new CEETournamentArena());
    await openMatch(cup);
    await cup.owner.start();
    for (let count = 0; count < LIMITS.owned; count += 1) await create(cup.owner);
    expect(await cup.owner.code("cee.tournament.create", { info })).toBe("TOURNAMENT_FULL");
  });

  test("不接受 Agent 发来的任何赛事命令", async () => {
    const { target } = await hosting();
    for (const agent of [{ isAgent: true }, { agentDriven: () => true }]) {
      const client = arena.client(ORGANIZER, agent);
      expect(await client.code("cee.tournament.lobbyOpen", {})).toBe("AGENTS_NOT_ALLOWED");
      expect(await client.code("cee.tournament.open", target)).toBe("AGENTS_NOT_ALLOWED");
    }
  });
});

describe("赛事服务：大厅", () => {
  test("公开的赛事不管收不收报名都在大厅；不公开的只有名单上的人看得到", async () => {
    setup();
    const owner = arena.client(ORGANIZER);
    await create(owner, { title: "公开报名", registration: OPEN });
    await create(owner, { title: "仅邀请", registration: INVITE });
    await create(owner, { title: "不收报名", registration: CLOSED });
    await create(owner, { title: "凭链接看", visibility: "link" });
    const hidden = await create(owner, { title: "仅成员", visibility: "members" });
    const invited = arena.client("受邀");
    await owner.send("cee.tournament.rosterAdd", {
      tournamentId: hidden,
      entries: [{ qqNumber: arena.qqOf("受邀"), label: "受邀者", grant: asPlayer }],
    });
    const guest = arena.client();
    for (const client of [owner, invited, guest]) await client.send("cee.tournament.lobbyOpen", {});
    expect(titlesOf(guest)).toEqual(["公开报名", "仅邀请", "不收报名"]);
    expect(titlesOf(invited)).toEqual(["公开报名", "仅邀请", "不收报名", "仅成员"]);
    expect(titlesOf(owner)).toHaveLength(5);
    expect(guest.lobby!.tournaments.map((entry) => [entry.registration, entry.applying])).toEqual([
      ["open", true],
      ["invite", true],
      ["closed", false],
    ]);
    expect(invited.lobby!.tournaments.at(-1)!.duties).toEqual(["player"]);
  });

  test("进行中的在前，还没开始的按开始时间接在后面；结束的自动移出", async () => {
    setup();
    const owner = arena.client(ORGANIZER);
    const at = (startIn: number, endIn: number) => ({
      startAt: arena.now + startIn * HOUR,
      endAt: arena.now + endIn * HOUR,
    });
    await create(owner, { title: "后天", ...at(48, 72) });
    await create(owner, { title: "明天", ...at(24, 72) });
    await create(owner, { title: "正在打", ...at(0, 1) });
    const guest = arena.client();
    await guest.send("cee.tournament.lobbyOpen", {});
    expect(titlesOf(guest)).toEqual(["正在打", "明天", "后天"]);
    await arena.advance(HOUR);
    await arena.housekeep();
    expect(titlesOf(guest)).toEqual(["明天", "后天"]);
  });

  test("开着大厅就能实时看到变化，短时间里的几次并成一次推；关掉就不再推", async () => {
    setup();
    const guest = arena.client();
    await guest.send("cee.tournament.lobbyOpen", {});
    expect(titlesOf(guest)).toEqual([]);
    const { owner } = await openCup(arena);
    const frames = guest.frames.length;
    await arena.advance(1_000);
    expect(titlesOf(guest)).toEqual(["夏季赛"]);
    expect(guest.frames).toHaveLength(frames + 1);
    expect(guest.lobby!.tournaments[0]).toMatchObject({
      players: 2,
      live: 0,
      outline: [{ layer: 0, kind: "single", unit: "team", size: 2, entrants: 2 }],
    });
    await guest.send("cee.tournament.lobbyClose", {});
    expect(guest.lobby).toBeNull();
    await create(owner);
    await arena.advance(5_000);
    expect(guest.lobby).toBeNull();
  });

  test("正在打的比分、前几名随比赛更新", async () => {
    setup();
    const { cup, matchId, a, b } = await openPlaying(arena);
    const guest = arena.client();
    await guest.send("cee.tournament.lobbyOpen", {});
    const shown = () => guest.lobby!.tournaments[0]!;
    expect(shown()).toMatchObject({
      live: 1,
      playing: {
        matchId,
        title: cup.owner.tournament!.matches[0]!.title,
        stageName: cup.owner.tournament!.stages[0]!.name,
        bestOf: 1,
        names: ["队伍1", "队伍2"],
        scores: [0, 0],
        question: 1,
      },
    });
    await a.guess(101);
    await b.guess(...MISS);
    await arena.advance(1_000);
    expect(shown().playing).toMatchObject({ scores: [3, 0], ranks: [1, 2], question: 1 });
    await cup.owner.send("cee.tournament.matchAward", {
      tournamentId: cup.id,
      matchId,
      ranking: [[cup.entrantIds[1]!], [cup.entrantIds[0]!]],
      note: "对手弃赛",
    });
    await cup.owner.send("cee.tournament.open", { tournamentId: cup.id });
    expect(cup.owner.tournament).toMatchObject({ phase: "finished" });
    await arena.advance(0);
    expect((await guest.send("cee.tournament.archive", ARCHIVE)).tournaments).toMatchObject([
      {
        title: "夏季赛",
        phase: "finished",
        tracks: [
          {
            title: null,
            finishers: [
              { rank: 1, name: "队伍2", members: ["选手2之1"], points: null },
              { rank: 2, name: "队伍1", members: ["选手1之1"], points: null },
            ],
          },
        ],
        live: 0,
        // 比计划早打完，按打完的时刻列。
        endAt: cup.owner.tournament!.matches[0]!.result!.endedAt,
      },
    ]);
  });

  test("几场同时在打时写最先开打的，表演赛让到最后；看不到赛况的一场都不给", async () => {
    setup();
    const cup = await openCup(arena, {
      teams: 4,
      referees: 2,
      info: { visibility: "members", registration: { ...OPEN, approval: true } },
    });
    const waiting = arena.client("待审核");
    await waiting.send("cee.tournament.apply", {
      tournamentId: cup.id,
      label: "待审核",
      teamWish: null,
    });
    const player = cup.teams[0]![0]!;
    for (const client of [waiting, player]) await client.send("cee.tournament.lobbyOpen", {});
    const start = async (title: string, ago: number, contest?: Contest) => {
      await openMatch(cup, {
        contest,
        draft: { title, startAt: arena.now - ago },
        clients: [cup.owner, ...(contest ? cup.referees : cup.teams.flat())],
      });
      await cup.owner.start();
      await arena.advance(1_000);
      return player.lobby!.tournaments[0]!;
    };
    const sides = ["裁判1", "裁判2"].map((name) => ({ name, memberIds: [cup.memberId(name)] }));
    expect(
      await start("开幕表演赛", HOUR, { mode: "exhibition", stageId: null, sides })
    ).toMatchObject({
      live: 1,
      playing: { title: "开幕表演赛", stageName: null, names: ["裁判1", "裁判2"] },
    });
    expect(await start("第二场", 0)).toMatchObject({ live: 2, playing: { title: "第二场" } });
    expect(await start("第一场", 60_000)).toMatchObject({ live: 3, playing: { title: "第一场" } });
    expect(waiting.lobby!.tournaments[0]).toMatchObject({
      duties: ["applicant"],
      live: 0,
      playing: null,
    });
  });

  const ARCHIVE = { official: false, before: null } as const;
  test("已完成的按结束时间从近到远翻页，官方的可以单独看；不公开的只给名单上的人", async () => {
    setup();
    const ended = (index: number, changes: Partial<CEETournamentRecord> = {}) => ({
      ...tournamentRecord({
        title: `第 ${index} 届`,
        startAt: arena.now - 100 * HOUR,
        // 每两届同时结束，翻页不能漏也不能重。
        endAt: arena.now - Math.ceil(index / 2) * HOUR,
      }),
      id: `past-${String(index).padStart(2, "0")}`,
      ...changes,
    });
    for (let index = 1; index <= 45; index += 1)
      arena.plant(ended(index, { official: index % 9 === 0 }));
    const secret = ended(46);
    arena.plant({ ...secret, info: { ...secret.info, visibility: "members" } });
    const guest = arena.client();
    const all: string[] = [];
    let before: { endAt: number; id: string } | null = null;
    let pages = 0;
    do {
      const page: CEETournamentArchivePage = await guest.send("cee.tournament.archive", {
        official: false,
        before,
      });
      all.push(...page.tournaments.map(({ id }) => id));
      before = page.next;
      pages += 1;
    } while (before);
    expect(pages).toBe(3);
    expect(new Set(all).size).toBe(45);
    expect(all).toHaveLength(45);
    const official = await guest.send("cee.tournament.archive", { official: true, before: null });
    expect(official.tournaments).toHaveLength(5);
    const owner = arena.client("owner");
    const last = await owner.send("cee.tournament.archive", {
      official: false,
      before: { endAt: arena.now - 22 * HOUR, id: "past-00" },
    });
    expect(last.tournaments).toMatchObject([
      { id: "past-46", duties: ["owner", "referee", "director"] },
      { id: "past-45" },
    ]);
  });

  test("翻看已完成的要读库，同一来源有次数上限；随便编编号也算在内", async () => {
    setup();
    const guest = arena.client(undefined, { clientIp: "203.0.113.7" });
    const guess = (index: number) =>
      guest.code("cee.tournament.open", { tournamentId: `NOPE${index}` });
    let index = 0;
    while ((await guess(index)) === "TOURNAMENT_NOT_FOUND" && index < 200) index += 1;
    expect(await guess(index)).toBe("RATE_LIMITED");
    expect(await guest.code("cee.tournament.archive", ARCHIVE)).toBe("RATE_LIMITED");
    const other = arena.client(undefined, { clientIp: "203.0.113.8" });
    expect(await other.code("cee.tournament.archive", ARCHIVE)).toBeNull();
  });

  test("打开一次就下发一整份，同一来源有次数上限；留得够一屋子人一起看，别处来的不受影响", async () => {
    const { target } = await hosting();
    const guest = arena.client(undefined, { clientIp: "203.0.113.7" });
    let times = 0;
    while ((await guest.code("cee.tournament.open", target)) === null && times < 1_000) times += 1;
    expect(times).toBeGreaterThanOrEqual(200);
    expect(times).toBeLessThan(1_000);
    expect(await guest.code("cee.tournament.lobbyOpen", {})).toBe("RATE_LIMITED");
    expect(await guest.code("cee.tournament.panel", { panel: "stats" })).toBe("RATE_LIMITED");
    const other = arena.client(undefined, { clientIp: "203.0.113.8" });
    expect(await other.code("cee.tournament.open", target)).toBeNull();
    await arena.advance(60_000);
    expect(await guest.code("cee.tournament.open", target)).toBeNull();
  });

  test("账号库连不上时大厅照样能看，只是不能建赛；日志里不带账号编号", async () => {
    setup();
    arena.accountsDown = true;
    const owner = arena.client(ORGANIZER);
    await owner.send("cee.tournament.lobbyOpen", {});
    expect(owner.lobby).toEqual({ canCreate: false, tournaments: [] });
    expect(await owner.code("cee.tournament.create", { info: tournamentInfo() })).toBe(
      "TOURNAMENT_UNAVAILABLE"
    );
    expect(JSON.stringify(arena.contexts)).not.toContain(ORGANIZER);
    expect(new Set(arena.takeErrors())).toEqual(new Set(["账号身份查询失败"]));
  });
});

describe("赛事服务：报名", () => {
  test("公开报名：没开审核的当场进名单，可以撤回重报；开了审核要等通过", async () => {
    const { owner, target } = await hosting();
    const player = arena.client("甲");
    await player.send("cee.tournament.open", target);
    const apply = (label: string) =>
      player.send("cee.tournament.apply", { ...target, label, teamWish: null });
    await apply("小甲");
    expect(playersOf(owner)).toEqual(["小甲"]);
    await player.send("cee.tournament.withdraw", target);
    expect(playersOf(owner)).toEqual([]);
    await apply("大甲");
    expect(playersOf(owner)).toEqual(["大甲"]);
    await player.send("cee.tournament.withdraw", target);

    const { info, revision } = owner.tournament!;
    await owner.send("cee.tournament.info", {
      ...target,
      revision,
      info: { ...info, registration: { ...OPEN, approval: true } },
    });
    await player.send("cee.tournament.apply", { ...target, label: "甲", teamWish: "红队" });
    expect(playersOf(owner)).toEqual([]);
    expect(player.self).toMatchObject({ duties: ["applicant"], member: { player: "pending" } });
    const pending = memberOf(owner, "甲")!;
    expect(pending.teamWish).toBe("红队");
    await owner.send("cee.tournament.member", {
      ...target,
      memberId: pending.id,
      qqNumber: null,
      label: "甲",
      staff: [],
      player: "approved",
      teamId: null,
    });
    expect(player.self!.duties).toEqual(["player"]);
    expect(player.tournament!.players).toMatchObject([{ label: "甲" }]);
  });

  test("仅邀请：没有码报不了名；一个码只能用一次，作废的不能再用", async () => {
    const { owner, target } = await hosting({ registration: INVITE });
    const [first, second, stranger] = ["甲", "乙", "丙"].map((name) => arena.client(name)) as [
      ArenaClient,
      ArenaClient,
      ArenaClient,
    ];
    expect(
      await stranger.code("cee.tournament.apply", { ...target, label: "丙", teamWish: null })
    ).toBe("TOURNAMENT_INVITE_REQUIRED");
    const { codes } = await owner.send("cee.tournament.inviteCreate", {
      ...target,
      count: 3,
      grant: asPlayer,
    });
    expect(new Set(codes).size).toBe(3);
    const join = (client: ArenaClient, code: string) =>
      client.code("cee.tournament.join", { ...target, code, label: client.userId! });
    expect(await join(first, codes[0]!)).toBeNull();
    expect(await join(second, codes[0]!)).toBe("INVITE_USED");
    // 抢同一个码：只有一个人能成。
    const raced = await Promise.all([join(second, codes[1]!), join(stranger, codes[1]!)]);
    expect(raced).toEqual([null, "INVITE_USED"]);
    await owner.send("cee.tournament.inviteRevoke", { ...target, codes: [codes[2]!] });
    expect(await join(stranger, codes[2]!)).toBe("INVITE_NOT_FOUND");
    expect(playersOf(owner)).toEqual(["甲", "乙"]);
    expect(owner.tournament!.invites.map((invite) => invite.memberId)).toEqual([
      memberOf(owner, "甲")!.id,
      memberOf(owner, "乙")!.id,
    ]);
    // 码只给管理员看。
    await first.send("cee.tournament.open", target);
    expect(first.tournament!.invites).toEqual([]);
    expect(first.frames.join("")).not.toContain(codes[0]!);
  });

  test("不收报名：只有名单上的人参赛；按 QQ 号预填，还没注册过的人一来就对上", async () => {
    const { owner, target } = await hosting({ registration: CLOSED });
    const [known, newcomer] = [arena.client("老玩家"), arena.client("新玩家")];
    const newcomerQq = arena.qqOf("新玩家");
    arena.unregistered.add(newcomerQq);
    expect(
      await known.code("cee.tournament.apply", { ...target, label: "甲", teamWish: null })
    ).toBe("TOURNAMENT_APPLY_CLOSED");
    await owner.send("cee.tournament.rosterAdd", {
      ...target,
      entries: [
        { qqNumber: arena.qqOf("老玩家"), label: "甲", grant: asPlayer },
        { qqNumber: newcomerQq, label: "乙", grant: asPlayer },
      ],
    });
    expect(memberOf(owner, "甲")!.awaiting).toBeNull();
    const masked = memberOf(owner, "乙")!.awaiting!;
    expect(masked).toContain("*");
    expect(masked).not.toBe(newcomerQq);
    arena.unregistered.delete(newcomerQq);
    await newcomer.send("cee.tournament.open", target);
    expect(newcomer.self).toMatchObject({ duties: ["player"], member: { label: "乙" } });
    expect(memberOf(owner, "乙")!.awaiting).toBeNull();

    // 中途可以改名单：换人、移出。
    const swap = arena.client("替补");
    await owner.send("cee.tournament.member", {
      ...target,
      memberId: memberOf(owner, "乙")!.id,
      qqNumber: arena.qqOf("替补"),
      label: "丙",
      staff: [],
      player: "approved",
      teamId: null,
    });
    expect(newcomer.self!.member).toBeNull();
    await swap.send("cee.tournament.open", target);
    expect(swap.self!.duties).toEqual(["player"]);
    await owner.send("cee.tournament.memberRemove", {
      ...target,
      memberId: memberOf(owner, "丙")!.id,
    });
    expect(playersOf(owner)).toEqual(["甲"]);
  });

  test("还没登录过赛事页，直接报名时也先认出预填的位置，不会多报一份", async () => {
    const { owner, target } = await hosting();
    const player = arena.client("甲");
    const qqNumber = arena.qqOf("甲");
    arena.unregistered.add(qqNumber);
    await owner.send("cee.tournament.rosterAdd", {
      ...target,
      entries: [{ qqNumber, label: "预填的甲", grant: asPlayer }],
    });
    await player.attempt("cee.tournament.apply", { ...target, label: "甲", teamWish: null });
    expect(owner.tournament!.members.filter((member) => member.player === "approved")).toHaveLength(
      1
    );
  });

  test("邀请码可以带上工作人员身份与队伍，用掉就生效", async () => {
    const { owner, target } = await hosting({ registration: CLOSED });
    await owner.send("cee.tournament.teams", {
      ...target,
      revision: owner.tournament!.revision,
      teams: [{ id: null, name: "红队" }],
    });
    const { codes } = await owner.send("cee.tournament.inviteCreate", {
      ...target,
      count: 1,
      grant: asStaff("admin", "referee"),
    });
    const helper = arena.client("帮手");
    await helper.send("cee.tournament.join", { ...target, code: codes[0]!, label: "帮手" });
    await helper.send("cee.tournament.open", target);
    expect(helper.self).toMatchObject({ manage: true, own: false, duties: ["admin", "referee"] });
    expect(owner.tournament!.staff.at(-1)).toMatchObject({
      label: "帮手",
      roles: ["admin", "referee"],
    });
  });

  test("打开邀请链接先问这个码给什么；用掉的、编出来的当场说明，查询不消耗它", async () => {
    const { owner, target } = await hosting({ registration: INVITE });
    await owner.send("cee.tournament.teams", {
      ...target,
      revision: owner.tournament!.revision,
      teams: [{ id: null, name: "红队" }],
    });
    const { codes } = await owner.send("cee.tournament.inviteCreate", {
      ...target,
      count: 1,
      grant: { staff: ["referee"], player: true, teamId: owner.tournament!.teams[0]!.id },
    });
    const query = { ...target, code: codes[0]! };
    const [first, second, guest] = [arena.client("甲"), arena.client("乙"), arena.client()];
    for (let round = 0; round < 2; round += 1)
      expect(await first.send("cee.tournament.inviteCheck", query)).toEqual({
        staff: ["referee"],
        player: true,
        team: "红队",
      });
    expect(await guest.code("cee.tournament.inviteCheck", query)).toBe("LOGIN_REQUIRED");
    await first.send("cee.tournament.join", { ...query, label: "甲" });
    expect(await second.code("cee.tournament.inviteCheck", query)).toBe("INVITE_USED");
    const forged = { ...target, code: "AAAAAAAAAAAA" };
    expect(await second.code("cee.tournament.inviteCheck", forged)).toBe("INVITE_NOT_FOUND");
  });

  test("查邀请码与兑换共用一份次数，不能借查询去试码", async () => {
    const { target } = await hosting({ registration: INVITE });
    const busy = arena.client("甲");
    const forged = { ...target, code: "AAAAAAAAAAAA" };
    let code: string | null = "INVITE_NOT_FOUND";
    for (let round = 0; round < 20 && code === "INVITE_NOT_FOUND"; round += 1)
      code = await busy.code("cee.tournament.inviteCheck", forged);
    expect(code).toBe("RATE_LIMITED");
    expect(await busy.code("cee.tournament.join", { ...forged, label: "甲" })).toBe("RATE_LIMITED");
  });

  test("同一账号来回报名、撤回会被拦下，过一会儿再放行；不影响别人", async () => {
    const { target } = await hosting();
    const [busy, other] = [arena.client("甲"), arena.client("乙")];
    const apply = (client: ArenaClient) =>
      client.code("cee.tournament.apply", { ...target, label: client.userId!, teamWish: null });
    let code: string | null = null;
    for (let round = 0; round < 20 && code === null; round += 1)
      code = (await apply(busy)) ?? (await busy.code("cee.tournament.withdraw", target));
    expect(code).toBe("RATE_LIMITED");
    expect(await apply(other)).toBeNull();
    await arena.advance(60_000);
    expect(await busy.code("cee.tournament.withdraw", target)).not.toBe("RATE_LIMITED");
  });

  test("名单、QQ 号与别人的报名只给管理员；账号编号从不下发", async () => {
    const { owner, target } = await hosting({ registration: { ...OPEN, approval: true } });
    const [player, guest] = [arena.client("账号甲"), arena.client()];
    await player.send("cee.tournament.apply", { ...target, label: "选手甲", teamWish: null });
    for (const client of [player, guest]) await client.send("cee.tournament.open", target);
    expect(guest.tournament).toMatchObject({ open: true, members: [], invites: [], players: [] });
    expect(player.tournament!.members).toEqual([]);
    expect(guest.frames.join("")).not.toContain("选手甲");
    for (const client of [owner, player, guest]) {
      const text = client.frames.join("");
      for (const secret of ["账号甲", ORGANIZER, arena.qqOf("账号甲")])
        expect(text).not.toContain(secret);
    }
  });

  test("仅成员可见的赛事，外人打开只看得到主页，成员看得到全部", async () => {
    setup();
    const cup = await openCup(arena, { info: { visibility: "members" } });
    await openMatch(cup);
    const [guest] = [arena.client("路人")];
    const target = { tournamentId: cup.id };
    await guest!.send("cee.tournament.open", target);
    expect(guest!.tournament).toMatchObject({
      open: false,
      info: { title: "夏季赛" },
      teams: [],
      players: [],
      matches: [],
      stages: [],
      boards: [],
    });
    const [a] = cup.teams[0]!;
    await a!.send("cee.tournament.open", target);
    expect(a!.tournament!.matches).toHaveLength(1);
    expect(a!.self!.enter).toEqual([a!.tournament!.matches[0]!.id]);
  });
});

describe("赛事服务：权限", () => {
  /** 每种身份各来一位，都开着赛事页。 */
  async function staffed() {
    const { owner, target } = await hosting({ registration: CLOSED });
    const roles = { 管理员: "admin", 裁判: "referee", 导播: "director" } as const;
    await owner.send("cee.tournament.rosterAdd", {
      ...target,
      entries: Object.entries(roles).map(([label, role]) => ({
        qqNumber: arena.qqOf(label),
        label,
        grant: asStaff(role),
      })),
    });
    const [admin, referee, director] = Object.keys(roles).map((name) => arena.client(name)) as [
      ArenaClient,
      ArenaClient,
      ArenaClient,
    ];
    const site = arena.client(SITE_ADMIN);
    for (const client of [admin, referee, director, site])
      await client.send("cee.tournament.open", target);
    return { owner, target, admin, referee, director, site };
  }
  const rename = (client: ArenaClient, title: string) => {
    const { id, info, revision } = client.tournament!;
    return client.code("cee.tournament.info", {
      tournamentId: id,
      revision,
      info: { ...info, title },
    });
  };

  test("管理员除了删除什么都能做，站点管理员也一样；裁判与导播不能改赛事", async () => {
    const { owner, target, admin, referee, director, site } = await staffed();
    expect(await rename(admin, "管理员改的名")).toBeNull();
    expect(owner.tournament!.info.title).toBe("管理员改的名");
    // 管理员也能任免别的管理员。
    const { codes } = await admin.send("cee.tournament.inviteCreate", {
      ...target,
      count: 1,
      grant: asStaff("admin"),
    });
    expect(codes).toHaveLength(1);
    for (const client of [referee, director, arena.client("路人")]) {
      await client.send("cee.tournament.open", target);
      expect(client.self).toMatchObject({ manage: false, own: false });
      expect(await rename(client, "越权")).toBe("FORBIDDEN");
      expect(
        await client.code("cee.tournament.inviteCreate", { ...target, count: 1, grant: asPlayer })
      ).toBe("FORBIDDEN");
    }
    expect(admin.self).toMatchObject({ manage: true, own: false });
    expect(await admin.code("cee.tournament.remove", target)).toBe("FORBIDDEN");
    expect(await rename(site, "站点管理员改的名")).toBeNull();
    expect(site.self).toMatchObject({ manage: true, own: false });
    expect(await site.code("cee.tournament.remove", target)).toBe("FORBIDDEN");
    expect(await owner.code("cee.tournament.remove", target)).toBeNull();
    for (const client of [owner, admin, referee, site]) expect(client.tournament).toBeNull();
  });

  test("管理员身份被收回后立刻失效，页面也跟着收起名单", async () => {
    const { owner, target, admin } = await staffed();
    expect(admin.tournament!.members.length).toBeGreaterThan(0);
    await owner.send("cee.tournament.memberRemove", {
      ...target,
      memberId: memberOf(owner, "管理员")!.id,
    });
    expect(admin.tournament!.members).toEqual([]);
    expect(await rename(admin, "还想改")).toBe("FORBIDDEN");
  });

  for (const action of ["加人", "改绑"] as const)
    test(`查账号期间管理员被降为裁判，不能继续${action}`, async () => {
      const querying = Promise.withResolvers<void>();
      const lookup = Promise.withResolvers<ReadonlyMap<string, string>>();
      const manager = "管理员";
      const accounts = new Map([
        ["10001", manager],
        ["10002", "新人"],
      ]);
      let delay = false;
      arena = new CEETournamentArena({
        accounts: {
          identify: async (name) => ({
            name,
            builder: name === ORGANIZER,
            admin: false,
            qqNumber: null,
          }),
          findByQqNumbers: async () => {
            if (!delay) return accounts;
            querying.resolve();
            return lookup.promise;
          },
        },
      });
      const owner = arena.client(ORGANIZER);
      const target = { tournamentId: await create(owner) };
      await owner.send("cee.tournament.open", target);
      await owner.send("cee.tournament.rosterAdd", {
        ...target,
        entries: [{ qqNumber: "10001", label: manager, grant: asStaff("admin") }],
      });
      const admin = arena.client(manager);
      const member = {
        ...target,
        memberId: memberOf(owner, manager)!.id,
        label: manager,
        player: "none" as const,
        teamId: null,
      };
      delay = true;
      const pending =
        action === "加人"
          ? admin.code("cee.tournament.rosterAdd", {
              ...target,
              entries: [{ qqNumber: "10002", label: "新人", grant: asStaff("director") }],
            })
          : admin.code("cee.tournament.member", { ...member, qqNumber: "10001", staff: ["admin"] });
      await querying.promise;
      await owner.send("cee.tournament.member", { ...member, qqNumber: null, staff: ["referee"] });
      lookup.resolve(accounts);
      expect(await pending).toBe("FORBIDDEN");
      expect(memberOf(owner, manager)!.staff).toEqual(["referee"]);
      expect(memberOf(owner, "新人")).toBeUndefined();
    });

  /** 站点管理员正在给选手 a 改绑账号，查询返回前主办方还可以改名单。 */
  async function pendingRebind() {
    const querying = Promise.withResolvers<void>();
    const lookup = Promise.withResolvers<ReadonlyMap<string, string>>();
    arena = new CEETournamentArena({
      accounts: {
        identify: async (name) => ({
          name,
          builder: false,
          admin: name === SITE_ADMIN,
          qqNumber: null,
        }),
        findByQqNumbers: () => {
          querying.resolve();
          return lookup.promise;
        },
      },
    });
    const record = withPlayers(tournamentRecord(), ["a", "b"]);
    arena.plant(record);
    const owner = arena.client(record.ownerAccountId);
    const target = { tournamentId: record.id };
    await owner.send("cee.tournament.open", target);
    const member = {
      ...target,
      memberId: "a",
      label: "a",
      staff: [],
      player: "approved" as const,
      teamId: null,
      qqNumber: null,
    };
    const pending = arena.client(SITE_ADMIN).code("cee.tournament.member", {
      ...member,
      qqNumber: "10003",
    });
    await querying.promise;
    const finish = () => {
      lookup.resolve(new Map([["10003", "新账号"]]));
      return pending;
    };
    return { owner, target, member, finish };
  }

  for (const [field, patch] of Object.entries({
    职务: { staff: asStaff("referee").staff },
    姓名: { label: "新名字" },
    审批: { player: "rejected" as const },
  }))
    test(`查改绑账号期间同一成员的${field}已变，旧请求不能覆盖或换人`, async () => {
      const { owner, target, member, finish } = await pendingRebind();
      await owner.send("cee.tournament.member", { ...member, ...patch });
      const saved = owner.tournament!.members.find(({ id }) => id === member.memberId)!;
      expect(saved).toMatchObject(patch);
      const code = await finish();
      const after = owner.tournament!.members.find(({ id }) => id === member.memberId);
      expect({ code, after }).toEqual({ code: "TOURNAMENT_CHANGED", after: saved });
      const newcomer = arena.client("新账号");
      await newcomer.send("cee.tournament.open", target);
      expect(newcomer.self!.member).toBeNull();
    });

  test("查改绑账号期间该成员已移除，仍提示名单里没有这个人", async () => {
    const { owner, target, member, finish } = await pendingRebind();
    await owner.send("cee.tournament.memberRemove", { ...target, memberId: member.memberId });
    expect(await finish()).toBe("MEMBER_NOT_FOUND");
    expect(memberOf(owner, member.label)).toBeUndefined();
  });

  test("查改绑账号期间只改了另一名成员，改绑照常生效，两边都保留", async () => {
    const { owner, target, member, finish } = await pendingRebind();
    await owner.send("cee.tournament.member", { ...member, memberId: "b", label: "乙" });
    expect(await finish()).toBeNull();
    expect(memberOf(owner, "乙")!.id).toBe("b");
    const newcomer = arena.client("新账号");
    await newcomer.send("cee.tournament.open", target);
    expect(newcomer.self!.member).toMatchObject({ id: member.memberId, label: member.label });
  });

  test("查改绑账号期间新增队伍，名单重新生成但该成员没变，仍能改绑", async () => {
    const { owner, target, finish } = await pendingRebind();
    await owner.send("cee.tournament.teams", {
      ...target,
      revision: owner.tournament!.revision,
      teams: [{ id: null, name: "蓝队" }],
    });
    expect(await finish()).toBeNull();
    expect(owner.tournament!.teams).toMatchObject([{ name: "蓝队" }]);
  });

  test("管理员撤不掉自己的身份，也不能把自己移出名单；换别的管理员来就行", async () => {
    const { owner, target, admin, site } = await staffed();
    const own = memberOf(owner, "管理员")!;
    const demote = (client: ArenaClient) =>
      client.code("cee.tournament.member", {
        ...target,
        ...{ memberId: own.id, label: own.label, player: "none", teamId: null },
        ...{ staff: ["referee"], qqNumber: null },
      });
    const remove = (client: ArenaClient) =>
      client.code("cee.tournament.memberRemove", { ...target, memberId: own.id });
    expect([await demote(admin), await remove(admin)]).toEqual(["FORBIDDEN", "FORBIDDEN"]);
    expect(admin.self).toMatchObject({ manage: true });
    expect(memberOf(owner, "管理员")!.staff).toEqual(["admin"]);
    expect([await demote(owner), await remove(site)]).toEqual([null, null]);
    expect(admin.self).toMatchObject({ manage: false, member: null });
  });

  test("开着页面时账号被封禁、或站点管理员被降级，过一会儿就管不了，页面也收起管理入口", async () => {
    const { owner, target, site } = await staffed();
    arena.banned.add(ORGANIZER);
    arena.accounts.delete(SITE_ADMIN);
    await arena.advance(60_000);
    for (const client of [owner, site]) {
      expect(client.self).toMatchObject({ manage: true });
      expect(await rename(client, "还想改")).toBe("FORBIDDEN");
      expect(client.self).toMatchObject({ manage: false, own: false, member: null });
    }
    // 重新打开也一样，删也删不掉。
    await owner.send("cee.tournament.open", target);
    expect(await owner.code("cee.tournament.remove", target)).toBe("FORBIDDEN");
    expect(await owner.code("cee.tournament.create", { info: tournamentInfo() })).toBe(
      "LOGIN_REQUIRED"
    );
  });

  test("账号库一时查不了，正在管赛事的人照样能管", async () => {
    const { admin, site } = await staffed();
    await arena.advance(60_000);
    arena.accountsDown = true;
    expect([await rename(admin, "管理员改的"), await rename(site, "站点管理员改的")]).toEqual([
      null,
      null,
    ]);
    expect(new Set(arena.takeErrors())).toEqual(new Set(["账号身份查询失败"]));
  });

  test("看到的内容过期时拒绝整表覆盖，免得盖掉别人刚改的", async () => {
    const { owner, admin, target } = await staffed();
    const { revision, info } = owner.tournament!;
    await rename(admin, "先改的");
    expect(
      await owner.code("cee.tournament.info", {
        ...target,
        revision,
        info: { ...info, title: "后改的" },
      })
    ).toBe("TOURNAMENT_CHANGED");
    expect(owner.tournament!.info.title).toBe("先改的");
  });

  test("开打过的赛事创建者自己不能删，BakaGame 管理员在后台可以", async () => {
    setup();
    const cup = await openCup(arena);
    await openMatch(cup);
    await cup.owner.start();
    const target = { tournamentId: cup.id };
    expect(await cup.owner.code("cee.tournament.remove", target)).toBe("TOURNAMENT_STARTED");
    // 站点管理员也不在赛事页里删：后台那边会留下审计。
    const site = arena.client(SITE_ADMIN);
    expect(await site.code("cee.tournament.remove", target)).toBe("FORBIDDEN");
    await arena.service.admin.remove(cup.id);
    expect([cup.owner.tournament, cup.owner.match]).toEqual([null, null]);
  });

  test("管理员开着自己的赛事页才能找作品、同步目录；作品名谁打开赛事都能查", async () => {
    const { target, admin, referee } = await staffed();
    arena.data.importDirectory = async () => ({ title: "目录", subjects: [], total: 0 }) as never;
    arena.data.getSubjects = async () => [];
    const search = (client: ArenaClient) =>
      client.code("cee.tournament.subjectSearch", { keyword: "作品" });
    const load = (client: ArenaClient) =>
      client.code("cee.tournament.directoryImport", { indexId: 1 });
    expect([await search(admin), await load(admin)]).toEqual([null, null]);
    expect([await search(referee), await load(referee)]).toEqual(["MATCH_NOT_OPEN", "FORBIDDEN"]);
    const lookup = (client: ArenaClient) =>
      client.code("cee.tournament.subjectLookup", { subjectIds: [1] });
    expect(await lookup(referee)).toBeNull();
    const guest = arena.client();
    expect(await lookup(guest)).toBe("TOURNAMENT_NOT_OPEN");
    await guest.send("cee.tournament.open", target);
    expect(await lookup(guest)).toBeNull();
    await admin.send("cee.tournament.close", {});
    expect(await load(admin)).toBe("FORBIDDEN");
  });
});

describe("赛事服务：抽签", () => {
  const spot = { stageId: "a", round: "u1" };
  const drawn = () =>
    openCup(arena, {
      teams: 4,
      stages: (ids) => [stageOf("a", "single", [seedsOf(ids)], {}, { pairing: "draw" })],
    });
  const slotsOf = (client: ArenaClient) =>
    client
      .tournament!.stages[0]!.nodes.slice(0, 2)
      .flatMap((node) => node.slots.map((slot) => slot.entrantId));
  const drawOf = (client: ArenaClient) => client.tournament!.stages[0]!.draws[0]!;

  test("直接抽好公布：签位当场进对阵图，抽过不能重抽，重启后不变", async () => {
    setup();
    const cup = await drawn();
    const target = { tournamentId: cup.id, ...spot };
    expect(cup.owner.tournament!.stages[0]!.drawable).toEqual(["u1"]);
    await cup.owner.send("cee.tournament.drawNow", target);
    const slots = slotsOf(cup.owner);
    expect([...slots].sort()).toEqual([...cup.entrantIds].sort());
    expect(await cup.owner.code("cee.tournament.drawNow", target)).toBe("DRAW_LOCKED");
    await arena.advance(0);
    await arena.restart("crash");
    const viewer = arena.client();
    await viewer.send("cee.tournament.open", { tournamentId: cup.id });
    expect(slotsOf(viewer)).toEqual(slots);
  });

  test("无人值守：约好的时刻自动开始，隔一阵揭一签；中途重启接着揭，结果不变", async () => {
    setup();
    const cup = await drawn();
    const target = { tournamentId: cup.id };
    const at = arena.now + HOUR;
    await cup.owner.send("cee.tournament.drawPlan", {
      ...target,
      ...spot,
      live: { reveal: "auto", at },
    });
    cup.owner.disconnect();
    const viewer = arena.client();
    await viewer.send("cee.tournament.open", target);
    expect(drawOf(viewer)).toMatchObject({ status: "scheduled", at, revealed: 0, total: 4 });
    expect(drawOf(viewer).nextAt).toBeNull();
    await arena.advance(HOUR + 1);
    expect(drawOf(viewer).status).toBe("drawing");
    // 半路进来的也知道下一签几时翻开。
    const next = drawOf(viewer).nextAt!;
    expect(next).toBeGreaterThan(arena.now);
    expect(next).toBeLessThanOrEqual(arena.now + LIMITS.drawStepMs);
    await arena.advance(LIMITS.drawStepMs);
    const early = drawOf(viewer);
    expect(early.revealed).toBeGreaterThan(0);
    expect(early.revealed).toBeLessThan(4);
    // 没揭晓的签位谁都看不到，对阵图也还没有人。
    expect(early.groups.flat().filter((entrantId) => entrantId === null)).toHaveLength(
      4 - early.revealed
    );
    expect(slotsOf(viewer).every((entrantId) => entrantId === null)).toBe(true);
    await arena.advance(0);
    await arena.restart("crash");
    const again = arena.client();
    await again.send("cee.tournament.open", target);
    expect(drawOf(again).groups).toEqual(early.groups);
    await arena.advance(LIMITS.drawStepMs * 5);
    expect(drawOf(again)).toMatchObject({ status: "done", revealed: 4, nextAt: null });
    expect(slotsOf(again).slice(0, early.revealed)).toEqual(
      early.groups.flat().slice(0, early.revealed)
    );
    expect([...slotsOf(again)].sort()).toEqual([...cup.entrantIds].sort());
  });

  test("在场手动揭晓：约定的时刻到了由管理员一签一签翻，别人翻不了", async () => {
    setup();
    const cup = await drawn();
    const target = { tournamentId: cup.id, ...spot };
    const at = arena.now + HOUR;
    await cup.owner.send("cee.tournament.drawPlan", { ...target, live: { reveal: "manual", at } });
    const reveal = (client: ArenaClient, revealed: number) =>
      client.code("cee.tournament.drawReveal", { ...target, revealed });
    expect(await reveal(cup.owner, 0)).toBe("DRAW_NOT_READY");
    await arena.advance(HOUR);
    const [a] = cup.teams[0]!;
    expect(await reveal(a!, 0)).toBe("FORBIDDEN");
    for (let count = 0; count < 4; count += 1) {
      // 连点两下只翻一签。
      await Promise.all([reveal(cup.owner, count), reveal(cup.owner, count)]);
      expect(drawOf(cup.owner)).toMatchObject({ revealed: count + 1, total: 4 });
    }
    expect(drawOf(cup.owner).status).toBe("done");
    expect(slotsOf(cup.owner)).not.toContain(null);
  });
});
