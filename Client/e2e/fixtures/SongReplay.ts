import type { GameReplay, GameReplayItem, SongReplayRound } from "@bakagame/shared";

// 一场两轮的猜歌回放，形状与回放接口的响应一致。故事夹具会连带加载应用代码，用例进程里跑不起来，这里自带一份。

const START = Date.parse("2026-09-27T12:00:00Z");
const at = (seconds: number) => START + seconds * 1000;

export const REPLAY_SONG_TITLE = "月見ソーダ";

const seat = (
  id: string,
  name: string,
  part: SongReplayRound["seats"][number]["part"],
  score: number,
  total: number
): SongReplayRound["seats"][number] => ({
  id,
  name,
  part,
  score,
  total,
  team: null,
  correctGuesses: 1,
  totalGuesses: 3,
});

const guess = (
  playerId: string,
  second: number,
  guessNumber: number,
  result: SongReplayRound["events"][number]["result"]
): SongReplayRound["events"][number] => ({
  type: "guess",
  at: second,
  playerId,
  guessNumber,
  result,
  song: null,
  anime: null,
  feedback: null,
});

/** 两人猜、一人出题：先猜错一次，再先后猜中。 */
const round = (number: number): SongReplayRound => {
  const second = (value: number) => at((number - 1) * 120 + value);
  return {
    game: "song",
    number,
    startedAt: second(0),
    endedAt: second(60),
    omitted: 0,
    questionType: "song",
    automatic: false,
    maxGuesses: 6,
    skipped: false,
    solo: false,
    seats: [
      seat("host", "小布丁", "submitter", 1, number),
      seat("me", "海豹", "guessing", 3, number * 3),
      seat("peach", "桃子", "guessing", 2, number * 2),
    ],
    song: {
      title: REPLAY_SONG_TITLE,
      artist: "夜行ラジオ",
      releaseYear: 2021,
      language: "日语",
      tags: ["J-Pop"],
    },
    anime: null,
    difficulty: null,
    factors: [],
    events: [
      guess("peach", second(12), 1, "wrong"),
      guess("me", second(20), 1, "correct"),
      guess("peach", second(41), 2, "correct"),
    ],
  };
};

export const REPLAY_ROUNDS = [round(1), round(2)];

export const REPLAY: GameReplay = {
  id: "match-story",
  game: "song",
  roomId: "1234",
  rounds: REPLAY_ROUNDS.map(({ number, startedAt, endedAt, seats }) => ({
    number,
    startedAt,
    endedAt,
    players: seats.length,
  })),
};

/** 「我的对局」里这一场对应的那一行。 */
export const REPLAY_ITEM: GameReplayItem = {
  id: REPLAY.id,
  game: "song",
  roomId: REPLAY.roomId,
  roundCount: REPLAY_ROUNDS.length,
  startedAt: REPLAY_ROUNDS[0].startedAt,
  endedAt: REPLAY_ROUNDS[1].endedAt,
  players: [
    { name: "海豹", score: 6, self: true },
    { name: "桃子", score: 4, self: false },
    { name: "小布丁", score: 2, self: false },
  ],
};
