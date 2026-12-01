import type { GameReplay } from "@bakagame/shared";
import { STORY_EPOCH, STORY_PLAYERS } from "./Common";

const [host, player] = STORY_PLAYERS;

export const SONG_REPLAY: GameReplay = {
  game: "song",
  roomId: "1234",
  rounds: [
    {
      number: 1,
      startedAt: STORY_EPOCH,
      endedAt: STORY_EPOCH + 60000,
      events: [
        { at: STORY_EPOCH + 12000, title: "提交猜测", detail: `${host.name} 猜了《起风了》` },
        { at: STORY_EPOCH + 45000, title: "猜中歌曲", detail: `${player.name} 猜中了《晴天》` },
      ],
      result: "本回合歌曲为《晴天》",
      scores: [
        { name: player.name, score: 2 },
        { name: host.name, score: 0 },
      ],
    },
    {
      number: 3,
      startedAt: STORY_EPOCH + 180000,
      endedAt: STORY_EPOCH + 240000,
      events: [],
      result: "本回合无人猜中",
      scores: [],
    },
  ],
};
