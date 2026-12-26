// ==================== 导出锦标赛的界面故事数据 ====================
// 用真实的赛事服务打完一届比赛，沿途把各种身份看到的画面存成 JSON，供客户端的故事与测试用。
// 契约或玩法一变就重跑：bun --no-env-file run scripts/ExportTournamentStories.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  CEE_TOURNAMENT_CLUES,
  type CEETournamentInfo,
  type CEETournamentMatchDraft,
  type CEETournamentMatchView,
  type CEETournamentNode,
  type CEETournamentRosterEntry,
  type CEETournamentRuling,
  type CEETournamentStage,
  type CEETournamentStageView,
  type CEETournamentWin,
} from "../src/shared/CEETournament";
import {
  CEETournamentArena,
  createArenaData,
  ORGANIZER,
  type ArenaClient,
} from "../test/support/CEETournamentArena";
import { CEE_CAST_IDS, ceeCastFranchiseOf, ceeCastOf } from "../test/support/CEETournamentCast";
import {
  ANY_CREW,
  matchDraft,
  nodeContest,
  tournamentInfo,
} from "../test/support/CEETournamentRecords";
import { ranksOf, seededRandom, seedsOf, stageOf } from "../test/support/CEETournamentSimulator";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const OUTPUT = join(import.meta.dir, "../../Client/src/stories/fixtures/tournament");

const TEAMS = "青空文库 星屑航线 夜行列车 海盐汽水 纸飞机 白夜灯塔 黑猫电台 银河便利店".split(" ");
const MORE_TEAMS = "落樱小队 晴天娃娃 月见团子 第七节课".split(" ");
const PLAYERS =
  "雾切 小满 阿绫 苏打饼 夏目 白露 南风 豆沙包 折纸 北极星 千早 柚子茶 林间 薄荷糖 晚钟 栗子 云雀 七海 山茶 拾光 鲸落 海月 半糖 流萤 初雪 橘子海 青柠 雨宫 惊蛰 星野 松果 长夜".split(
    " "
  );
const FANS =
  "路过的猫 今天也没睡 早八人 咕咕咕 小笼包 晴子 阿柴 远山 泡面大师 十七 木木 白桃".split(" ");

// ---------- 可复现的随机 ----------

const random = seededRandom(20261224);
const chance = (percent: number) => random(100) < percent;
const pick = <T>(items: readonly T[]): T => items[random(items.length)]!;
/** 每人猜题时抢到手的分量，高低错开：队友都一样强的话，数据榜拉不开差距，看不出样子。 */
const talentOf = (player: string) => 1 + ((Math.max(0, PLAYERS.indexOf(player)) * 7) % 5);

// ---------- 记下来的画面 ----------

/** 赛事编号写在故事的地址里，要固定；其余编号按出现次序改短，重跑时差异才小。 */
const known = new Map<string, string>();
const files: Record<string, unknown> = {};
/** 视图里没有非 JSON 的内容，存的时候复制一份，免得后面的变化改到它。 */
const keep = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function write(): void {
  mkdirSync(OUTPUT, { recursive: true });
  const codes = seededRandom(7);
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  for (const [name, content] of Object.entries(files)) {
    const text = JSON.stringify(content)
      .replace(/"code":"([A-Z0-9]{12})"/g, (_, code: string) => {
        if (!known.has(code))
          known.set(code, Array.from({ length: 12 }, () => alphabet[codes(32)]).join(""));
        return `"code":"${known.get(code)!}"`;
      })
      .replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, (id) => {
        if (!known.has(id)) known.set(id, `x${known.size.toString(36)}`);
        return known.get(id)!;
      })
      .replace(/"([A-Z0-9]{8})"/g, (whole, id: string) =>
        known.has(id) ? `"${known.get(id)!}"` : whole
      );
    writeFileSync(join(OUTPUT, `${name}.json`), `${text}\n`);
    console.log(`${name}.json ${(text.length / 1024).toFixed(0)} KB`);
  }
}

// ---------- 赛场 ----------

const answers: number[] = [];
const arena = new CEETournamentArena({
  data: {
    ...createArenaData(() => 0),
    getCharacter: async (id) => ceeCastOf(id),
    chooseRandomCharacter: async () => ceeCastOf(answers.shift() ?? pick(CEE_CAST_IDS)),
  },
  franchiseOf: async (id) => ceeCastFranchiseOf(id),
});
const clients = new Map<string, ArenaClient>();
/** 一个人始终用同一条连接；账号昵称就是他的名字。 */
function person(name: string): ArenaClient {
  const known = clients.get(name);
  if (known) return known;
  const client = arena.client(`account-${name}`);
  arena.accounts.set(client.userId!, { name });
  arena.qqOf(client.userId!);
  clients.set(name, client);
  return client;
}
async function wait(ms: number): Promise<void> {
  await arena.advance(ms);
  for (const client of clients.values()) client.frames.length = 0;
}

interface Plan {
  /** 各方接下来要猜的角色与时刻。 */
  sides: Map<string, Array<{ at: number; characterId: number }>>;
}

/** 一个赛事与替它办赛的人。 */
class Cup {
  id = "";
  private readonly plans = new Map<string, Plan>();
  /** 裁判出题的场次里出过的角色，按对局编号：同一场不能重复。 */
  private readonly picked = new Map<string, Set<number>>();
  constructor(
    readonly owner: ArenaClient,
    /** 各参赛方猜中的本事，百分数；没写的一律五成。 */
    readonly skills = new Map<string, number>()
  ) {}
  get view() {
    return this.owner.tournament!;
  }
  get target() {
    return { tournamentId: this.id };
  }
  get revision() {
    return { ...this.target, revision: this.view.revision };
  }
  stage(id: string): CEETournamentStageView {
    return this.view.stages.find((stage) => stage.id === id)!;
  }
  memberId(label: string): string {
    return this.view.members.find((member) => member.label === label)!.id;
  }

  async open(alias: string, info: Partial<CEETournamentInfo>): Promise<void> {
    const { tournamentId } = await this.owner.send("cee.tournament.create", {
      info: tournamentInfo({ startAt: arena.now, endAt: arena.now + 10 * DAY, ...info }),
    });
    known.set(tournamentId, alias);
    this.id = tournamentId;
    await this.owner.send("cee.tournament.open", this.target);
  }
  async teams(names: readonly string[]): Promise<void> {
    await this.owner.send("cee.tournament.teams", {
      ...this.revision,
      teams: names.map((name) => ({ id: null, name })),
    });
  }
  async enlist(
    rows: Array<{ name: string; grant: Partial<CEETournamentRosterEntry["grant"]> }>
  ): Promise<void> {
    await this.owner.send("cee.tournament.rosterAdd", {
      ...this.target,
      entries: rows.map(({ name, grant }) => ({
        qqNumber: arena.qqOf(person(name).userId!),
        label: name,
        grant: { staff: [], player: false, teamId: null, ...grant },
      })),
    });
  }
  /** 每队两人，按次序分。 */
  async lineups(names: readonly string[]): Promise<void> {
    await this.enlist(
      names.map((name, index) => ({
        name,
        grant: { player: true, teamId: this.view.teams[Math.floor(index / 2)]!.id },
      }))
    );
  }
  async stages(stages: CEETournamentStage[]): Promise<void> {
    await this.owner.send("cee.tournament.stages", { ...this.revision, stages });
  }
  /** 赛制都定了才锁定；锁定之后才能抽签、排对阵、安排赛程里的对局。 */
  async lock(): Promise<void> {
    await this.owner.send("cee.tournament.lock", { ...this.revision, locked: true });
  }
  async tune(target: number): Promise<void> {
    const { rules } = this.view;
    await this.owner.send("cee.tournament.rules", {
      ...this.revision,
      rules: {
        ...rules,
        scoring: { ...rules.scoring, win: { mode: "matchPoint", target, clinch: true } },
        clues: CEE_TOURNAMENT_CLUES.filter((clue) => clue !== "extraTags"),
        settings: { ...rules.settings, startYear: 2006, endYear: 2025, maxAttempts: 8 },
      },
    });
  }

  // ---------- 安排与开打 ----------

  ready(stageId: string): CEETournamentNode[] {
    return this.stage(stageId).nodes.filter((node) => node.status === "ready");
  }
  async arrange(
    nodes: readonly CEETournamentNode[],
    change: (index: number) => Partial<CEETournamentMatchDraft> = () => ({})
  ): Promise<string[]> {
    const { matchIds } = await this.owner.send("cee.tournament.matchCreate", {
      ...this.target,
      matches: nodes.map((node, index) => ({
        match: matchDraft(nodeContest(node.id), {
          title: titleOf(
            node,
            this.view.stages.find((stage) => stage.nodes.some(({ id }) => id === node.id))!
          ),
          startAt: arena.now + index * 30 * MINUTE,
          endAt: arena.now + index * 30 * MINUTE + 6 * HOUR,
          ...change(index),
        }),
        crew: ANY_CREW,
      })),
    });
    return matchIds;
  }
  /** 主办方与双方选手进场；还没到开打时刻的先等到点。 */
  async enter(matchId: string): Promise<void> {
    const entry = this.view.matches.find((match) => match.id === matchId)!;
    if (entry.startAt > arena.now) await wait(entry.startAt - arena.now);
    await this.owner.enter({ id: this.id }, matchId);
    for (const seat of this.owner.match!.seats)
      await person(seat.label).enter({ id: this.id }, matchId);
  }
  /** 想好这一题各方怎么猜：猜中的把答案放在最后，没猜中的用完次数。 */
  private plan(match: CEETournamentMatchView, answer: number): Plan {
    const attempts = match.rules.settings.maxAttempts;
    const sides = new Map(
      match.entrants.map(({ id, name }) => {
        const solves = chance(this.skills.get(name) ?? 50);
        const count = solves ? 2 + random(attempts - 2) : attempts;
        const wrong = new Set<number>();
        while (wrong.size < count - Number(solves)) {
          const characterId = pick(CEE_CAST_IDS);
          if (characterId !== answer) wrong.add(characterId);
        }
        let at = arena.now;
        const guesses = [...wrong, ...(solves ? [answer] : [])].map((characterId) => {
          at += 3_000 + random(9_000);
          return { at, characterId };
        });
        return [id, guesses] as const;
      })
    );
    return { sides };
  }
  async begin(matchId: string): Promise<void> {
    if (this.owner.match!.rules.settings.answerMode === "manual") {
      await wait(4_000);
      const answer = this.nextPick(matchId);
      await this.owner.rule(pickRuling(this.owner, answer));
      this.plans.set(matchId, this.plan(this.owner.match!, answer));
      return;
    }
    // 同一场不会重复出题：挑到出过的，服务端会换一个，这一题安排好的猜中就落空了，所以顺着往后找。
    const used = this.picked.get(matchId) ?? new Set();
    const from = random(CEE_CAST_IDS.length);
    const answer = [...CEE_CAST_IDS.slice(from), ...CEE_CAST_IDS.slice(0, from)].find(
      (id) => !used.has(id)
    )!;
    this.picked.set(matchId, used.add(answer));
    answers.push(answer);
    await wait(4_000);
    if (this.owner.match!.question?.phase !== "guessing") await this.owner.start();
    this.plans.set(matchId, this.plan(this.owner.match!, answer));
  }
  /** 裁判给这一场挑一个没出过的角色。 */
  nextPick(matchId: string): number {
    const used = this.picked.get(matchId) ?? new Set();
    const answer = pick(CEE_CAST_IDS.filter((id) => !used.has(id)));
    this.picked.set(matchId, used.add(answer));
    return answer;
  }
  /** 走到下一次猜测；都猜完了就等限时过去。 */
  async step(matchId: string): Promise<void> {
    const { sides } = this.plans.get(matchId)!;
    const next = [...sides]
      .flatMap(([entrantId, guesses]) => (guesses[0] ? [{ entrantId, ...guesses[0] }] : []))
      .sort((left, right) => left.at - right.at)[0];
    if (!next) return wait(5_000);
    if (next.at > arena.now) await wait(next.at - arena.now);
    sides.get(next.entrantId)!.shift();
    const names = this.owner
      .match!.seats.filter((seat) => seat.entrantId === next.entrantId)
      .flatMap(({ label }) => Array<string>(talentOf(label)).fill(label));
    await person(pick(names)).guessCode(next.characterId, this.owner.number);
  }
  /** 打到分出胜负，或到 `stop` 说停为止；停下之后可以接着打。 */
  async play(
    matchId: string,
    stop: (match: CEETournamentMatchView) => boolean = () => false
  ): Promise<void> {
    if (this.owner.match?.id !== matchId) await this.enter(matchId);
    for (let turn = 0; turn < 5_000; turn += 1) {
      const match = this.owner.match!;
      if (match.result || stop(match)) return;
      if (match.question?.phase === "guessing") await this.step(matchId);
      else if (match.board.betweenGames)
        await this.owner.rule({ kind: "nextGame", game: match.board.game + 1 });
      else await this.begin(matchId);
    }
    throw new Error(`${this.owner.match!.title} 打不完`);
  }
  /** 把一个阶段打完，或打到 `stop` 说停。 */
  async run(stageId: string, stop: () => boolean = () => false): Promise<void> {
    for (;;) {
      const nodes = this.ready(stageId);
      if (nodes.length === 0 || stop()) return;
      for (const matchId of await this.arrange(nodes)) await this.play(matchId);
      await wait(20 * MINUTE);
    }
  }
}

/** 裁判带着选好的角色开下一题。 */
const pickRuling = (client: ArenaClient, characterId: number): CEETournamentRuling => ({
  kind: "start",
  number: client.number + 1,
  force: false,
  characterId,
});

/** 问答中的第几猜之后停下。 */
const midQuestion =
  (game: number, number: number, guesses: number) => (match: CEETournamentMatchView) =>
    match.board.game >= game &&
    match.question?.phase === "guessing" &&
    match.board.questions >= number &&
    match.question.guesses.length >= guesses;
const inOvertime = (match: CEETournamentMatchView) =>
  match.board.phase === "overtime" &&
  match.question?.phase === "guessing" &&
  match.board.rows.some((row) => (row.extra ?? 0) > 0);
const settled = (match: CEETournamentMatchView) => match.question?.phase === "settled";

const KNOCKOUT_TITLES: Record<number, string> = { 1: "决赛", 2: "半决赛", 4: "四分之一决赛" };
/** 主办方没改名时对局叫什么。与客户端的 `nodeTitle` 一致，客户端有测试对着故事数据核对。 */
function titleOf(node: CEETournamentNode, { format, nodes }: CEETournamentStageView): string {
  const lane = nodes.filter((other) => other.lane === node.lane);
  const last = Math.max(...lane.map(({ round }) => round));
  const double = format.kind === "double";
  const crowning = (double || format.kind === "single") && format.until === 1;
  const round = () => {
    const { round } = node;
    if (node.lane === "third") return "季军赛";
    if (node.lane === "final") {
      if (round > 1) return "重置决赛";
      return crowning ? (double ? "总决赛" : "决赛") : "定名次";
    }
    if (double) {
      const name = node.lane === "upper" ? "胜者组" : "败者组";
      return crowning && last > 1 && round === last ? `${name}决赛` : `${name}第 ${round} 轮`;
    }
    const ahead = last - round + Number(nodes.some((other) => other.lane === "final"));
    const named = node.lane === "upper" && crowning && format.size === 2;
    return (named && KNOCKOUT_TITLES[2 ** ahead]) || `第 ${round} 轮`;
  };
  const siblings = lane.filter((other) => other.round === node.round && other.status !== "bye");
  if (siblings.length < 2) return round();
  return `${round()}第 ${siblings.findIndex(({ id }) => id === node.id) + 1} 场`;
}

arena.accounts.set(ORGANIZER, { builder: true, name: "雪见" });
const organizer = arena.client(ORGANIZER);
clients.set("雪见", organizer);

// ==================== 主角：一届从报名打到决出冠军的比赛 ====================

const cup = new Cup(
  organizer,
  new Map(
    [...TEAMS, ...MORE_TEAMS, ...PLAYERS].map(
      (name, index) => [name, 85 - (index % 8) * 5] as const
    )
  )
);
const matches: Record<string, unknown> = {};
const cupViews: Record<string, unknown> = {};
const panels: Record<string, unknown> = {};
/** 主角赛事里打完的各场数据，按对局编号。 */
const sheets: Record<string, unknown> = {};
const snapshot = (name: string) => {
  cupViews[name] = { now: arena.now, view: keep(cup.view), self: keep(organizer.self) };
};
const scene = (name: string, client: ArenaClient) => {
  matches[name] = { now: arena.now, view: keep(client.match) };
};

/** 站点管理员建的赛事一开始就是官方的。 */
async function officially(owner: ArenaClient, open: () => Promise<void>): Promise<void> {
  const account = arena.accounts.get(owner.userId!);
  arena.accounts.set(owner.userId!, { ...account, admin: true });
  await open();
  arena.accounts.set(owner.userId!, account!);
}
async function signup(): Promise<void> {
  await officially(organizer, () =>
    cup.open("7KQ2MXWA", {
      title: "冬日猜角色大师赛",
      notice:
        "两个小组同时打瑞士轮，各取前四名进双败淘汰赛；另外还有一场八人混战的个人赛，欢迎一起来玩。\n\n比赛当天请提前十五分钟进场，迟到超过十分钟按弃赛处理。选手必须用 BakaGame 客户端作答，观赛不限。",
      startAt: arena.now + 3 * DAY,
      endAt: arena.now + 12 * DAY,
      registration: { mode: "open", until: arena.now + 2 * DAY, approval: true },
    })
  );
  await cup.tune(9);
  await cup.teams(TEAMS);
  await cup.lineups(PLAYERS.slice(0, 16));
  await cup.enlist([
    { name: "沈砚", grant: { staff: ["admin", "referee"] } },
    { name: "小岚", grant: { staff: ["referee"] } },
    { name: "周末", grant: { staff: ["referee"] } },
    { name: "阿树", grant: { staff: ["director"] } },
  ]);
  arena.unregistered.add(arena.qqOf("account-迟来的人"));
  await cup.enlist([{ name: "迟来的人", grant: { player: true } }]);
  for (const [name, teamWish] of [
    ["松果", "青空文库"],
    ["长夜", null],
    ["惊蛰", "想和松果一队"],
  ] as const) {
    await person(name).send("cee.tournament.open", cup.target);
    await person(name).send("cee.tournament.apply", { ...cup.target, label: name, teamWish });
  }
  await organizer.send("cee.tournament.inviteCreate", {
    ...cup.target,
    count: 3,
    grant: { staff: [], player: true, teamId: null },
  });
  await organizer.send("cee.tournament.inviteCreate", {
    ...cup.target,
    count: 1,
    grant: { staff: ["referee"], player: false, teamId: null },
  });
  const teamIds = cup.view.teams.map((team) => team.id);
  const { rules } = cup.view;
  const solo = PLAYERS.slice(0, 8).map((name) => cup.memberId(name));
  await cup.stages([
    stageOf(
      "a",
      "swiss",
      [seedsOf(teamIds.filter((_, index) => index % 4 === 0 || index % 4 === 3))],
      { wins: 1, losses: 1, bestOf: 1, deciderBestOf: 3 },
      { name: "小组赛 A" }
    ),
    stageOf(
      "b",
      "swiss",
      [seedsOf(teamIds.filter((_, index) => index % 4 === 1 || index % 4 === 2))],
      { wins: 1, losses: 1, bestOf: 1, deciderBestOf: 3 },
      { name: "小组赛 B" }
    ),
    stageOf(
      "p",
      "double",
      [ranksOf("a", 1, 2, 3, 4), ranksOf("b", 1, 2, 3, 4)],
      { bestOf: 3, finalBestOf: 5, resetFinal: false },
      {
        name: "淘汰赛",
        rules: {
          scoring: { ...rules.scoring, win: { mode: "matchPoint", target: 12, clinch: true } },
        },
      }
    ),
    stageOf(
      "s",
      "single",
      [seedsOf(solo)],
      { size: 4, keep: 2, bestOf: 1, finalBestOf: 1 },
      {
        name: "个人混战赛",
        unit: "solo",
        // 娱乐性质的一场，作答边打边给观众看。
        rules: {
          scoring: { ...rules.scoring, win: { mode: "questions", count: 6 }, bans: null },
          flow: { ...rules.flow, spectate: "live" },
        },
      }
    ),
  ]);
  snapshot("signup");
}

async function predictions(): Promise<void> {
  await organizer.send("cee.tournament.predictionCreate", {
    ...cup.target,
    specs: [
      { kind: "champion", stageId: "p" },
      {
        kind: "totalTop",
        metric: "rating",
        memberIds: PLAYERS.slice(0, 6).map((name) => cup.memberId(name)),
      },
      { kind: "totalLine", metric: "hits", memberId: cup.memberId("雾切"), line: 24.5 },
      {
        kind: "custom",
        title: "总决赛会不会打满五局",
        options: ["会", "不会"],
        closeAt: arena.now + 8 * DAY,
      },
    ],
  });
}
/** 观众们照着场上的强弱下注，偶尔押冷门。 */
async function betting(ids: readonly string[], from: Cup = cup): Promise<void> {
  for (const [index, name] of FANS.entries()) {
    const fan = person(name);
    await fan.send("cee.tournament.open", from.target);
    await fan.send("cee.tournament.panel", { panel: "predictions" });
    await fan.attempt("cee.tournament.claim", from.target);
    for (const id of ids) {
      const prediction = fan.predictions!.predictions.find((entry) => entry.id === id);
      if (prediction?.status !== "open") continue;
      // 谁会赢一定押：押过的样子要有得看。
      if (!["pickem", "winner"].includes(prediction.spec.kind) && chance(25)) continue;
      const options = prediction.options.map((option) => option.id);
      if (prediction.spec.kind === "pickem") {
        const { cut, perfect, winless } = prediction.spec;
        // 强的更受看好，但人人的名单都差一点。
        const names = new Map(from.view.members.map(({ id, label }) => [id, label]));
        const strength = (option: string) => from.skills.get(names.get(option)!) ?? 0;
        options.sort((left, right) => strength(right) - strength(left));
        const order = [...options.slice(index % 3), ...options.slice(0, index % 3)];
        await fan.attempt("cee.tournament.pick", {
          ...from.target,
          predictionId: id,
          picks: {
            perfect: order.slice(0, perfect),
            advance: order.slice(perfect, cut),
            winless: order.slice(order.length - winless),
          },
        });
        continue;
      }
      await fan.attempt("cee.tournament.bet", {
        ...from.target,
        predictionId: id,
        option: chance(60) ? options[0]! : pick(options),
        stake: 20 * (1 + random(8)),
      });
    }
  }
  await wait(2_000);
}
const latest = async (count: number) => {
  await organizer.send("cee.tournament.panel", { panel: "predictions" });
  return organizer.predictions!.predictions.slice(-count).map(({ id }) => id);
};
/** 数据与捡钱两页：一位下过注的观众看到的，外加管理员那边的预测列表。 */
async function panel(name: string, from: Cup = cup): Promise<void> {
  const fan = person(FANS[0]!);
  await fan.send("cee.tournament.open", from.target);
  await fan.send("cee.tournament.panel", { panel: "stats" });
  const stats = keep(fan.stats);
  await fan.send("cee.tournament.panel", { panel: "predictions" });
  await wait(2_000);
  panels[name] = {
    now: arena.now,
    stats,
    predictions: keep(fan.predictions),
    wallet: keep(fan.wallet),
  };
}

async function groups(): Promise<void> {
  await cup.lock();
  await predictions();
  await betting(await latest(4));
  await wait(3 * DAY);
  await cup.run("s", () => cup.ready("s").length === 1);
  const [brawl] = await cup.arrange(cup.ready("s"));
  await cup.play(brawl!, midQuestion(1, 3, 9));
  const viewer = person("路过的猫");
  await viewer.enter({ id: cup.id }, brawl!);
  scene("brawl", viewer);
  await cup.play(brawl!, settled);
  scene("brawlReferee", organizer);
  await cup.play(brawl!);
  scene("brawlFinished", viewer);
  for (const stageId of ["a", "b"]) {
    const ids = await cup.arrange(cup.ready(stageId));
    if (stageId === "a") for (const id of ids) await cup.play(id);
    else {
      await cup.play(ids[0]!);
      await cup.enter(ids[1]!);
      await viewer.enter({ id: cup.id }, ids[1]!);
      scene("before", viewer);
      scene("beforeReferee", organizer);
      await cup.play(ids[1]!, midQuestion(1, 2, 7));
      snapshot("groups");
      await cup.play(ids[1]!);
    }
  }
}

/** 双败打到胜者组决赛：同一场里依次取各种身份与各种局面。 */
async function playoffs(): Promise<void> {
  const upper = () => cup.ready("p").filter((node) => node.lane === "upper");
  const lower = () => cup.ready("p").filter((node) => node.lane === "lower");
  for (const nodes of [upper, lower, upper, lower]) {
    if (
      nodes().some(
        (node) =>
          cup
            .stage("p")
            .nodes.filter((other) => other.lane === "upper" && other.round === node.round)
            .length === 1
      )
    )
      break;
    for (const id of await cup.arrange(nodes())) {
      await cup.play(id, inOvertime);
      if (!cup.owner.match!.result && !matches.overtime) {
        await person("路过的猫").enter({ id: cup.id }, id);
        scene("overtime", person("路过的猫"));
      }
      await cup.play(id);
    }
  }
  await organizer.send("cee.tournament.matchCreate", {
    ...cup.target,
    matches: [
      {
        match: matchDraft(
          {
            mode: "exhibition",
            stageId: "p",
            sides: [
              { name: "裁判席", memberIds: [cup.memberId("沈砚"), cup.memberId("小岚")] },
              { name: "解说席", memberIds: [cup.memberId("周末"), cup.memberId("阿树")] },
            ],
          },
          {
            title: "谢幕赛",
            startAt: arena.now + 5 * HOUR,
            endAt: arena.now + 30 * HOUR,
          }
        ),
        crew: ANY_CREW,
      },
    ],
  });
  const final = cup.ready("p").find((node) => node.lane === "upper")!;
  // 这一场单独改了赛点，赛制说明里要另列。
  const { scoring } = cup.stage("p").rules;
  const [matchId] = await cup.arrange([final], () => ({
    rules: { scoring: { ...scoring!, win: { mode: "matchPoint", target: 15, clinch: true } } },
  }));
  const [left, right] = final.slots.map((slot) => slot.entrantId!);
  const star = cup.view.players.find((player) => player.teamId === left)!;
  await organizer.send("cee.tournament.predictionCreate", {
    ...cup.target,
    specs: [
      { kind: "winner", matchId: matchId! },
      { kind: "score", matchId: matchId!, margin: 6 },
      { kind: "questions", matchId: matchId!, line: 15.5 },
      { kind: "statLine", matchId: matchId!, metric: "hits", memberId: star.id, line: 5.5 },
      {
        kind: "statTop",
        matchId: matchId!,
        metric: "rating",
        memberIds: cup.view.players
          .filter((player) => player.teamId === left || player.teamId === right)
          .map((player) => player.id),
      },
    ],
  });
  await betting(await latest(5));
  await panel("betting");
  await wait(20 * MINUTE);

  const viewer = person("路过的猫");
  const [referee, second, director] = [person("小岚"), person("周末"), person("阿树")];
  await cup.play(matchId!, midQuestion(1, 2, 8));
  for (const client of [viewer, director]) await client.enter({ id: cup.id }, matchId!);
  const player = person(star.label);
  scene("hidden", viewer);
  scene("player", player);
  scene("director", director);
  await director.send("cee.tournament.xray", { on: true });
  scene("xray", viewer);
  await director.send("cee.tournament.xray", { on: false });
  scene(
    "web",
    await (async () => {
      // 同一位选手改在网页里打开：只看得到比分。
      const web = arena.web(player.userId);
      await web.enter({ id: cup.id }, matchId!);
      return web;
    })()
  );
  await player.enter({ id: cup.id }, matchId!);
  await cup.play(matchId!, settled);
  scene("settled", viewer);
  await cup.play(matchId!, (match) => match.board.betweenGames);
  scene("betweenGames", viewer);
  await cup.play(matchId!, midQuestion(2, 4, 6));
  scene("live", viewer);
  scene("referee", organizer);
  for (const client of [referee, second]) await client.enter({ id: cup.id }, matchId!);
  await referee.rule({
    kind: "void",
    number: referee.number,
    note: "题目里的角色有两个名字，不公平",
  });
  scene("motion", second);
  scene("motionAuthor", referee);
  await second.vote(false);
  scene("motionRejected", referee);
  for (const client of [referee, second]) await client.send("cee.tournament.matchClose", {});
  // 掉线的得是还在答题的一方，比赛才会停下来等。
  const { entrants, seats } = organizer.match!;
  const playing = entrants.find((entrant) => entrant.status === "playing")!.id;
  const absent = seats.find((seat) => seat.entrantId === playing)!.label;
  person(absent).disconnect();
  await wait(6_000);
  scene("paused", viewer);
  scene("pausedReferee", organizer);
  // 没等人回来就接着打，再作废一题：打完的那一张里才有裁判记录。
  await organizer.rule({ kind: "resume", force: true });
  await wait(4_000);
  clients.delete(absent);
  await person(absent).enter({ id: cup.id }, matchId!);
  await wait(3_000);
  await organizer.rule({
    kind: "void",
    number: organizer.number,
    note: "题目里的角色有两个名字，不公平",
  });
  await cup.play(matchId!, midQuestion(2, 5, 5));
  snapshot("playoffs");
  await panel("playoffs");
  await lobby();
  // 第一局输的那方追回来，打满三局：分局看数据的画面要有得选。
  const { board, entrants: rivals } = organizer.match!;
  for (const { id, name } of rivals)
    cup.skills.set(name, board.rows.find((row) => row.entrantId === id)!.wins ? 15 : 95);
  await cup.play(matchId!, (match) => match.board.game === 3);
  cup.skills.clear();
  await cup.play(matchId!);
  scene("finished", viewer);
  await cup.run("p");
  await cup.play(cup.view.matches.find(({ exhibition }) => exhibition)!.id);
  await organizer.send("cee.tournament.predictionAnswer", {
    ...cup.target,
    predictionId: organizer.predictions!.predictions.find(({ spec }) => spec.kind === "custom")!.id,
    answer: { winners: ["1"], note: null },
  });
  await wait(2_000);
  snapshot("finished");
  await panel("finished");
  for (const { id, begun, result } of cup.view.matches) {
    if (!begun || !result) continue;
    const { stats } = await viewer.send("cee.tournament.matchStats", {
      ...cup.target,
      matchId: id,
    });
    sheets[id] = keep(stats);
  }
}

// ==================== 其他赛制：只取赛事页 ====================

const formats: Record<string, unknown> = {};
const format = (name: string, other: Cup) => {
  formats[name] = { now: arena.now, view: keep(other.view), self: keep(other.owner.self) };
};
/** 十六人瑞士轮，三胜晋级三负淘汰，打到第四轮。 */
async function major(): Promise<Cup> {
  // 种子越靠前越强：观众照着强弱挑，名单大半能中，才看得到硬币升级。
  const skills = new Map(PLAYERS.slice(0, 16).map((name, index) => [name, 90 - index * 5]));
  const other = new Cup(organizer, skills);
  await other.open("MAJ2R8KX", {
    title: "单人瑞士轮大赛",
    registration: { mode: "invite", until: null, approval: false },
  });
  await other.tune(3);
  await other.enlist(PLAYERS.slice(0, 16).map((name) => ({ name, grant: { player: true } })));
  const ids = PLAYERS.slice(0, 16).map((name) => other.memberId(name));
  await other.stages([
    stageOf(
      "m",
      "swiss",
      [seedsOf(ids)],
      { bestOf: 1, deciderBestOf: 3 },
      { name: "瑞士轮", unit: "solo" }
    ),
    stageOf(
      "f",
      "single",
      [ranksOf("m", 1, 2, 3, 4, 5, 6, 7, 8)],
      { thirdPlace: true },
      { name: "八强", unit: "solo" }
    ),
  ]);
  await other.lock();
  await organizer.send("cee.tournament.pickem", {
    ...other.target,
    revision: other.view.revision,
    pickem: {
      tiers: [1, 2],
      stages: [
        { stageId: "m", cut: 8, perfect: 2, winless: 2, pass: 5 },
        { stageId: "f", cut: 4, perfect: 0, winless: 0, pass: 2 },
      ],
    },
  });
  await betting(await latest(2), other);
  await panel("pickemOpen", other);
  for (let round = 1; round <= 3; round += 1)
    for (const id of await other.arrange(other.ready("m"))) await other.play(id);
  const ids4 = await other.arrange(other.ready("m"));
  await other.play(ids4[0]!);
  await other.play(ids4[1]!, midQuestion(1, 1, 3));
  format("major", other);
  await panel("pickem", other);
  return other;
}
/** 接着把这一届打完：瑞士轮有了结果、八强正好能挑时取一张，决出冠军再取一张。 */
async function crowned(other: Cup): Promise<void> {
  await organizer.send("cee.tournament.open", other.target);
  // 隔了好些天才回来接着打：打到一半的延一延，没开过的删掉重排。
  for (const { id, begun, status } of other.view.matches) {
    const target = { ...other.target, matchId: id };
    if (!begun) await organizer.send("cee.tournament.matchRemove", target);
    else if (status !== "done") {
      await organizer.send("cee.tournament.matchExtend", { ...target, endAt: arena.now + DAY });
      await other.play(id);
    }
  }
  await other.run("m");
  await betting(await latest(1), other);
  await panel("pickemPassed", other);
  await other.run("f");
  await panel("pickemFinished", other);
}
/** 抽签分三组打循环赛，各组前二进决赛圈：抽到一半时取一张，抽完再取一张，打一轮再取一张。 */
async function drawing(): Promise<void> {
  const other = new Cup(organizer, cup.skills);
  await other.open("DRAW5678", {
    title: "春季分组抽签赛",
    registration: { mode: "closed", until: null, approval: false },
  });
  await other.tune(3);
  const names = [...TEAMS, ...MORE_TEAMS];
  await other.teams(names);
  await other.lineups(PLAYERS.slice(0, 24));
  const ids = other.view.teams.map((team) => team.id);
  const league = { size: 2, legs: 1, bestOf: 1, points: [3, 0] } as const;
  const group = (id: string, name: string, first: number) =>
    stageOf(
      id,
      "league",
      [ranksOf("d", first, first + 1, first + 2, first + 3)],
      { ...league, points: [3, 0] },
      { name }
    );
  await other.stages([
    stageOf("d", "split", [seedsOf(ids)], { groups: 3 }, { name: "分组抽签", pairing: "draw" }),
    group("a", "小组赛 A", 1),
    group("b", "小组赛 B", 5),
    group("c", "小组赛 C", 9),
    stageOf(
      "f",
      "single",
      [ranksOf("a", 1, 2), ranksOf("b", 1, 2), ranksOf("c", 1, 2)],
      { thirdPlace: true },
      { name: "决赛圈" }
    ),
  ]);
  await other.lock();
  const round = { ...other.target, stageId: "d", round: "p1" };
  await organizer.send("cee.tournament.drawPlan", {
    ...round,
    live: { at: arena.now + 10 * MINUTE, reveal: "manual" },
  });
  format("drawPlanned", other);
  await wait(10 * MINUTE);
  for (let revealed = 0; revealed < 12; revealed += 1) {
    if (revealed === 5) format("drawing", other);
    await organizer.send("cee.tournament.drawReveal", { ...round, revealed });
  }
  format("drawn", other);
  for (const stageId of ["a", "b", "c"]) {
    const ids = await other.arrange(other.ready(stageId));
    for (const id of ids.slice(0, stageId === "c" ? 3 : ids.length)) await other.play(id);
  }
  format("league", other);
}
/** 十六人混战双败：每场四人留二，其余掉进败者组。 */
async function brawls(): Promise<void> {
  const other = new Cup(organizer, cup.skills);
  await other.open("FFA4KEEP", { title: "十六人大乱斗" });
  await other.tune(3);
  await other.enlist(PLAYERS.slice(0, 16).map((name) => ({ name, grant: { player: true } })));
  const ids = PLAYERS.slice(0, 16).map((name) => other.memberId(name));
  await other.stages([
    stageOf(
      "x",
      "double",
      [seedsOf(ids)],
      { size: 4, keep: 2 },
      { name: "混战双败", unit: "solo" }
    ),
  ]);
  await other.lock();
  const { rules } = other.view;
  await other.owner.send("cee.tournament.rules", {
    ...other.revision,
    rules: {
      ...rules,
      scoring: { ...rules.scoring, win: { mode: "clock", minutes: 8 } },
      flow: { ...rules.flow, spectate: "live" },
    },
  });
  for (let round = 0; round < 3; round += 1) {
    const nodes = other.ready("x");
    if (nodes.length === 0) break;
    for (const id of await other.arrange(nodes)) {
      if (!matches.clock) {
        await other.play(id, midQuestion(1, 4, 8));
        await person("路过的猫").enter({ id: other.id }, id);
        scene("clock", person("路过的猫"));
      }
      await other.play(id);
    }
  }
  format("brawls", other);
}

/** 六人单循环，抽签定签位，另一组按种子排：约好了与抽到一半各取一张。 */
async function places(): Promise<void> {
  const other = new Cup(organizer, cup.skills);
  await other.open("LEAGUEDR", {
    title: "冬夜循环赛",
    registration: { mode: "closed", until: null, approval: false },
  });
  await other.tune(3);
  await other.enlist(PLAYERS.slice(0, 6).map((name) => ({ name, grant: { player: true } })));
  const ids = PLAYERS.slice(0, 6).map((name) => other.memberId(name));
  await other.stages([
    stageOf(
      "g",
      "league",
      [seedsOf(ids)],
      { size: 2, legs: 1, bestOf: 1, points: [3, 0] },
      { name: "单循环", unit: "solo", pairing: "draw" }
    ),
    stageOf(
      "f",
      "single",
      [ranksOf("g", 1, 2)],
      { bestOf: 3, finalBestOf: 3 },
      { name: "决赛", unit: "solo" }
    ),
  ]);
  await other.lock();
  const round = { ...other.target, stageId: "g", round: "g1" };
  await organizer.send("cee.tournament.drawPlan", {
    ...round,
    live: { at: arena.now + 10 * MINUTE, reveal: "manual" },
  });
  format("placesPlanned", other);
  await wait(10 * MINUTE);
  for (let revealed = 0; revealed < 3; revealed += 1)
    await organizer.send("cee.tournament.drawReveal", { ...round, revealed });
  format("placesDrawing", other);
}

/** 九队三方混战，对阵由主办方排、一部分阶段由裁判出题：排之前、第一阶段打完各取一张。 */
async function handmade(): Promise<void> {
  const other = new Cup(organizer, cup.skills);
  await other.open("HAND9SET", {
    title: "九队大师杯",
    registration: { mode: "invite", until: null, approval: false },
  });
  await other.tune(9);
  await other.teams([...TEAMS, MORE_TEAMS[0]!]);
  await other.lineups(PLAYERS.slice(0, 18));
  await other.enlist([{ name: "沈砚", grant: { staff: ["referee"] } }]);
  const ids = other.view.teams.map((team) => team.id);
  const { scoring, settings } = other.view.rules;
  const picking = { settings: { ...settings, answerMode: "manual" as const } };
  await other.stages([
    stageOf(
      "o",
      "single",
      [seedsOf(ids)],
      { size: 3, keep: 1, until: 3 },
      { name: "第一阶段", pairing: "manual" }
    ),
    stageOf(
      "w",
      "single",
      [ranksOf("o", 1, 2, 3)],
      { size: 3, keep: 1 },
      { name: "第二阶段·胜者组", rules: picking }
    ),
    stageOf(
      "l",
      "single",
      [ranksOf("o", 4, 5, 6, 7, 8, 9)],
      { until: 3, bestOf: 3 },
      { name: "第二阶段·0-1", pairing: "manual" }
    ),
    stageOf(
      "t",
      "single",
      [ranksOf("w", 2, 3), ranksOf("l", 1, 2, 3)],
      { size: 3, keep: 1, until: 2, bestOf: 3 },
      { name: "第三阶段·1-1", pairing: "manual", rules: picking }
    ),
    stageOf(
      "f",
      "single",
      [{ ...ranksOf("w", 1), headStart: 10 }, ranksOf("t", 1, 2)],
      { size: 3, keep: 1 },
      {
        name: "决赛",
        rules: {
          ...picking,
          scoring: { ...scoring, win: { mode: "matchPoint", target: 30, clinch: true } },
        },
      }
    ),
  ]);
  await other.lock();
  format("unplaced", other);
  await organizer.send("cee.tournament.drawPlace", {
    ...other.target,
    stageId: "o",
    round: "u1",
    groups: [
      [1, 5, 7],
      [0, 4, 8],
      [2, 3, 6],
    ].map((heat) => heat.map((index) => ids[index]!)),
  });
  for (const id of await other.arrange(other.ready("o"))) await other.play(id);
  const [heat] = (await other.arrange(other.ready("w"))) as [string];
  await other.play(heat, (match) => settled(match) && match.board.questions >= 2);
  scene("picking", organizer);
  const second = person("沈砚");
  await second.enter({ id: other.id }, heat);
  await organizer.rule(pickRuling(organizer, other.nextPick(heat)));
  scene("pickMotion", second);
  await second.vote(false);
  format("placed", other);
}

// ==================== 回放 ====================

const replayed: Record<string, unknown> = {};
/** 打完的一场连同每一题的经过。 */
async function record(name: string, from: Cup, matchId: string): Promise<void> {
  const visitor = person("路过的猫");
  const target = { ...from.target, matchId };
  const log = await visitor.send("cee.tournament.matchLog", target);
  const questions = [];
  for (const { number } of log.questions)
    questions.push(await visitor.send("cee.tournament.matchQuestion", { ...target, number }));
  replayed[name] = { log: keep(log), questions: keep(questions) };
}

/** 一场三局两胜，中途有人掉线、有一题作废、有一次到时没猜；一场按总计时分先后的混战。 */
async function replays(): Promise<void> {
  const settings = { maxAttempts: 5, timeLimit: 30 };
  const change = async (from: Cup, win: CEETournamentWin) => {
    const { rules } = from.view;
    await from.owner.send("cee.tournament.rules", {
      ...from.revision,
      rules: {
        ...rules,
        scoring: { ...rules.scoring, win, overtime: { mode: "race", target: 2 } },
        settings: { ...rules.settings, ...settings },
      },
    });
  };
  const skills = new Map([
    [TEAMS[0]!, 85],
    [TEAMS[1]!, 55],
    ...PLAYERS.slice(0, 4).map((name, index) => [name, 80 - index * 15] as const),
  ]);
  const duel = new Cup(organizer, skills);
  await duel.open("REP2AY3W", { title: "两队表演夜" });
  await duel.teams(TEAMS.slice(0, 2));
  await duel.lineups(PLAYERS.slice(0, 4));
  await duel.tune(6);
  await change(duel, { mode: "matchPoint", target: 5, clinch: false });
  await duel.stages([
    stageOf(
      "f",
      "single",
      [seedsOf(duel.view.teams.map(({ id }) => id))],
      { bestOf: 3, finalBestOf: 3 },
      { name: "决赛" }
    ),
  ]);
  await duel.lock();
  const [final] = (await duel.arrange(duel.ready("f"), () => ({ title: "决胜之夜" }))) as [string];
  const during = (number: number, guesses: number) => (match: CEETournamentMatchView) =>
    match.question?.number === number &&
    match.question.phase === "guessing" &&
    match.question.guesses.length >= guesses;
  await duel.play(final, during(1, 3));
  const { entrants, seats } = organizer.match!;
  const playing = entrants.find(({ status }) => status === "playing")!.id;
  const absent = seats.find(({ entrantId }) => entrantId === playing)!.label;
  person(absent).disconnect();
  await wait(9_000);
  await organizer.rule({ kind: "resume", force: true });
  await wait(4_000);
  clients.delete(absent);
  await person(absent).enter({ id: duel.id }, final);
  await duel.play(final, during(2, 2));
  await wait(31_000);
  await duel.play(final, during(3, 2));
  await wait(3_000);
  await organizer.rule({ kind: "void", number: 3, note: "角色资料有误" });
  await duel.play(final);
  await record("duel", duel, final);

  const brawl = new Cup(organizer, skills);
  await brawl.open("REP2AY4B", { title: "四人混战夜" });
  await brawl.tune(3);
  await brawl.enlist(PLAYERS.slice(0, 4).map((name) => ({ name, grant: { player: true } })));
  await change(brawl, { mode: "clock", minutes: 2 });
  await brawl.stages([
    stageOf(
      "x",
      "single",
      [seedsOf(PLAYERS.slice(0, 4).map((name) => brawl.memberId(name)))],
      { size: 4, keep: 1 },
      { name: "混战", unit: "solo" }
    ),
  ]);
  await brawl.lock();
  const [heat] = (await brawl.arrange(brawl.ready("x"), () => ({ title: "四人混战" }))) as [string];
  await brawl.play(heat);
  await record("brawl", brawl, heat);
}

// ==================== 大厅 ====================

async function lobby(): Promise<void> {
  // 主办方与选手都在场上，另请一位主办方和一批选手，免得把他们拉走。
  const host = person("阿远");
  arena.accounts.set(host.userId!, { builder: true, name: "阿远" });
  const upcoming = new Cup(host);
  await officially(host, () =>
    upcoming.open("SPR7NG27", {
      title: "高校联赛 华东赛区",
      startAt: arena.now + 6 * DAY,
      endAt: arena.now + 20 * DAY,
      registration: { mode: "invite", until: arena.now + 5 * DAY, approval: false },
    })
  );
  const friendly = new Cup(host);
  await friendly.open("NEWB3E42", {
    title: "新手友谊赛 第三期",
    startAt: arena.now + 2 * DAY,
    endAt: arena.now + 3 * DAY,
  });
  const quick = async (alias: string, title: string, names: readonly string[]) => {
    const other = new Cup(host, cup.skills);
    await other.open(alias, { title, endAt: arena.now + 2 * DAY });
    await other.tune(3);
    await other.teams(names);
    await other.lineups(names.flatMap((team) => [`${team}甲`, `${team}乙`]));
    await other.stages([
      stageOf(
        "k",
        "single",
        [seedsOf(other.view.teams.map((team) => team.id))],
        { bestOf: 1, finalBestOf: 1 },
        { name: "淘汰赛" }
      ),
    ]);
    await other.lock();
    await other.run("k");
  };
  await quick("WEEK2345", "周末快闪赛 十二月第二场", TEAMS.slice(0, 4));
  await quick("WEEK2346", "周末快闪赛 十二月第三场", TEAMS.slice(4, 8));
  const visitor = person("松果");
  arena.accounts.set(visitor.userId!, { name: "松果", builder: true });
  await visitor.send("cee.tournament.lobbyOpen", {});
  await wait(2_000);
  files.lobby = {
    now: arena.now,
    lobby: keep(visitor.lobby),
    archive: await visitor.send("cee.tournament.archive", { official: false, before: null }),
  };
}

await signup();
await groups();
await playoffs();
const swiss = await major();
await drawing();
await brawls();
await replays();
await places();
await handmade();
await crowned(swiss);
files.cup = cupViews;
files.formats = formats;
files.matches = matches;
files.panels = panels;
files.replays = replayed;
files.sheets = sheets;
write();
const errors = arena.takeErrors();
if (errors.length > 0) console.warn(`过程中的警告：${errors.join("；")}`);
