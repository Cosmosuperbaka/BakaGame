import {
  ABSTAIN_TARGET_ID,
  FAKER_REMOVAL_REASON_TEXT,
  FAKER_ROLE_LABELS,
  FAKER_WINNER_LABELS,
} from "@bakagame/shared/values";
import type {
  GameRecordDetail,
  RecordedGameKind,
  RoundWinner,
  WhoIsFakerRole,
} from "@bakagame/shared";

/**
 * 把一局的记录翻译成「对局笔录」要显示的内容。
 *
 * 回合摘要与事件在协议里没有固定形状（三款游戏各写各的，旧记录还缺字段），只在本文件里窄化；
 * 组件拿到的全是能直接念出来的话。每个字段各自兜底：一处读不出来只影响那一处，整局照样打得开。
 */

// ==================== 视图模型 ====================

export interface StandingView {
  key: string;
  /** 并列的人名次相同。 */
  rank: number;
  name: string;
  score: number;
  /** 得分条的长度，0 到 1，按最高分归一；零分与负分是空条。 */
  share: number;
}

export type StandingsView =
  | { kind: "none" }
  | { kind: "solo"; name: string; score: number }
  | { kind: "scoreless"; names: string[] }
  | { kind: "ranked"; rows: StandingView[] };

export interface GainView {
  key: string;
  name: string;
  score: number;
}

export interface IdentityView {
  role: WhoIsFakerRole;
  label: string;
  word: string | null;
  names: string[];
}

/** 一次猜测的结果。`first` 是这一回合第一个猜中的人，`close` 是猜到了同一部作品里的别的角色。 */
export type GuessOutcome = "first" | "correct" | "close" | "wrong" | "timeout" | "gaveUp";

export interface StrikeView {
  actor: string;
  role: string | null;
  target: string;
  /** 平民动刀，出局的是他自己。 */
  backfired: boolean;
}

export type EntryContent =
  /** 单人局不写名字，`name` 为空。 */
  | { kind: "guess"; name: string | null; answer: string | null; outcome: GuessOutcome }
  | { kind: "speech"; name: string; note: string | null; text: string | null }
  | {
      kind: "vote";
      title: string;
      ballots: Array<{ target: string; voters: string[] }>;
      abstained: string[];
      out: string[];
      /** 没有人出局时的说法。 */
      verdict: string;
    }
  | { kind: "night"; strikes: StrikeView[]; idle: string[]; out: string[] }
  | { kind: "blankGuess"; name: string; words: string[]; success: boolean | null }
  | { kind: "removal"; name: string; reason: string };

export type EntryView = EntryContent & {
  key: number;
  /** 距回合开始多少毫秒；记录的时刻不可信时为空，只空出时间，内容照写。 */
  offset: number | null;
};

export interface ChapterView {
  key: string;
  /** 「第 1 天」「第 1 夜」；不分昼夜的游戏为空。 */
  title: string | null;
  night: boolean;
  entries: EntryView[];
}

export interface RoundView {
  key: string;
  number: number;
  /** 歌名、答案角色或哪一方获胜；没存下来时是一句说明，`titleKnown` 为假。 */
  title: string;
  titleKnown: boolean;
  /** 谁是卧底的胜方，决定标题的颜色。 */
  winner: RoundWinner | null;
  details: string;
  /** 有几个人猜中；`first` 是最先猜中的人，`quiet` 是没人猜中、跳过这类没有赢家的结果。 */
  result: { text: string; first: string | null; quiet: boolean } | null;
  /** 打了多久，毫秒。 */
  duration: number | null;
  identities: IdentityView[];
  questioner: string | null;
  /** 只列这一回合分数有变化的人。 */
  gains: GainView[];
  chapters: ChapterView[];
  /** 经过没有存全时的说明。 */
  gaps: string[];
  /** 除了标题这几行还有没有别的可看。 */
  expandable: boolean;
}

export interface GameRecordView {
  game: RecordedGameKind;
  roomId: string;
  /** 开局时刻的毫秒数，读不出来为空。 */
  startedAt: number | null;
  /** 打了多久，毫秒。 */
  duration: number | null;
  roundCount: number;
  standings: StandingsView;
  rounds: RoundView[];
  /** 打过、但没有存下来的回合与事件。 */
  gaps: string[];
}

// ==================== 窄化 ====================

type Loose = Record<string, unknown>;

const recordOf = (value: unknown): Loose =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Loose) : {};

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const textOf = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

const numberOf = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const flagOf = (value: unknown): boolean | null => (typeof value === "boolean" ? value : null);

const keyIn = <T extends string>(value: unknown, table: Record<T, unknown>): T | null =>
  typeof value === "string" && Object.hasOwn(table, value) ? (value as T) : null;

const timeOf = (value: string): number | null => {
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : time;
};

const elapsed = (from: number | null, to: number | null): number | null =>
  from === null || to === null ? null : Math.max(0, to - from);

/** 几段话连成一句，缺的那段连同逗号一起省掉。 */
const sentence = (parts: Array<string | null>) => parts.filter(Boolean).join("，");

// ==================== 人名 ====================

const GONE = "已离场玩家";
/** 服务端查不到席位时会把席位编号当名字存下来，编号不能露给人看。 */
const SEAT_ID = /^(?:[a-z]+_)*player_[\w-]+$|^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

class Names {
  private readonly bySeat = new Map<string, string>();
  private readonly known = new Set<string>();

  constructor(players: ReadonlyArray<{ playerId: string; name: string }>) {
    for (const { playerId, name } of players) {
      if (!name.trim() || name === playerId) continue;
      this.bySeat.set(playerId, name.trim());
      this.known.add(name.trim());
    }
  }

  /** 按席位编号找人。 */
  seat(id: unknown): string {
    return (typeof id === "string" && this.bySeat.get(id)) || GONE;
  }

  /** 记录里直接写着的名字；没写为空。 */
  written(value: unknown): string | null {
    const text = textOf(value);
    if (text === null || this.known.has(text)) return text;
    return this.bySeat.get(text) ?? (SEAT_ID.test(text) ? GONE : text);
  }

  /** 事件里的人：先认名字，再认编号。 */
  actor(event: Loose): string {
    return this.written(event.name) ?? this.seat(event.playerId);
  }

  list(value: unknown): string[] {
    return listOf(value).flatMap((item) => this.written(item) ?? []);
  }
}

// ==================== 名次与得分 ====================

const byScore = (a: { score: number }, b: { score: number }) => b.score - a.score;

function standingsOf(players: GameRecordDetail["players"], names: Names): StandingsView {
  const sorted = [...players].sort(byScore);
  const nameOf = (player: { playerId: string }) => names.seat(player.playerId);
  if (!sorted.length) return { kind: "none" };
  if (sorted.length === 1) return { kind: "solo", name: nameOf(sorted[0]), score: sorted[0].score };
  if (sorted.every((player) => player.score === 0))
    return { kind: "scoreless", names: sorted.map(nameOf) };
  const top = sorted[0].score;
  return {
    kind: "ranked",
    rows: sorted.map((player) => ({
      key: player.playerId,
      rank: sorted.findIndex((other) => other.score === player.score) + 1,
      name: nameOf(player),
      score: player.score,
      share: player.score > 0 ? player.score / top : 0,
    })),
  };
}

const gainsOf = (players: GameRecordDetail["players"], names: Names): GainView[] =>
  players
    .filter((player) => player.score !== 0)
    .sort(byScore)
    .map((player) => ({
      key: player.playerId,
      name: names.seat(player.playerId),
      score: player.score,
    }));

// ==================== 经过 ====================

type LooseEvent = GameRecordDetail["timeline"][number];

interface EventContext {
  names: Names;
  solo: boolean;
  /** 这一回合里排在它后面的事件。 */
  rest: () => LooseEvent[];
}

const SPEECH_NOTES: Record<string, string | null> = {
  description: null,
  supplement: "补充发言",
  tieBreak: "平票 PK 发言",
};

function speechOf(event: Loose, { names }: EventContext): EntryContent | null {
  // 空字符串是「轮到他但没说话」，不是字符串才是读不出来。
  if (typeof event.text !== "string") return null;
  return {
    kind: "speech",
    name: names.actor(event),
    note: (typeof event.kind === "string" && SPEECH_NOTES[event.kind]) || null,
    text: textOf(event.text),
  };
}

/** 没有人出局时该怎么说：第一次投票平了会进加赛，加赛再平就都留下。 */
function voteVerdict(event: Loose, counts: number[], abstained: number, rest: LooseEvent[]) {
  const top = Math.max(0, ...counts);
  if (!top) return abstained ? "全部弃票，没有人出局" : "没有人投票，没有人出局";
  const tied = counts.filter((count) => count === top).length > 1;
  const why = tied ? "平票" : abstained >= top ? "弃票太多" : null;
  const next = rest.find((item) => item.type === "vote" || item.kind === "tieBreak");
  const again = event.tieBreak !== true && (next?.tieBreak === true || next?.kind === "tieBreak");
  return sentence([why, again ? "进入平票 PK" : "没有人出局"]);
}

function voteOf(event: Loose, { names, rest }: EventContext): EntryContent | null {
  const out = names.list(event.eliminated);
  if (!Array.isArray(event.votes) && !out.length) return null;
  const ballots = new Map<string, string[]>();
  const abstained: string[] = [];
  for (const item of listOf(event.votes)) {
    const vote = recordOf(item);
    const target = textOf(vote.targetId);
    if (target === null) continue;
    const voter = names.seat(vote.voterId);
    if (target === ABSTAIN_TARGET_ID) abstained.push(voter);
    else ballots.set(target, [...(ballots.get(target) ?? []), voter]);
  }
  const ranked = [...ballots].sort(([, a], [, b]) => b.length - a.length);
  return {
    kind: "vote",
    title: event.tieBreak === true ? "平票 PK 投票" : "投票",
    ballots: ranked.map(([target, voters]) => ({ target: names.seat(target), voters })),
    abstained,
    out,
    verdict: voteVerdict(
      event,
      ranked.map(([, voters]) => voters.length),
      abstained.length,
      rest()
    ),
  };
}

function nightOf(event: Loose, { names }: EventContext): EntryContent | null {
  const out = names.list(event.eliminated);
  if (!Array.isArray(event.actions) && !out.length) return null;
  const strikes: StrikeView[] = [];
  const idle: string[] = [];
  for (const item of listOf(event.actions)) {
    const action = recordOf(item);
    const actor = names.seat(action.actorId);
    if (textOf(action.targetId) === null) {
      idle.push(actor);
      continue;
    }
    const role = keyIn(action.actorRole, FAKER_ROLE_LABELS);
    strikes.push({
      actor,
      role: role && FAKER_ROLE_LABELS[role],
      target: names.seat(action.targetId),
      backfired: role === "civilian",
    });
  }
  return { kind: "night", strikes, idle, out };
}

const blankGuessOf = (event: Loose, { names }: EventContext): EntryContent => ({
  kind: "blankGuess",
  name: names.actor(event),
  words: listOf(event.guessedWords).flatMap((word) => textOf(word) ?? []),
  success: flagOf(event.success),
});

function removalOf(event: Loose, { names }: EventContext): EntryContent {
  const reason = keyIn(event.reason, FAKER_REMOVAL_REASON_TEXT);
  return {
    kind: "removal",
    name: names.actor(event),
    reason: reason ? FAKER_REMOVAL_REASON_TEXT[reason] : "离场",
  };
}

const SONG_OUTCOMES: Record<string, GuessOutcome> = {
  correct: "correct",
  wrong: "wrong",
  timeout: "timeout",
  gaveUp: "gaveUp",
};

function songGuessOf(event: Loose, { names, solo }: EventContext): EntryContent | null {
  const outcome = keyIn(event.result, SONG_OUTCOMES);
  if (!outcome) return null;
  return {
    kind: "guess",
    name: solo ? null : names.actor(event),
    answer: textOf(event.anime) ?? textOf(event.song),
    outcome: SONG_OUTCOMES[outcome],
  };
}

function characterGuessOf(event: Loose, { names, solo }: EventContext): EntryContent | null {
  const correct = flagOf(event.correct);
  if (correct === null) return null;
  return {
    kind: "guess",
    name: solo ? null : names.actor(event),
    answer: textOf(event.character),
    outcome: correct ? "correct" : event.partial === true ? "close" : "wrong",
  };
}

/** 放弃与超时按单位记，组队时一次牵涉全队。 */
const forfeitOf =
  (outcome: "gaveUp" | "timeout"): EventReader =>
  (event, { names, solo }) => ({
    kind: "guess",
    name: solo
      ? null
      : listOf(event.playerIds)
          .map((id) => names.seat(id))
          .join("、") || GONE,
    answer: null,
    outcome,
  });

type EventReader = (event: Loose, context: EventContext) => EntryContent | null;

const EVENT_READERS: Record<RecordedGameKind, Record<string, EventReader>> = {
  faker: {
    description: speechOf,
    vote: voteOf,
    night: nightOf,
    blankGuess: blankGuessOf,
    removal: removalOf,
  },
  song: { guess: songGuessOf },
  cee: {
    guess: characterGuessOf,
    surrender: forfeitOf("gaveUp"),
    timeout: forfeitOf("timeout"),
  },
};

/** 发言不记是第几天，跟着前后的投票与夜晚走：天亮之后的第一句话属于第二天。 */
class DayClock {
  private day = 1;
  private night = false;

  place(entry: EntryContent, day: number | null): Pick<ChapterView, "title" | "night"> {
    switch (entry.kind) {
      case "guess":
        return { title: null, night: false };
      case "speech":
        if (this.night) this.set(this.day + 1, false);
        break;
      case "vote":
        this.set(day ?? (this.night ? this.day + 1 : this.day), false);
        break;
      case "night":
        this.set(day ?? this.day, true);
        break;
      default:
        // 白板猜词与离场白天夜里都可能发生：日子没变就留在当前这一段。
        if (day !== null && day !== this.day) this.set(day, false);
    }
    return { title: `第 ${this.day} ${this.night ? "夜" : "天"}`, night: this.night };
  }

  private set(day: number, night: boolean) {
    this.day = day;
    this.night = night;
  }
}

interface Course {
  chapters: ChapterView[];
  gaps: string[];
  /** 按先后排好的猜中者。 */
  solvers: string[];
}

function courseOf(
  game: RecordedGameKind,
  events: LooseEvent[],
  start: number | null,
  floor: number | null,
  base: { names: Names; solo: boolean }
): Course {
  const chapters: ChapterView[] = [];
  const solvers: string[] = [];
  const clock = new DayClock();
  let omitted: number | null = null;
  let truncated = false;
  let cutShort = false;
  let unreadable = 0;
  events.forEach((event, index) => {
    if (isWholeGameCut(event)) {
      cutShort = true;
      return;
    }
    if (event.type === "truncated") {
      truncated = true;
      omitted = numberOf(event.omitted);
      return;
    }
    const read = keyIn(event.type, EVENT_READERS[game]);
    const entry = read
      ? EVENT_READERS[game][read](event, { ...base, rest: () => events.slice(index + 1) })
      : null;
    if (!entry) {
      unreadable += 1;
      return;
    }
    if (entry.kind === "guess" && entry.outcome === "correct") {
      if (!solvers.length) entry.outcome = "first";
      solvers.push(entry.name ?? "");
    }
    const placed = clock.place(entry, numberOf(event.day));
    const last = chapters.at(-1);
    const chapter =
      last && last.title === placed.title
        ? last
        : { key: `${chapters.length}`, ...placed, entries: [] };
    if (chapter !== last) chapters.push(chapter);
    const at = isPlausible(event.at, floor) ? event.at : null;
    chapter.entries.push({ ...entry, key: index, offset: elapsed(start, at) });
  });

  const gaps: string[] = [];
  if (truncated) {
    const count = omitted ? `还有 ${omitted} 条` : "还有一些";
    gaps.push(`${chapters.length ? "后面" : "这一回合"}${count}，太长了没有存下来`);
  }
  if (cutShort) gaps.push(`这一局太长，${chapters.length ? "后面" : "这一回合"}的经过没有显示`);
  if (unreadable) gaps.push(`有 ${unreadable} 条记录读不出来`);
  return { chapters, gaps, solvers };
}

/**
 * 截断标记有两种：带回合号的是那一回合太长、存的时候就截了；
 * 不带的是整局太长、详情接口一次给不完，它后面的回合一件事都没给。
 */
const isWholeGameCut = (event: LooseEvent) =>
  event.type === "truncated" && typeof event.round !== "number";

/** 截断标记与损坏的事件会写成 0；一局之内的事不可能早于开房。 */
const isPlausible = (at: number, floor: number | null) => at > 0 && (floor === null || at >= floor);

// ==================== 各游戏的回合摘要 ====================

type Report = Pick<RoundView, "title" | "titleKnown" | "details" | "result"> &
  Partial<Pick<RoundView, "winner" | "identities" | "questioner">>;

const titled = (title: string | null, missing: string) => ({
  title: title ?? missing,
  titleKnown: title !== null,
});

/** 猜中的人数与最先猜中的人：优先信摘要，旧记录没有就从经过里数。 */
function solvedBy(recorded: string[] | null, course: Course, solo: boolean): RoundView["result"] {
  const solvers = recorded ?? [...new Set(course.solvers)];
  if (!recorded && !course.chapters.length) return null;
  if (!solvers.length) return { text: solo ? "没猜中" : "没人猜中", first: null, quiet: true };
  if (solo) return { text: "猜中了", first: null, quiet: false };
  return { text: `${solvers.length} 人猜中`, first: solvers[0], quiet: false };
}

const setBy = (name: string | null) => name && `${name}出题`;

function songReport(summary: Loose, course: Course, names: Names, solo: boolean): Report {
  const song = recordOf(summary.song);
  const anime = recordOf(summary.anime);
  const correct = Array.isArray(summary.correct) ? names.list(summary.correct) : null;
  return {
    ...titled(textOf(song.title), "歌名没有存下来"),
    details: sentence([
      textOf(song.artist),
      textOf(anime.nameCn) ?? textOf(anime.name),
      setBy(names.written(summary.submitter)),
    ]),
    result:
      summary.skipped === true
        ? { text: "跳过了", first: null, quiet: true }
        : solvedBy(correct, course, solo),
  };
}

// 摘要里还有随机出题或指定出题人，写了是谁出的题就等于写了它。
const MODE_LABELS = { sync: "同步模式", nonstop: "血战模式" } as const;

function characterReport(summary: Loose, course: Course, names: Names, solo: boolean): Report {
  const answer = recordOf(summary.answer);
  const mode = recordOf(summary.mode);
  const name = textOf(answer.name);
  const title = textOf(answer.nameCn) ?? name;
  const winners = Array.isArray(summary.winners)
    ? summary.winners
        .map(recordOf)
        .sort((a, b) => (numberOf(a.rank) ?? Infinity) - (numberOf(b.rank) ?? Infinity))
        .map((winner) => names.written(winner.name) ?? GONE)
    : null;
  return {
    ...titled(title, "答案没有存下来"),
    details: sentence([
      name === title ? null : name,
      setBy(names.written(summary.setter)),
      ...(Object.keys(MODE_LABELS) as Array<keyof typeof MODE_LABELS>).map((key) =>
        mode[key] === true ? MODE_LABELS[key] : null
      ),
    ]),
    result: solvedBy(winners, course, solo),
  };
}

const ROLE_ORDER: readonly WhoIsFakerRole[] = ["civilian", "undercover", "angel", "blank"];

function identitiesOf(summary: Loose, names: Names): IdentityView[] {
  const words = recordOf(summary.words);
  const word: Partial<Record<WhoIsFakerRole, string | null>> = {
    civilian: textOf(words.civilianWord),
    undercover: textOf(words.undercoverWord),
  };
  const people = listOf(summary.roles).map(recordOf);
  return ROLE_ORDER.map((role) => ({
    role,
    label: FAKER_ROLE_LABELS[role],
    word: word[role] ?? null,
    names: people
      .filter((person) => person.role === role)
      .map((person) => names.written(person.name) ?? GONE),
  })).filter((identity) => identity.word !== null || identity.names.length > 0);
}

function fakerReport(summary: Loose, names: Names): Report {
  const winner = keyIn(summary.winner, FAKER_WINNER_LABELS);
  const identities = identitiesOf(summary, names);
  const words = identities.flatMap(({ word }) => (word ? `「${word}」` : []));
  const reason = textOf(summary.reason);
  return {
    ...titled(winner && FAKER_WINNER_LABELS[winner], "没有记下谁赢了"),
    winner,
    details: sentence([
      words.length ? words.join("对") : null,
      // 「阶段结算后已满足胜利条件」只是把「分出胜负了」又说一遍，标题里已经写了谁赢。
      reason?.endsWith("已满足胜利条件") ? null : reason,
    ]),
    result: null,
    identities,
    questioner: names.written(summary.questioner),
  };
}

// ==================== 组装 ====================

const UNREADABLE_ROUND = "这一回合的记录读不出来";

function roundOf(
  record: GameRecordDetail,
  round: GameRecordDetail["rounds"][number],
  events: LooseEvent[],
  floor: number | null
): RoundView {
  // 中途离开的人只在局级名单里，两份合起来找；同一席位以本回合的名字为准。
  const names = new Names([...record.players, ...round.players]);
  const solo = record.players.length === 1;
  // 服务重启后接着打完的回合，开始时刻会记成结算那一刻：以更早的那件事为准，时间才不会全挤在 0:00。
  const recorded = timeOf(round.startedAt);
  const times = events.map((event) => event.at).filter((at) => isPlausible(at, floor));
  const start = times.length || recorded !== null ? Math.min(recorded ?? Infinity, ...times) : null;

  const course = courseOf(record.game, events, start, floor, { names, solo });
  const gains = solo ? [] : gainsOf(round.players, names);
  const report =
    record.game === "faker"
      ? fakerReport(round.summary, names)
      : (record.game === "song" ? songReport : characterReport)(round.summary, course, names, solo);
  const view: RoundView = {
    winner: null,
    identities: [],
    questioner: null,
    ...report,
    key: String(round.number),
    number: round.number,
    duration: elapsed(start, timeOf(round.endedAt)),
    gains,
    chapters: course.chapters,
    gaps: course.gaps,
    expandable: false,
  };
  const empty =
    !gains.length && !view.identities.length && !view.questioner && !view.chapters.length;
  if (empty && !view.titleKnown && !view.details && !view.result)
    return { ...view, title: UNREADABLE_ROUND, gaps: [] };
  return { ...view, expandable: !empty || view.gaps.length > 0 };
}

/** 事件带的回合号对不上时，再按时刻找它落在哪一回合。 */
function groupEvents(record: GameRecordDetail) {
  const groups = new Map<number, LooseEvent[]>(record.rounds.map(({ number }) => [number, []]));
  let strays = 0;
  let latest = -Infinity;
  for (const event of record.timeline) {
    if (isWholeGameCut(event)) {
      // 从断开的那一回合起都说一声，不然后面的回合点开空空的，读作什么都没发生。
      // 标记上的时刻是断开处的，不属于后面的回合：抹掉，免得把它们的开始时刻往前拽。
      for (const [number, events] of groups) if (number >= latest) events.push({ ...event, at: 0 });
      continue;
    }
    const number =
      typeof event.round === "number" && groups.has(event.round)
        ? event.round
        : record.rounds.find(
            ({ startedAt, endedAt }) =>
              event.at >= (timeOf(startedAt) ?? Infinity) &&
              event.at <= (timeOf(endedAt) ?? -Infinity)
          )?.number;
    if (number === undefined) strays += 1;
    else {
      latest = number;
      groups.get(number)?.push(event);
    }
  }
  return { groups, strays };
}

export function readGameRecord(record: GameRecordDetail): GameRecordView {
  const startedAt = timeOf(record.startedAt);
  const { groups, strays } = groupEvents(record);
  const missing = record.roundCount - record.rounds.length;
  return {
    game: record.game,
    roomId: record.roomId,
    startedAt,
    duration: elapsed(startedAt, timeOf(record.endedAt)),
    roundCount: record.roundCount,
    standings: standingsOf(record.players, new Names(record.players)),
    rounds: record.rounds.map((round) =>
      roundOf(record, round, groups.get(round.number) ?? [], startedAt)
    ),
    gaps: [
      ...(missing > 0 && record.rounds.length ? [`另有 ${missing} 回合没有存下来`] : []),
      ...(strays ? [`另有 ${strays} 条记录对不上是哪一回合`] : []),
    ],
  };
}
