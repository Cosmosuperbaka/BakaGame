import type {
  CEEReplayRound,
  FakerReplayRound,
  GameId,
  GameReplay,
  GameReplayItem,
  GameReplayRound,
  PlayerAccount,
  PublicProfile,
  RankedReplay,
  RoundRecordRef,
  SongReplayAudio,
  SongReplayRound,
} from "@bakagame/shared";
import { stubApi } from "./Account";
import { CEE_CHARACTERS, ceeFeedback, ceeSettings, type CEECharacterKey } from "./CEE";
import { rankedSeries } from "./CEERanked";
import { SILENT_AUDIO, STORY_EPOCH, STORY_PLAYERS } from "./Common";
import {
  ANIME_ANSWER,
  ANIME_SEARCH_RESULTS,
  SONG_ANSWER_DETAILS,
  SONG_EVENING,
  SONG_GLASS,
  SONG_RAIN,
} from "./SonGuessr";
import { WIF_PEOPLE, publicDescriptions, wifRoundSummary } from "./WhoIsFaker";

// ==================== 回放故事假数据 ====================
// 只供 Storybook、单元测试与端到端使用。形状与回放接口的响应一致。

const [HOST, ME, PEACH, AZUMI, KANADE, KITA] = STORY_PLAYERS;
const at = (seconds: number) => STORY_EPOCH + seconds * 1000;

const seat = (person: { id: string; name: string }, score = 0, total: number | null = score) => ({
  id: person.id,
  name: person.name,
  score,
  total,
});

// ==================== 谁是卧底 ====================

/** 三天、一次平票、两次夜晚，最后白板猜词翻盘：覆盖卧底的每一种阶段。 */
export function fakerReplayRound(patch: Partial<FakerReplayRound> = {}): FakerReplayRound {
  const summary = wifRoundSummary();
  const delta = new Map(summary.awardedScores.map((item) => [item.playerId, item.delta]));
  const people = Object.values(WIF_PEOPLE);
  const events: FakerReplayRound["events"] = [
    ...publicDescriptions("day3", {}).map((speech) => ({
      type: "description" as const,
      at: speech.createdAt,
      playerId: speech.playerId,
      kind: speech.kind,
      text: speech.text,
      cycle: speech.cycle,
      order: speech.order ?? null,
      tieBreakIndex: speech.tieBreakIndex ?? null,
      supplementIndex: speech.supplementIndex ?? null,
    })),
    ...summary.history!.map((entry): FakerReplayRound["events"][number] => {
      const base = { at: entry.createdAt, day: entry.day };
      switch (entry.kind) {
        case "vote":
          return {
            ...base,
            type: "vote",
            tieBreak: entry.tieBreak ?? false,
            votes: entry.votes,
            eliminatedIds: entry.eliminatedPlayerIds,
            tieBreakCandidateIds: entry.tieBreakCandidateIds ?? [],
          };
        case "night":
          return {
            ...base,
            type: "night",
            actions: entry.actions,
            eliminatedIds: entry.eliminatedPlayerIds,
          };
        case "blankGuess":
          return {
            ...base,
            type: "blankGuess",
            playerId: entry.playerId,
            words: entry.guessedWords,
            success: entry.success,
            reason: entry.reason ?? null,
            reviewed: entry.reviewed ?? false,
          };
        case "removal":
          return { ...base, type: "removal", playerId: entry.playerId, reason: entry.reason };
      }
    }),
  ].sort((left, right) => left.at - right.at);
  return {
    game: "faker",
    number: 3,
    startedAt: events[0].at - 12_000,
    endedAt: events.at(-1)!.at + 3_000,
    omitted: 0,
    seats: summary.revealedRoles.map(({ playerId, role }, index) => {
      const person = people.find(({ id }) => id === playerId)!;
      const score = delta.get(playerId) ?? 0;
      return { ...seat(person, score, score + (index % 4)), role };
    }),
    questioner: WIF_PEOPLE.host,
    words: {
      civilianWord: summary.words!.civilianWord,
      undercoverWord: summary.words!.undercoverWord,
    },
    winner: "blank",
    reason: summary.reason,
    revealRoleOnDeath: false,
    events,
    ...patch,
  };
}

/** 早先的记录：没有发言顺位、总分、出局名单与平票候选，猜词的人也对不上席位。 */
export function oldFakerReplayRound(): FakerReplayRound {
  const round = fakerReplayRound();
  return {
    ...round,
    number: 1,
    questioner: null,
    seats: round.seats.map((item) => ({ ...item, total: null })),
    events: round.events.map((event) =>
      event.type === "description"
        ? { ...event, order: null, tieBreakIndex: null, supplementIndex: null }
        : event.type === "vote"
          ? { ...event, tieBreakCandidateIds: [] }
          : event
    ),
  };
}

// ==================== 猜歌 ====================

const songGuess = (
  person: { id: string },
  seconds: number,
  guessNumber: number,
  result: SongReplayRound["events"][number]["result"],
  answer: Partial<SongReplayRound["events"][number]> = {}
): SongReplayRound["events"][number] => ({
  type: "guess",
  at: at(seconds),
  playerId: person.id,
  guessNumber,
  result,
  song: null,
  anime: null,
  feedback: null,
  ...answer,
});

const songPart = (
  person: { id: string; name: string },
  part: SongReplayRound["seats"][number]["part"],
  score: number,
  total: number | null,
  record: [number, number] | null
): SongReplayRound["seats"][number] => ({
  ...seat(person, score, total),
  team: null,
  part,
  correctGuesses: record?.[0] ?? null,
  totalGuesses: record?.[1] ?? null,
});

/** 有人出题的一轮：猜错、超时、放弃、猜中都有。 */
export function songReplayRound(patch: Partial<SongReplayRound> = {}): SongReplayRound {
  const { title, artist, album, pictureUrl, releaseYear, language, encyclopedia } =
    SONG_ANSWER_DETAILS;
  return {
    game: "song",
    number: 4,
    startedAt: at(0),
    endedAt: at(96),
    omitted: 0,
    questionType: "song",
    automatic: false,
    maxGuesses: 6,
    skipped: false,
    solo: false,
    seats: [
      songPart(HOST, "submitter", 1, 7, [3, 12]),
      songPart(ME, "guessing", 3, 9, [4, 13]),
      songPart(PEACH, "guessing", 2, 6, [3, 15]),
      songPart(AZUMI, "guessing", 0, 2, [1, 11]),
    ],
    song: {
      title,
      artist,
      album,
      pictureUrl,
      releaseYear,
      language,
      tags: encyclopedia?.tags ?? [],
    },
    anime: null,
    difficulty: null,
    factors: [],
    events: [
      songGuess(PEACH, 14, 1, "wrong", {
        song: SONG_EVENING,
        feedback: {
          releaseYear: 2019,
          releaseYearDirection: "higher",
          popularity: 48,
          popularityDirection: "higher",
          languageMatch: false,
          sharedTags: [],
        },
      }),
      songGuess(ME, 21, 1, "wrong", {
        song: SONG_RAIN,
        feedback: {
          releaseYear: 2021,
          releaseYearDirection: "equal",
          popularity: 61,
          popularityDirection: "higher",
          languageMatch: true,
          sharedTags: ["J-Pop", "夏日"],
        },
      }),
      songGuess(AZUMI, 30, 1, "timeout"),
      songGuess(ME, 38, 2, "correct", { song: SONG_ANSWER_DETAILS }),
      songGuess(PEACH, 55, 2, "wrong", {
        song: SONG_GLASS,
        feedback: {
          releaseYear: 2018,
          releaseYearDirection: "higher",
          popularity: 88,
          popularityDirection: "lower",
          languageMatch: true,
          sharedTags: ["J-Pop"],
        },
      }),
      songGuess(PEACH, 71, 3, "correct", { song: SONG_ANSWER_DETAILS }),
      songGuess(AZUMI, 90, 2, "gaveUp"),
    ],
    ...patch,
  };
}

/** 一轮里放的歌：当时那一段与副歌。 */
export const songReplayAudio = (patch: Partial<SongReplayAudio> = {}): SongReplayAudio => ({
  url: SILENT_AUDIO,
  clip: { startTime: 69_000, endTime: 84_000 },
  chorus: { startTime: 60_000, endTime: 90_000 },
  ...patch,
});

/** 自动出题的猜番。 */
export const animeReplayRound = (): SongReplayRound =>
  songReplayRound({
    questionType: "anime",
    automatic: true,
    anime: {
      name: ANIME_ANSWER.name,
      nameCn: ANIME_ANSWER.nameCn,
      imageUrl: ANIME_ANSWER.imageUrl,
      year: ANIME_ANSWER.year,
      rating: ANIME_ANSWER.rating,
      tags: ANIME_ANSWER.tags,
    },
    seats: [
      songPart(HOST, "guessing", 0, 6, [3, 13]),
      songPart(ME, "guessing", 3, 9, [4, 13]),
      songPart(PEACH, "guessing", 0, 4, [2, 14]),
    ],
    events: [
      songGuess(HOST, 12, 1, "wrong", { anime: ANIME_SEARCH_RESULTS[1].nameCn }),
      songGuess(ME, 26, 1, "correct", { anime: ANIME_ANSWER.nameCn }),
      songGuess(PEACH, 44, 1, "wrong", { anime: ANIME_SEARCH_RESULTS[2].nameCn }),
    ],
  });

/** 早先的记录：没有总分、次数上限、封面与反馈，谁出的题也没记。 */
export const oldSongReplayRound = (): SongReplayRound => {
  const round = songReplayRound();
  return {
    ...round,
    number: 1,
    automatic: null,
    maxGuesses: null,
    seats: round.seats.map((item) => ({
      ...item,
      part: "guessing",
      total: null,
      correctGuesses: null,
      totalGuesses: null,
    })),
    song: { title: round.song!.title, artist: round.song!.artist, tags: [] },
    events: round.events.map((event) => ({ ...event, feedback: null })),
  };
};

// ==================== 猜角色 ====================

const CEE_ANSWER: CEECharacterKey = "nijika";

const ceeGuessEvent = (
  person: { id: string },
  key: CEECharacterKey,
  seconds: number,
  answer: CEECharacterKey = CEE_ANSWER
): CEEReplayRound["events"][number] => {
  const character = CEE_CHARACTERS[key];
  const feedback = ceeFeedback(character, CEE_CHARACTERS[answer], ceeSettings());
  const correct = key === answer;
  return {
    type: "guess",
    at: at(seconds),
    playerId: person.id,
    correct,
    partial: !correct && feedback.sharedAppearances.length > 0,
    syncRound: null,
    characterName: character.nameCn,
    character: {
      id: character.id,
      name: character.name,
      nameCn: character.nameCn,
      imageUrl: character.imageUrl,
    },
    feedback,
  };
};

const ceeSeat = (
  person: { id: string; name: string },
  score: number,
  total: number | null,
  rank: number | null
): CEEReplayRound["seats"][number] => ({
  ...seat(person, score, total),
  team: null,
  rank,
  detail:
    total === null
      ? null
      : { base: rank ? 3 : 0, firstGuess: 0, quickGuess: 0, partial: 0, setter: 0, reason: "" },
});

/** 四个人各猜各的：命中作品、猜中、超时、放弃都有。 */
export function ceeReplayRound(patch: Partial<CEEReplayRound> = {}): CEEReplayRound {
  return {
    game: "cee",
    number: 2,
    startedAt: at(0),
    endedAt: at(110),
    omitted: 0,
    rules: { syncMode: false, nonstopMode: false, maxAttempts: 8, clues: null },
    seats: [
      ceeSeat(HOST, 0, 5, null),
      ceeSeat(ME, 3, 8, 1),
      ceeSeat(PEACH, 0, 2, null),
      ceeSeat(AZUMI, 0, 4, null),
    ],
    setterId: null,
    answerName: CEE_CHARACTERS[CEE_ANSWER].nameCn,
    answer: CEE_CHARACTERS[CEE_ANSWER],
    events: [
      ceeGuessEvent(ME, "gojo", 9),
      ceeGuessEvent(PEACH, "yui", 14),
      ceeGuessEvent(HOST, "mio", 22),
      ceeGuessEvent(ME, "hitori", 34),
      { type: "timeout", at: at(45), playerIds: [AZUMI.id], used: 1 },
      ceeGuessEvent(PEACH, "kikuri", 58),
      ceeGuessEvent(AZUMI, "ikuyo", 70),
      { type: "surrender", at: at(88), playerIds: [HOST.id], used: 0 },
      ceeGuessEvent(ME, "nijika", 104),
    ],
    ...patch,
  };
}

/** 早先的记录：没有角色编号与次数上限，只剩名字。 */
export const oldCEEReplayRound = (): CEEReplayRound => {
  const round = ceeReplayRound();
  return {
    ...round,
    number: 1,
    rules: { ...round.rules, maxAttempts: null },
    answer: null,
    seats: round.seats.map((item) => ({ ...item, total: null, detail: null })),
    events: round.events.flatMap((event) =>
      event.type === "guess" ? [{ ...event, character: null, feedback: null }] : []
    ),
  };
};

// ==================== 排位 ====================

/** 三局：输一局、赢一局、加时平局之后决胜。 */
export function rankedReplay(): RankedReplay {
  const { seriesId, tier, self, opponent, games } = rankedSeries("won");
  return {
    seriesId,
    tier,
    endedAt: games.at(-1)!.endedAt,
    self: { name: self.name, points: self.points },
    opponent: { name: opponent.name, points: opponent.points, isBot: opponent.isBot },
    games,
  };
}

// ==================== 整份回放 ====================

const ROUNDS: Record<GameId, () => GameReplayRound[]> = {
  faker: () => [oldFakerReplayRound(), fakerReplayRound({ number: 2 })],
  song: () => [oldSongReplayRound(), songReplayRound({ number: 2 })],
  cee: () => [oldCEEReplayRound(), ceeReplayRound({ number: 2 })],
};

const MATCH_ID = "d4023f48-31fe-4144-88e3-e51babedab53";

export function matchReplay(
  game: GameId,
  rounds: GameReplayRound[] = ROUNDS[game]()
): { replay: GameReplay; rounds: GameReplayRound[] } {
  return {
    rounds,
    replay: {
      id: MATCH_ID,
      game,
      roomId: "1234",
      rounds: rounds.map(({ number, startedAt, endedAt, seats }) => ({
        number,
        startedAt,
        endedAt,
        players: seats.length,
      })),
    },
  };
}

/** 结算画面里「刚打完的这一回合」：指到 `matchReplay` 的最后一回合。 */
export const SETTLED_RECORD: RoundRecordRef = { id: MATCH_ID, round: 2 };

/** 给本人的座位补上账号：登录的人结算后才有回放可看。 */
export const signedInSeat = <P extends { id: string; account?: PlayerAccount }>(
  players: readonly P[],
  id: string
): P[] =>
  players.map((player) =>
    player.id === id ? { ...player, account: { userId: "u-story", image: null } } : player
  );

/** 登录的那位玩家的资料卡：玩家栏凭用户编号去读。 */
const SEAT_PROFILE: PublicProfile = {
  id: "u-story",
  name: ME.name,
  image: null,
  qqNumber: null,
  badges: [],
  equippedBadge: null,
};

/** 桩住一份回放的接口，连同房间里登录玩家的资料。 */
export function stubReplay(game: GameId): () => void {
  const { replay, rounds } = matchReplay(game);
  return stubApi({
    "replays/get": replay,
    "replays/round": (input: unknown) => rounds[(input as { number: number }).number - 1],
    "replays/songAudio": songReplayAudio(),
    "replays/characterImage": { imageUrl: null },
    "account/publicProfile": SEAT_PROFILE,
  });
}

const item = (
  id: string,
  game: GameId,
  roundCount: number,
  hoursAgo: number,
  scores: [{ name: string }, number][]
): GameReplayItem => ({
  id,
  game,
  roomId: "1234",
  roundCount,
  startedAt: STORY_EPOCH - hoursAgo * 3_600_000,
  endedAt: STORY_EPOCH - hoursAgo * 3_600_000 + roundCount * 240_000,
  players: scores.map(([person, score]) => ({ name: person.name, score, self: person === ME })),
});

/** 「我的对局」：三款游戏混着，人多人少、名字长短都有。 */
export const REPLAY_ITEMS: GameReplayItem[] = [
  item("match-1", "faker", 3, 1, [
    [PEACH, 7],
    [ME, 6],
    [KANADE, 4],
    [AZUMI, 3],
    [KITA, 2],
    [HOST, 2],
  ]),
  item("match-2", "song", 8, 3, [
    [ME, 21],
    [HOST, 17],
    [PEACH, 9],
  ]),
  item("match-3", "cee", 5, 26, [
    [WIF_PEOPLE.long, 14],
    [ME, 11],
  ]),
  item("match-4", "song", 1, 49, [[ME, 3]]),
  item("match-5", "faker", 6, 50, [
    [ME, 12],
    [HOST, 9],
    [KITA, 9],
    [PEACH, 8],
    [WIF_PEOPLE.long, 5],
    [AZUMI, 1],
    [KANADE, 0],
  ]),
];
