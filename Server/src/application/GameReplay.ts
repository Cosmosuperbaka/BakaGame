import { withholdClues } from "../domain/CEEPickRules";
import type { GameRecordEvent } from "../domain/GameRecord";
import type { StoredGameRecordRound } from "../infrastructure/db/GameRecordRepository";
import { isSongUrn } from "../infrastructure/music/MusicUrn";
import type {
  CEECompetitionClues,
  CEECharacterView,
  CEEFeedback,
  CEEReplayEvent,
  CEEReplayRound,
  FakerReplayEvent,
  FakerReplayRound,
  SongGuessFeedback,
  SongReplayEvent,
  SongReplayRound,
  SongReplaySpan,
} from "../shared/Index";
import { isRecord } from "../shared/Json";
import {
  ABSTAIN_TARGET_ID,
  FAKER_REMOVAL_REASON_TEXT,
  FAKER_ROLE_LABELS,
  FAKER_WINNER_LABELS,
} from "../shared/WhoIsFakerValues";
import { direction } from "./songuessr/Records";

/**
 * 把一个回合的对局记录投影成回放要用的形状。
 *
 * 记录里的 JSON 没有固定形状：早先的记录只存名字、不存席位编号，也没有轮次与反馈依据。
 * 差异全部在这里抹平：名字在这里对回席位，读不出来的给空；画面只认一种形状，不必分新旧。
 * 字段逐个点名，后台的反作弊信号与账号标识不会顺着流出去。
 */

type JsonObject = Record<string, unknown>;

const GONE_NAME = "已离场玩家";

const text = (value: unknown) => (typeof value === "string" ? value : "");
const optionalText = (value: unknown) => text(value) || undefined;
const number = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const optionalNumber = (value: unknown) => number(value) ?? undefined;
const record = (value: unknown): JsonObject => (isRecord(value) ? value : {});
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const objects = (value: unknown): JsonObject[] =>
  Array.isArray(value) ? value.filter(isRecord) : [];
const keyOf = <T extends string>(value: unknown, labels: Record<T, string>): T | null =>
  typeof value === "string" && Object.hasOwn(labels, value) ? (value as T) : null;

/**
 * 席位名册：把记录里的编号或名字对回座位。
 * 结算时已经离场的人不在回合名单里，但他说过的话、投过的票还在，给他补一个座位。
 */
class SeatBook {
  private readonly names = new Map<string, string>();
  private readonly ids = new Map<string, string>();

  constructor(players: StoredGameRecordRound["players"]) {
    for (const { playerId, name } of players) this.add(playerId, name);
  }

  /** 有编号认编号，旧记录只有名字就认名字；名字也对不上的（当时存成了内部编号）按离场的人算。 */
  resolve(id: unknown, name: unknown): string {
    const seatId = text(id);
    if (seatId) {
      const shown = text(name);
      if (!this.names.has(seatId)) this.add(seatId, shown && shown !== seatId ? shown : GONE_NAME);
      return seatId;
    }
    const written = text(name);
    if (this.names.has(written)) return written;
    const known = this.ids.get(written);
    if (known) return known;
    if (!this.names.has("gone")) this.names.set("gone", GONE_NAME);
    return "gone";
  }

  /** 新记录给编号数组，旧记录给名字数组。 */
  resolveAll(ids: unknown, names: unknown): string[] {
    return Array.isArray(ids)
      ? strings(ids).map((id) => this.resolve(id, ""))
      : strings(names).map((name) => this.resolve("", name));
  }

  entries(): Array<{ id: string; name: string }> {
    return [...this.names].map(([id, name]) => ({ id, name }));
  }

  private add(id: string, name: string) {
    this.names.set(id, name);
    if (!this.ids.has(name)) this.ids.set(name, id);
  }
}

interface RoundFrame {
  number: number;
  startedAt: number;
  endedAt: number;
  omitted: number;
}

/** 事件按时刻排好；截断标记单独拎出来，不混进事件里。 */
function readTimeline(round: StoredGameRecordRound): {
  frame: RoundFrame;
  events: GameRecordEvent[];
} {
  const events: GameRecordEvent[] = [];
  let omitted = 0;
  for (const event of round.timeline) {
    if (!isRecord(event) || !Number.isFinite(event.at)) continue;
    if (event.type === "truncated") omitted += number(event.omitted) ?? 1;
    else events.push(event);
  }
  events.sort((left, right) => left.at - right.at);
  const startedAt = round.startedAt.getTime();
  return {
    frame: {
      number: round.number,
      // 服务重启后接着打完的回合，开始时刻会记成结算那一刻：以更早的那件事为准。
      startedAt: Math.min(startedAt, events[0]?.at ?? startedAt),
      endedAt: round.endedAt.getTime(),
      omitted,
    },
    events,
  };
}

const scoresOf = (round: StoredGameRecordRound) =>
  new Map(round.players.map((player) => [player.playerId, player.score]));

/** 摘要里逐席位的补充信息，按席位编号取。 */
const seatDetails = (value: unknown) =>
  new Map(objects(value).map((item) => [text(item.playerId), item]));

// ==================== 谁是卧底 ====================

const DESCRIPTION_KINDS = { description: "发言", tieBreak: "平票发言", supplement: "补充发言" };
const BLANK_GUESS_REASONS = { active: "主动", eliminated: "出局", finale: "终局" };

/** 旧记录的发言没写是第几天、第几次平票：跟着前后的投票与夜晚推出来。 */
class SpeechClock {
  private day = 1;
  private dayClosed = false;
  private tieBreaks = 0;
  private supplements = 0;
  private last = "";

  speak(kind: keyof typeof DESCRIPTION_KINDS) {
    if (kind === "description" && this.dayClosed) {
      this.day += 1;
      this.dayClosed = false;
    }
    if (kind === "tieBreak" && this.last !== kind) this.tieBreaks += 1;
    if (kind === "supplement" && this.last !== kind) this.supplements += 1;
    this.last = kind;
    return { cycle: this.day, tieBreakIndex: this.tieBreaks, supplementIndex: this.supplements };
  }

  settle(day: number | null, type: string): number {
    this.day = day ?? this.day;
    this.dayClosed = true;
    this.last = type;
    return this.day;
  }

  get today() {
    return this.day;
  }
}

function fakerEvent(
  event: GameRecordEvent,
  seats: SeatBook,
  clock: SpeechClock
): FakerReplayEvent | null {
  const { at } = event;
  switch (event.type) {
    case "description": {
      const kind = keyOf(event.kind, DESCRIPTION_KINDS) ?? "description";
      const inferred = clock.speak(kind);
      return {
        type: "description",
        at,
        playerId: seats.resolve(event.playerId, event.name),
        kind,
        text: text(event.text),
        cycle: number(event.cycle) ?? inferred.cycle,
        order: number(event.order),
        tieBreakIndex:
          kind === "tieBreak" ? (number(event.tieBreakIndex) ?? inferred.tieBreakIndex) : null,
        supplementIndex:
          kind === "supplement"
            ? (number(event.supplementIndex) ?? inferred.supplementIndex)
            : null,
      };
    }
    case "vote":
      return {
        type: "vote",
        at,
        day: clock.settle(number(event.day), "vote"),
        tieBreak: event.tieBreak === true,
        votes: objects(event.votes).flatMap(({ voterId, targetId }) =>
          text(voterId) && text(targetId)
            ? [{ voterId: text(voterId), targetId: text(targetId) }]
            : []
        ),
        eliminatedIds: seats.resolveAll(event.eliminatedIds, event.eliminated),
        tieBreakCandidateIds: strings(event.tieBreakCandidateIds),
      };
    case "night":
      return {
        type: "night",
        at,
        day: clock.settle(number(event.day), "night"),
        actions: objects(event.actions).flatMap(({ actorId, actorRole, targetId }) =>
          text(actorId) && (actorRole === "civilian" || actorRole === "undercover")
            ? [{ actorId: text(actorId), actorRole, targetId: optionalText(targetId) }]
            : []
        ),
        eliminatedIds: seats.resolveAll(event.eliminatedIds, event.eliminated),
      };
    case "blankGuess":
      return {
        type: "blankGuess",
        at,
        day: number(event.day) ?? clock.today,
        playerId: seats.resolve(event.playerId, event.name),
        words: strings(event.guessedWords),
        success: event.success === true,
        reason: keyOf(event.reason, BLANK_GUESS_REASONS),
        reviewed: event.reviewed === true,
      };
    case "removal":
      return {
        type: "removal",
        at,
        day: number(event.day) ?? clock.today,
        playerId: seats.resolve(event.playerId, event.name),
        reason: keyOf(event.reason, FAKER_REMOVAL_REASON_TEXT) ?? "left",
      };
    default:
      return null;
  }
}

export function projectFakerRound(round: StoredGameRecordRound): FakerReplayRound {
  const { frame, events } = readTimeline(round);
  const { summary } = round;
  const seats = new SeatBook(round.players);
  // 先把说过话的人都认进来：后面只有名字的出局、离场要靠他们对回座位。
  for (const event of events)
    if (event.type === "description") seats.resolve(event.playerId, event.name);
  const roles = new Map(
    objects(summary.roles).map((item) => [
      seats.resolve(item.playerId, item.name),
      { role: keyOf(item.role, FAKER_ROLE_LABELS), total: number(item.total) },
    ])
  );
  const clock = new SpeechClock();
  const projected = events.flatMap((event) => fakerEvent(event, seats, clock) ?? []);
  // 投票与夜晚里只有编号：离场的人没说过话也要有座位，不然画面上会缺一个名字。
  for (const event of projected) {
    const involved =
      event.type === "vote"
        ? event.votes.flatMap(({ voterId, targetId }) => [voterId, targetId])
        : event.type === "night"
          ? event.actions.flatMap(({ actorId, targetId }) => [actorId, targetId])
          : [];
    for (const id of involved) if (id && id !== ABSTAIN_TARGET_ID) seats.resolve(id, "");
  }
  const words = record(summary.words);
  const questioner = text(summary.questioner);
  const scores = scoresOf(round);
  return {
    game: "faker",
    ...frame,
    seats: seats.entries().map(({ id, name }) => ({
      id,
      name,
      score: scores.get(id) ?? 0,
      total: roles.get(id)?.total ?? null,
      role: roles.get(id)?.role ?? null,
    })),
    questioner: questioner
      ? { id: text(summary.questionerId) || "questioner", name: questioner }
      : null,
    words:
      text(words.civilianWord) || text(words.undercoverWord)
        ? { civilianWord: text(words.civilianWord), undercoverWord: text(words.undercoverWord) }
        : null,
    winner: keyOf(summary.winner, FAKER_WINNER_LABELS),
    reason: text(summary.reason),
    revealRoleOnDeath: summary.revealRoleOnDeath === true,
    events: projected,
  };
}

// ==================== 猜歌 ====================

const SONG_RESULTS = { wrong: "猜错", timeout: "超时", correct: "猜中", gaveUp: "投降" };

/** 记录里歌名与歌手连写成一句；歌手名里出现分隔符的极少，从右边切。 */
function splitSong(value: unknown): SongReplayEvent["song"] {
  const line = text(value);
  if (!line) return null;
  const cut = line.lastIndexOf(" - ");
  return cut < 0
    ? { title: line, artist: "" }
    : { title: line.slice(0, cut), artist: line.slice(cut + 3) };
}

/** 只存了猜的那首歌的年份与热度，方向与答案比一次就有。 */
function songFeedback(facts: unknown, answer: JsonObject): SongGuessFeedback | null {
  if (!isRecord(facts)) return null;
  const releaseYear = optionalNumber(facts.releaseYear);
  const popularity = optionalNumber(facts.popularity);
  return {
    releaseYear,
    releaseYearDirection: direction(releaseYear, optionalNumber(answer.releaseYear)),
    popularity,
    popularityDirection: direction(popularity, optionalNumber(answer.popularity)),
    languageMatch: typeof facts.languageMatch === "boolean" ? facts.languageMatch : undefined,
    sharedTags: strings(facts.sharedTags),
  };
}

export function projectSongRound(round: StoredGameRecordRound): SongReplayRound {
  const { frame, events } = readTimeline(round);
  const { summary } = round;
  const seats = new SeatBook(round.players);
  const song = record(summary.song);
  const anime = record(summary.anime);
  const attempts = new Map<string, number>();
  const projected = events.flatMap((event): SongReplayEvent[] => {
    const result = keyOf(event.result, SONG_RESULTS);
    if (event.type !== "guess" || !result) return [];
    const playerId = seats.resolve(event.playerId, event.name);
    const count = (attempts.get(playerId) ?? 0) + 1;
    attempts.set(playerId, count);
    return [
      {
        type: "guess",
        at: event.at,
        playerId,
        guessNumber: number(event.guessNumber) ?? count,
        result,
        song: splitSong(event.song),
        anime: text(event.anime) || null,
        feedback: songFeedback(event.facts, song),
      },
    ];
  });
  const details = seatDetails(summary.seats);
  const submitterId = text(summary.submitter)
    ? seats.resolve(summary.submitterId, summary.submitter)
    : null;
  const scores = scoresOf(round);
  return {
    game: "song",
    ...frame,
    questionType: summary.questionType === "anime" ? "anime" : "song",
    automatic: typeof summary.automatic === "boolean" ? summary.automatic : null,
    maxGuesses: number(summary.maxGuesses),
    skipped: summary.skipped === true,
    solo: summary.solo === true,
    seats: seats.entries().map(({ id, name }) => {
      const detail = details.get(id);
      return {
        id,
        name,
        score: scores.get(id) ?? 0,
        total: number(detail?.total),
        team: number(detail?.team),
        part:
          id === submitterId ? "submitter" : detail?.observing === true ? "observing" : "guessing",
        correctGuesses: number(detail?.correctGuesses),
        totalGuesses: number(detail?.totalGuesses),
      };
    }),
    song: text(song.title)
      ? {
          title: text(song.title),
          artist: text(song.artist),
          album: optionalText(song.album),
          pictureUrl: optionalText(song.pictureUrl),
          releaseYear: optionalNumber(song.releaseYear),
          language: optionalText(song.language),
          tags: strings(song.tags),
        }
      : null,
    anime:
      text(anime.name) || text(anime.nameCn)
        ? {
            name: text(anime.name) || text(anime.nameCn),
            nameCn: text(anime.nameCn),
            imageUrl: optionalText(anime.imageUrl),
            year: optionalNumber(anime.year),
            rating: optionalNumber(anime.rating),
            tags: strings(anime.tags),
          }
        : null,
    difficulty: number(summary.difficulty),
    factors: objects(summary.factors).flatMap(({ playerId, speed, precision }) => {
      const pair = [number(speed), number(precision)] as const;
      return text(playerId) && pair[0] !== null && pair[1] !== null
        ? [{ playerId: text(playerId), speed: pair[0], precision: pair[1] }]
        : [];
    }),
    events: projected,
  };
}

/** 记录里的那首歌：凭编号重新取播放地址，曲目信息用来在原平台取不到时另找。 */
export interface RecordedSong {
  id: string;
  title: string;
  artist: string;
  durationMs?: number;
  /** 当时放的那一段；早先的记录没存，两段都为空。 */
  clip: SongReplaySpan | null;
  chorus: SongReplaySpan | null;
}

const songSpan = (value: unknown): SongReplaySpan | null => {
  const { startTime, endTime } = record(value);
  const start = number(startTime);
  return start === null ? null : { startTime: start, endTime: optionalNumber(endTime) };
};

/** 这一回合放的是哪首歌、放了哪两段；没记下编号就无从取起。 */
export function recordedSong({ summary }: StoredGameRecordRound): RecordedSong | null {
  const song = record(summary.song);
  if (!isSongUrn(song.id)) return null;
  return {
    id: text(song.id),
    title: text(song.title),
    artist: text(song.artist),
    durationMs: optionalNumber(song.durationMs),
    clip: songSpan(song.clip),
    chorus: songSpan(song.chorus),
  };
}

/** 猜番回合的番剧编号。 */
export const recordedAnimeId = ({ summary }: StoredGameRecordRound): string | undefined =>
  optionalText(record(summary.anime).id);

// ==================== 猜角色 ====================

/** 重算反馈要用的设置；旧记录没有，重算也就无从谈起。 */
export interface CEEReplayRules {
  metaTags: string[];
  subjectTagNum: number;
  characterTagNum: number;
}

export function ceeReplayRules(round: StoredGameRecordRound): CEEReplayRules | null {
  const rules = record(round.summary.feedback);
  const subjectTagNum = number(rules.subjectTagNum);
  const characterTagNum = number(rules.characterTagNum);
  if (subjectTagNum === null || characterTagNum === null) return null;
  return { metaTags: strings(rules.metaTags), subjectTagNum, characterTagNum };
}

/** 这一回合出现过的角色编号，答案在内。 */
export function ceeReplayCharacterIds(round: StoredGameRecordRound): number[] {
  const ids = [
    record(round.summary.answer).id,
    ...round.timeline.map((event) => record(event).characterId),
  ];
  return [...new Set(ids)].filter(
    (id): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0
  );
}

export interface CEEReplayCast {
  character(id: number): CEECharacterView | undefined;
  /** 旧记录没有重算依据时为空。 */
  feedback: ((guess: CEECharacterView, answer: CEECharacterView) => CEEFeedback) | null;
}

/** 开着比赛线索的局只放行几项比较；没开的局与旧记录都是给全部。 */
const competitionClues = (value: unknown): CEECompetitionClues | null => {
  if (!value) return null;
  const { gender, year, rating, popularity } = record(value);
  return {
    gender: gender === true,
    year: year === true,
    rating: rating === true,
    popularity: popularity === true,
  };
};

export function projectCEERound(round: StoredGameRecordRound, cast: CEEReplayCast): CEEReplayRound {
  const { frame, events } = readTimeline(round);
  const { summary } = round;
  const seats = new SeatBook(round.players);
  const answer = record(summary.answer);
  const answerId = number(answer.id);
  const answerView = (answerId !== null && cast.character(answerId)) || null;
  const mode = record(summary.mode);
  const clues = competitionClues(mode.clues);
  // 记录里存的是完整判定，当时没给看的几项放映时照样不给。
  const compare = (guess: CEECharacterView | undefined) => {
    if (!guess || !answerView || !cast.feedback) return null;
    const feedback = cast.feedback(guess, answerView);
    return clues ? withholdClues(feedback, clues) : feedback;
  };
  const projected = events.flatMap((event): CEEReplayEvent[] => {
    const { at } = event;
    if (event.type === "surrender" || event.type === "timeout")
      return [
        {
          type: event.type,
          at,
          playerIds: strings(event.playerIds).map((id) => seats.resolve(id, "")),
          used: number(event.used) ?? 0,
        },
      ];
    if (event.type !== "guess" || typeof event.correct !== "boolean") return [];
    const characterId = number(event.characterId);
    const view = characterId === null ? undefined : cast.character(characterId);
    return [
      {
        type: "guess",
        at,
        playerId: seats.resolve(event.playerId, event.name),
        correct: event.correct,
        partial: event.partial === true && !clues,
        syncRound: number(event.syncRound),
        characterName: text(event.character),
        character: view
          ? { id: view.id, name: view.name, nameCn: view.nameCn, imageUrl: view.imageUrl }
          : null,
        feedback: compare(view),
      },
    ];
  });
  const details = seatDetails(summary.seats);
  const ranks = new Map(
    objects(summary.winners).map((winner) => [seats.resolve("", winner.name), number(winner.rank)])
  );
  const scores = scoresOf(round);
  return {
    game: "cee",
    ...frame,
    rules: {
      syncMode: mode.sync === true,
      nonstopMode: mode.nonstop === true,
      maxAttempts: number(summary.maxAttempts),
      clues,
    },
    setterId: text(summary.setter) ? seats.resolve(summary.setterId, summary.setter) : null,
    seats: seats.entries().map(({ id, name }) => {
      const detail = details.get(id);
      return {
        id,
        name,
        score: scores.get(id) ?? 0,
        total: number(detail?.total),
        team: number(detail?.team),
        rank: number(detail?.rank) ?? ranks.get(id) ?? null,
        detail: detail
          ? {
              base: number(detail.base) ?? 0,
              firstGuess: number(detail.firstGuess) ?? 0,
              quickGuess: number(detail.quickGuess) ?? 0,
              partial: number(detail.partial) ?? 0,
              setter: number(detail.setter) ?? 0,
              reason: text(detail.reason),
            }
          : null,
      };
    }),
    answerName: text(answer.nameCn) || text(answer.name),
    answer: answerView,
    events: projected,
  };
}
