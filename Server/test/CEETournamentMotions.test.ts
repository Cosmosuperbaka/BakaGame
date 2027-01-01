// 裁判合议与记录：几位裁判同时在场时，每一项裁决都要其余几位同意；裁了什么、谁裁的都留下来。
import { afterEach, describe, expect, test } from "bun:test";
import { CEE_TOURNAMENT_RESUME_MS as RESUME } from "../src/application/tournament/CEETournamentMatches";
import { CEE_TOURNAMENT_GRACE_MS as GRACE } from "../src/application/tournament/CEETournamentRuntime";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "../src/shared/CEETournament";
import {
  CEETournamentArena,
  MISS,
  openCup,
  openMatch,
  SITE_ADMIN,
  type ArenaClient,
} from "./support/CEETournamentArena";

let arena: CEETournamentArena;
afterEach(() => {
  arena.finish();
});

/** 主办方与两位裁判都进了场；主办方自己也在裁判名单里。 */
async function setup(crew: Parameters<typeof openMatch>[1] = {}) {
  arena = new CEETournamentArena();
  const cup = await openCup(arena, { referees: 2 });
  const matchId = await openMatch(cup, crew);
  const [first, second] = cup.referees as [ArenaClient, ArenaClient];
  const target = { tournamentId: cup.id, matchId };
  const [a, b] = [cup.teams[0]![0]!, cup.teams[1]![0]!];
  return { cup, matchId, target, owner: cup.owner, first, second, a, b };
}
async function bench() {
  const scene = await setup();
  for (const referee of [scene.first, scene.second]) await referee.enter(scene.cup, scene.matchId);
  arena.answers = [101];
  return scene;
}
/** 三位裁判都同意，把第一题开出来。 */
async function playing() {
  const scene = await bench();
  await scene.owner.start();
  for (const referee of [scene.first, scene.second]) await referee.vote(true);
  return scene;
}
const VOID = { kind: "void", number: 1, note: "题目有误" } as const;

describe("赛事合议", () => {
  test("只有一位裁判在场时立即生效", async () => {
    const { owner } = await setup();
    expect(await owner.start()).toEqual({ pending: false });
    expect(owner.match).toMatchObject({ motion: null, question: { number: 1 } });
  });

  test("几位都在场时先提出来，其余的人全部同意才执行", async () => {
    const { owner, first, second, a } = await bench();
    expect(await owner.start()).toEqual({ pending: true });
    expect(owner.match).toMatchObject({
      question: null,
      actions: { start: false, award: false },
      motion: {
        ruling: { kind: "start", number: 1 },
        by: "主办方",
        approved: [],
        pending: ["裁判1", "裁判2"],
        self: "author",
        expiresAt: arena.now + LIMITS.motionMs,
        ended: null,
      },
    });
    expect(first.match!.motion!.self).toBe("pending");
    // 选手只知道裁判在商量，看不到在商量什么、是谁提的。
    expect(a.match).toMatchObject({ motion: null, deliberating: true });
    expect(a.frames.join("")).not.toContain('"ruling"');
    expect(await first.vote(true)).toBeNull();
    expect(second.match).toMatchObject({
      question: null,
      motion: { approved: ["裁判1"], pending: ["裁判2"], self: "pending" },
    });
    expect(first.match!.motion!.self).toBe("approved");
    expect(await second.vote(true)).toBeNull();
    expect(owner.match).toMatchObject({ motion: null, question: { number: 1 } });
    expect(a.match!.deliberating).toBe(false);
  });

  test("一人反对就作废并写明是谁；看清之后自动收起，可以重新提", async () => {
    const { owner, first, second } = await bench();
    await owner.start();
    await first.vote(true);
    await second.vote(false);
    expect(owner.match).toMatchObject({
      question: null,
      actions: { start: true },
      motion: { pending: [], ended: { reason: "rejected", by: "裁判2" } },
    });
    await arena.advance(5_000);
    expect(owner.match!.motion).toBeNull();
    expect(await second.start()).toEqual({ pending: true });
    expect(second.match!.motion!.by).toBe("裁判2");
  });

  test("账号被封禁的裁判，查到之后就请出对局，合议不再等他表态", async () => {
    const { cup, owner, first, second } = await bench();
    await owner.start();
    await second.vote(true);
    arena.banned.add(first.userId!);
    await first.send("cee.tournament.open", { tournamentId: cup.id });
    expect(first.match).toBeNull();
    await arena.advance(GRACE);
    expect(owner.match).toMatchObject({ motion: null, question: { number: 1 } });
  });

  test("提出的人可以撤回，别人不能替他撤，自己也不能给自己投票", async () => {
    const { owner, first } = await bench();
    await owner.start();
    const motionId = owner.match!.motion!.id;
    const withdraw = (client: ArenaClient) =>
      client.code("cee.tournament.motionWithdraw", { motionId });
    expect(await withdraw(first)).toBe("FORBIDDEN");
    expect(await owner.vote(true)).toBe("FORBIDDEN");
    expect(await withdraw(owner)).toBeNull();
    expect(first.match!.motion!.ended).toEqual({ reason: "withdrawn", by: "主办方" });
    expect(await first.vote(true, motionId)).toBe("MOTION_NOT_FOUND");
    expect(await withdraw(owner)).toBe("MOTION_NOT_FOUND");
  });

  test("上一项还没有结果时不能再提一项；迟到的表态不会算到新的一项上", async () => {
    const { owner, first, second } = await bench();
    await owner.start();
    const stale = owner.match!.motion!.id;
    expect(await first.startCode()).toBe("MOTION_PENDING");
    await first.vote(false);
    await first.start();
    expect(await second.vote(true, stale)).toBe("MOTION_NOT_FOUND");
    expect(first.match!.motion).toMatchObject({ approved: [], pending: ["主办方", "裁判2"] });
  });

  test("两位裁判同时提议开题，只受理第一项，原提案仍可表态", async () => {
    const { owner, first, second } = await bench();
    expect(await Promise.all([owner.startCode(), first.startCode()])).toEqual([
      null,
      "MOTION_PENDING",
    ]);
    expect(owner.match!.motion).toMatchObject({ by: "主办方", pending: ["裁判1", "裁判2"] });
    const motionId = owner.match!.motion!.id;
    expect(await first.vote(true, motionId)).toBeNull();
    expect(await second.vote(true, motionId)).toBeNull();
    expect(owner.match).toMatchObject({ motion: null, question: { number: 1 } });
  });

  test("放着没人表态会过时", async () => {
    const { owner, first, second } = await bench();
    await owner.start();
    await first.vote(true);
    await arena.advance(LIMITS.motionMs - 1);
    expect(owner.match!.motion!.ended).toBeNull();
    await arena.advance(1);
    expect(owner.match!.motion!.ended).toEqual({ reason: "expired", by: null });
    expect(second.match!.question).toBeNull();
  });

  test("等表态时局面变了，这项裁决不再成立就作废", async () => {
    const { owner, first, a, b } = await playing();
    await owner.rule(VOID);
    await a.guess(101);
    expect(owner.match!.motion!.ended).toBeNull();
    // 本题自己打完了，已经没有可以作废的题。
    await b.guess(...MISS);
    expect(owner.match).toMatchObject({
      question: { phase: "settled" },
      motion: { ended: { reason: "obsolete", by: null } },
    });
    expect(await first.vote(true)).toBe("MOTION_NOT_FOUND");
  });

  test("刚断开的裁判先等他回来，过了宽限就不再等；剩下的人都同意过就执行", async () => {
    const { owner, first, second } = await bench();
    await owner.start();
    second.disconnect();
    await first.vote(true);
    expect(owner.match).toMatchObject({ question: null, motion: { pending: ["裁判2"] } });
    await arena.advance(GRACE);
    expect(owner.match).toMatchObject({ motion: null, question: { number: 1 } });
  });

  test("表态期间才到场的裁判也要问", async () => {
    const { cup, matchId, owner, first, second } = await setup();
    await first.enter(cup, matchId);
    await owner.start();
    await second.enter(cup, matchId);
    expect(second.match!.motion).toMatchObject({ pending: ["裁判1", "裁判2"], self: "pending" });
    await first.vote(true);
    expect(owner.match!.question).toBeNull();
    await second.vote(true);
    expect(owner.match!.question).not.toBeNull();
  });

  test("通过之后没能执行：原因告诉最后表态的人，页面写明没有执行", async () => {
    const { owner, first, second, b } = await playing();
    b.disconnect();
    await arena.advance(GRACE);
    // 缺席的人还没回来：这项裁决先不作废，等表态的时候他可能就回来了。
    await owner.rule({ kind: "resume", force: true });
    await first.vote(false);
    const back = arena.client(b.userId);
    await back.enter({ id: owner.match!.tournamentId }, owner.match!.id);
    await owner.rule({ kind: "resume", force: false });
    back.disconnect();
    expect(owner.match!.motion!.ended).toBeNull();
    await first.vote(true);
    expect(await second.vote(true)).toBe("MATCH_WAITING");
    expect(owner.match).toMatchObject({
      pause: { resumeAt: null },
      motion: { ended: { reason: "failed", by: null } },
    });
  });

  test("因为有人离场才通过的，执行失败时只留日志", async () => {
    const { owner, first, second, b } = await playing();
    b.disconnect();
    await arena.advance(GRACE);
    const back = arena.client(b.userId);
    await back.enter({ id: owner.match!.tournamentId }, owner.match!.id);
    await owner.rule({ kind: "resume", force: false });
    await first.vote(true);
    back.disconnect();
    second.disconnect();
    await arena.advance(GRACE);
    expect(owner.match!.motion!.ended).toEqual({ reason: "failed", by: null });
    expect(arena.takeErrors()).toEqual(["合议通过后没能执行"]);
  });

  test("这一场指定了裁判时，只有被点到的能裁决，也只用问他们", async () => {
    const { cup, target, matchId, owner, first, second } = await setup();
    for (const referee of [first, second]) await referee.enter(cup, matchId);
    const assign = (labels: string[]) =>
      owner.send("cee.tournament.matchCrew", {
        ...target,
        crew: {
          refereeIds: labels.map(cup.memberId),
          directorIds: null,
          pauseWithoutDirector: false,
        },
      });
    await assign(["裁判1"]);
    expect(await owner.startCode()).toBe("FORBIDDEN");
    expect(await second.startCode()).toBe("FORBIDDEN");
    expect(second.match!.actions.start).toBe(false);
    expect(await first.start()).toEqual({ pending: false });
    // 中途换人、加人都行：提出的人被换下，他那项裁决也跟着作废。
    await assign(["裁判1", "裁判2"]);
    expect(await first.rule(VOID)).toEqual({ pending: true });
    await assign(["裁判2"]);
    expect(second.match!.motion!.ended).toEqual({ reason: "obsolete", by: null });
    expect(await first.ruleCode(VOID)).toBe("FORBIDDEN");
    expect(await second.rule(VOID)).toEqual({ pending: false });
    expect(owner.match!.question!.phase).toBe("voided");
  });

  test("主办方在赛事页裁定赛果不用等合议；等着的裁决随之作废", async () => {
    const { cup, target, owner, first } = await playing();
    await first.rule(VOID);
    await owner.send("cee.tournament.matchAward", {
      ...target,
      ranking: cup.entrantIds.map((entrantId) => [entrantId]),
      note: "对手弃赛",
    });
    expect(owner.match).toMatchObject({
      result: { note: "对手弃赛" },
      motion: { ended: { reason: "obsolete" } },
    });
  });
});

describe("管理员按实际执裁加入合议", () => {
  test("同一管理员可以一页执裁一页导播，切回导播立即退出合议且不再收到私有答案", async () => {
    const { cup, matchId, first, a } = await setup();
    const desk = arena.web(SITE_ADMIN);
    const screen = arena.web(SITE_ADMIN);
    const change = (who: ArenaClient, role: "referee" | "director") =>
      who.code("cee.tournament.matchRole", { matchId, role });
    for (const who of [desk, screen, first]) await who.enter(cup, matchId);
    expect(desk.match!.staffRole).toBe("standby");
    expect(await change(a, "referee")).toBe("FORBIDDEN");
    expect(await change(first, "director")).toBe("FORBIDDEN");
    expect(await desk.code("cee.tournament.matchRole", { matchId: "stale", role: "referee" })).toBe(
      "MATCH_CHANGED"
    );
    expect(await change(desk, "referee")).toBeNull();
    expect(await change(screen, "director")).toBeNull();
    expect(screen.match).toMatchObject({
      staffRole: "director",
      duties: ["director"],
      actions: { start: false },
    });
    expect(await screen.startCode()).toBe("FORBIDDEN");
    expect(await first.start()).toEqual({ pending: true });
    expect(first.match!.motion!.pending).toEqual([`昵称-${SITE_ADMIN}`]);
    expect(await screen.vote(true)).toBe("FORBIDDEN");
    expect(await desk.vote(true)).toBeNull();
    expect(desk.match!.question!.refereeAnswer).toBeDefined();
    expect(screen.match!.question).not.toHaveProperty("refereeAnswer");
    expect(screen.frames.join("")).not.toContain("refereeAnswer");
    expect(await first.rule(VOID)).toEqual({ pending: true });
    expect(await change(desk, "director")).toBeNull();
    expect(desk.match!.question).not.toHaveProperty("refereeAnswer");
    expect(first.match!.motion!.pending).toEqual([]);
    await arena.advance(1);
    expect(first.match!.motion).toBeNull();
    expect(first.match!.question!.phase).toBe("voided");
    expect(await first.start()).toEqual({ pending: false });
    expect(await change(desk, "referee")).toBeNull();
    expect(desk.match!.question!.refereeAnswer).toBeDefined();
  });

  test("站点管理员不需要报名；只监看或开关 X 光不占裁判席，成功执裁后才需要表态", async () => {
    const { cup, matchId, owner, first, a } = await setup();
    const admin = arena.web(SITE_ADMIN);
    const record = await arena.service.admin.read(cup.id);
    await admin.enter(cup, matchId);
    await first.enter(cup, matchId);
    expect(admin.match!.duties).toEqual(["referee", "director"]);
    expect(admin.match!.actions.start).toBe(true);
    expect(admin.match!.refereeStandby).toBe(true);
    expect(await admin.ruleCode(VOID)).not.toBeNull();
    // 主办方和站点管理员都只在监看。无效请求也不能占席。
    expect(await first.start()).toEqual({ pending: false });
    await admin.send("cee.tournament.xray", { on: true });
    expect(a.match!.xray).toBe(true);
    expect(await first.rule(VOID)).toEqual({ pending: false });
    expect(await admin.start()).toEqual({ pending: true });
    expect(admin.match!.refereeStandby).toBe(false);
    expect(first.match!.motion).toMatchObject({ by: `昵称-${SITE_ADMIN}`, pending: ["裁判1"] });
    expect(await first.vote(true)).toBeNull();
    expect(await first.rule({ ...VOID, number: 2 })).toEqual({ pending: true });
    expect(owner.match!.motion!.pending).toEqual([`昵称-${SITE_ADMIN}`]);
    expect(await admin.vote(true)).toBeNull();
    expect(first.match!.rulings.at(-1)!.by).toEqual(["裁判1", `昵称-${SITE_ADMIN}`]);
    expect(a.frames.join("")).not.toContain(SITE_ADMIN);
    expect((await arena.service.admin.read(cup.id)).members).toEqual(record.members);
    expect(owner.match!.staff).toEqual(owner.tournament!.staff);
  });

  test("名单内只授予管理员也能执裁和导播；普通裁判照常合议，监看页不替执裁页值班", async () => {
    const { cup, matchId, owner, first, second } = await setup();
    const admin = arena.web("赛事管理");
    const monitor = arena.web(admin.userId);
    await owner.send("cee.tournament.rosterAdd", {
      tournamentId: cup.id,
      entries: [
        {
          label: "管理甲",
          qqNumber: arena.qqOf(admin.userId!),
          grant: { staff: ["admin"], player: false, teamId: null },
        },
      ],
    });
    for (const who of [admin, monitor, first, second]) await who.enter(cup, matchId);
    expect(admin.match!.duties).toEqual(["admin", "referee", "director"]);
    expect(await first.start()).toEqual({ pending: true });
    expect(first.match!.motion!.pending).toEqual(["裁判2"]);
    // 旁听的管理员可以主动表态；两个页面也只有一票。
    expect(await admin.vote(true)).toBeNull();
    expect(await second.vote(true)).toBeNull();
    expect(await first.rule(VOID)).toEqual({ pending: true });
    expect(first.match!.motion!.pending).toEqual(["裁判2", "管理甲"]);
    expect(await second.vote(true)).toBeNull();
    admin.disconnect();
    await arena.advance(GRACE - 1);
    expect(first.match!.motion!.pending).toEqual(["管理甲"]);
    await arena.advance(1);
    expect(first.match!.motion).toBeNull();
    expect(monitor.match!.question!.phase).toBe("voided");
    expect(monitor.match!.refereeStandby).toBe(true);
    expect(await first.start()).toEqual({ pending: true });
    expect(first.match!.motion!.pending).toEqual(["裁判2"]);
  });

  test("名单上已有导播的站点管理员复用原席，降权后立即回到原身份", async () => {
    const { cup, matchId, owner, first, second } = await setup();
    await owner.send("cee.tournament.member", {
      tournamentId: cup.id,
      memberId: cup.memberId("裁判2"),
      qqNumber: null,
      label: "裁判2",
      staff: ["director"],
      player: "none",
      teamId: null,
    });
    arena.accounts.set(second.userId!, { admin: true });
    await second.enter(cup, matchId);
    await first.enter(cup, matchId);
    expect(second.match!.duties).toEqual(["referee", "director"]);
    expect(second.match!.directors.filter(({ label }) => label === "裁判2")).toHaveLength(1);
    expect(await second.start()).toEqual({ pending: true });
    expect(first.match!.motion!.by).toBe("裁判2");
    arena.accounts.delete(second.userId!);
    await second.send("cee.tournament.open", { tournamentId: cup.id });
    expect(second.match!.duties).toEqual(["director"]);
    expect(first.match!.motion!.ended?.reason).toBe("obsolete");
    expect(await second.startCode()).toBe("FORBIDDEN");
  });

  test("管理员正在上场时仍然只有选手身份，网页不能作答也不算到场", async () => {
    const { cup, matchId, a } = await setup();
    a.disconnect();
    arena.accounts.set(a.userId!, { admin: true });
    const player = arena.web(a.userId);
    await player.enter(cup, matchId);
    expect(player.match).toMatchObject({
      duties: ["player"],
      clientIssue: "required",
      actions: { start: false, xray: false },
      crew: null,
    });
    expect(player.match!.seats.find(({ id }) => id === player.match!.seatId)!.online).toBe(false);
    expect(await player.startCode()).toBe("FORBIDDEN");
    expect(await player.code("cee.tournament.xray", { on: true })).toBe("FORBIDDEN");
  });
});

describe("赛事裁判记录", () => {
  const logOf = (client: ArenaClient) =>
    client.match!.rulings.map(({ kind, number, note, by }) => [kind, number, note, by]);

  test("作废写下题号、原因与裁的人；是谁裁的只给工作人员看，重启之后仍在", async () => {
    const { cup, matchId, owner, first, second, a } = await playing();
    // 照常开题不写。
    expect(owner.match!.rulings).toEqual([]);
    await second.rule(VOID);
    for (const referee of [first, owner]) await referee.vote(true);
    const entry = {
      kind: "void" as const,
      at: arena.now,
      number: 1,
      note: "题目有误",
      ranking: null,
    };
    const signed = [{ ...entry, by: ["裁判2", "裁判1", "主办方"] }];
    expect(owner.match!.rulings).toEqual(signed);
    expect(a.match!.rulings).toEqual([{ ...entry, by: null }]);
    await arena.restart();
    const back = arena.client(owner.userId);
    await back.enter(cup, matchId);
    expect(back.match!.rulings).toEqual(signed);
  });

  test("没等人到齐就往下走的，写着当时在等谁", async () => {
    const { owner, a, b } = await setup();
    await owner.start();
    b.disconnect();
    await arena.advance(GRACE);
    await owner.rule({ kind: "resume", force: true });
    // 倒数完真的继续了才算。
    expect(owner.match!.rulings).toEqual([]);
    await arena.advance(RESUME);
    const waited = "还在等选手2之1回来";
    expect(logOf(owner)).toEqual([["resume", 1, waited, ["主办方"]]]);
    await owner.rule(VOID);
    await owner.start(true);
    expect(logOf(a).slice(1)).toEqual([
      ["void", 1, "题目有误", null],
      ["start", 2, "「队伍2」现在没有人在场", null],
    ]);
  });

  test("裁定与每一次改判都留着；站点管理员不在名单上，写他的昵称", async () => {
    const { cup, target, owner } = await setup();
    const [first, second] = cup.entrantIds as [string, string];
    await owner.start();
    await owner.rule({ kind: "award", ranking: [[first], [second]], note: "对手弃赛" });
    const admin = arena.client(SITE_ADMIN);
    await admin.send("cee.tournament.matchAward", {
      ...target,
      ranking: [[second], [first]],
      note: "申诉成立",
    });
    expect(logOf(owner)).toEqual([
      ["void", 1, "已裁定赛果", ["主办方"]],
      ["award", null, "对手弃赛", ["主办方"]],
      ["reaward", null, "申诉成立", [`昵称-${SITE_ADMIN}`]],
    ]);
    expect(owner.match!.rulings.at(-1)!.ranking).toEqual([[second], [first]]);
  });
});
