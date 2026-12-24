import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { GameReplayRound } from "@bakagame/shared";
import { StubDenial, stubApi, type StubReply } from "@/stories/fixtures/Account";
import {
  animeReplayRound,
  ceeReplayRound,
  fakerReplayRound,
  matchReplay,
  oldCEEReplayRound,
  oldFakerReplayRound,
  oldSongReplayRound,
  songReplayAudio,
  songReplayRound,
} from "@/stories/fixtures/Replay";
import { dropFocus } from "@/stories/PlayHelpers";
import { MatchReplay } from "./MatchReplay";
import { loadReplayKit, type ReplayKit } from "./ReplayKits";

interface StoryArgs {
  /** 从早到晚的几回合。 */
  rounds: GameReplayRound[];
  /** 停在第几回合（从 0 数）；默认最后一回合。 */
  chapter?: number;
  /** 停在第几步；负数从末尾倒着数，-1 是揭晓。 */
  step: number;
  /** 回合详情接口的答复；默认给 `rounds` 里对应的那一回合。 */
  reply?: StubReply;
  /** 取歌接口的答复；默认取得到。 */
  sound?: StubReply;
}

/** 正片走真实的取数：概览直接给，回合详情由故事桩住接口。 */
function StoryTheater({
  rounds,
  step,
  kit,
  chapter = rounds.length - 1,
}: StoryArgs & { kit: ReplayKit }) {
  const [match] = useState(() =>
    matchReplay(
      rounds[0].game,
      rounds.map((round, index) => ({ ...round, number: index + 1 }))
    )
  );
  const last = kit.build(match.rounds[chapter]).moments.length;
  return (
    <div className="h-screen">
      <MatchReplay
        replay={match.replay}
        kit={kit}
        start={{ chapter, step: step < 0 ? last + 1 + step : step, playing: false }}
        onLeave={() => {}}
      />
    </div>
  );
}

/**
 * 三款游戏的放映：真实的房间骨架、阶段组件与玩家栏，由记录驱动，底下是放映条。
 * 揭晓之前默认不亮答案；「看身份」「看答案」从头就亮。
 */
const meta = {
  title: "对局回放/放映",
  tags: ["page"],
  parameters: { layout: "fullscreen" },
  args: { rounds: [songReplayRound()], step: 1 },
  // 各游戏的舞台是单独的分片：先取到再出故事，点按钮的步骤不用跟下载赛跑
  loaders: [async ({ args }) => ({ kit: await loadReplayKit(args.rounds[0].game) })],
  render: (args, { loaded }) => <StoryTheater {...args} kit={(loaded as { kit: ReplayKit }).kit} />,
  beforeEach: ({ args }) =>
    stubApi({
      "replays/round":
        args.reply ??
        ((input: unknown) => {
          const { number } = input as { number: number };
          return { ...args.rounds[number - 1], number };
        }),
      "replays/songAudio": args.sound ?? songReplayAudio(),
      "replays/characterImage": { imageUrl: null },
    }),
} satisfies Meta<StoryArgs>;

export default meta;
type Story = StoryObj<typeof meta>;

const showAnswer =
  (name: string): Story["play"] =>
  async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name }));
    dropFocus();
  };

const faker = [oldFakerReplayRound(), fakerReplayRound()];
const song = [oldSongReplayRound(), animeReplayRound(), songReplayRound()];
const cee = [oldCEEReplayRound(), ceeReplayRound()];

export const Opening: Story = { name: "开场字卡", args: { rounds: faker, step: 0 } };
export const FakerSpeech: Story = { name: "谁是卧底 · 发言", args: { rounds: faker, step: 6 } };
export const FakerRoles: Story = {
  name: "谁是卧底 · 看身份",
  args: { rounds: faker, step: 6 },
  play: showAnswer("看身份"),
};
export const FakerVoting: Story = { name: "谁是卧底 · 投票", args: { rounds: faker, step: 11 } };
export const FakerVoteResult: Story = {
  name: "谁是卧底 · 投票结果",
  args: { rounds: faker, step: 12 },
};
export const FakerNight: Story = { name: "谁是卧底 · 夜晚", args: { rounds: faker, step: 13 } };
export const FakerBlankGuess: Story = {
  name: "谁是卧底 · 白板猜词",
  args: { rounds: faker, step: -3 },
};
export const FakerReveal: Story = { name: "谁是卧底 · 揭晓", args: { rounds: faker, step: -1 } };
export const FakerOld: Story = {
  name: "谁是卧底 · 早先的记录",
  args: { rounds: [oldFakerReplayRound()], step: -1 },
};

export const SongPlaying: Story = { name: "猜歌 · 作答", args: { rounds: song, step: 6 } };
export const SongAnswerShown: Story = {
  name: "猜歌 · 看答案",
  args: { rounds: song, step: 6 },
  play: showAnswer("看答案"),
};
/** 取不到歌只影响声音：画面照走，原因与重试摆在题目卡顶上。 */
export const SongSilent: Story = {
  name: "猜歌 · 歌放不出来",
  args: {
    rounds: song,
    step: 6,
    sound: new StubDenial("SONG_UNAVAILABLE", 503, "这首歌现在放不出来"),
  },
};
export const SongReveal: Story = { name: "猜歌 · 揭晓", args: { rounds: song, step: -1 } };
export const AnimeReveal: Story = {
  name: "猜番 · 揭晓",
  args: { rounds: [animeReplayRound()], step: -1 },
};
export const SongSolo: Story = {
  name: "猜歌 · 单人",
  args: {
    rounds: [
      songReplayRound({
        solo: true,
        automatic: true,
        seats: songReplayRound().seats.slice(1, 2),
        events: songReplayRound().events.filter(
          ({ playerId }) => playerId === songReplayRound().seats[1].id
        ),
      }),
    ],
    step: 3,
  },
};
/** 早先的对局没有记下当时的片段，猜的时候放的是副歌。 */
export const SongOldPlaying: Story = {
  name: "猜歌 · 早先的记录 · 作答",
  args: { rounds: [oldSongReplayRound()], step: 4, sound: songReplayAudio({ clip: null }) },
};
export const SongOld: Story = {
  name: "猜歌 · 早先的记录",
  args: { rounds: [oldSongReplayRound()], step: -1 },
};

export const CEEGuessing: Story = { name: "那个游戏 · 猜测", args: { rounds: cee, step: 8 } };
export const CEESolved: Story = { name: "那个游戏 · 猜中", args: { rounds: cee, step: -2 } };
export const CEEAnswerShown: Story = {
  name: "那个游戏 · 看答案",
  args: { rounds: cee, step: -2 },
  play: showAnswer("看答案"),
};
export const CEEReveal: Story = { name: "那个游戏 · 揭晓", args: { rounds: cee, step: -1 } };
export const CEEOld: Story = {
  name: "那个游戏 · 早先的记录",
  args: { rounds: [oldCEEReplayRound()], step: 6 },
};

/** 一间房打了很多回合：进度条排不下，只画前后几段。 */
export const ManyRounds: Story = {
  name: "回合很多",
  args: { rounds: Array.from({ length: 60 }, () => songReplayRound()), step: 6, chapter: 41 },
};

/** 停在一回合的末尾、后面还有：放映条上方给出去处。 */
export const ChapterDone: Story = {
  name: "放完一回合",
  args: { rounds: [songReplayRound(), songReplayRound()], step: -1, chapter: 0 },
};

export const Loading: Story = {
  name: "正在读取",
  args: { rounds: cee, step: 0, reply: "pending" },
};
export const Failed: Story = {
  name: "没有读出来",
  args: { rounds: song, step: 0, reply: "error" },
};
export const Truncated: Story = {
  name: "记录不完整",
  args: { rounds: [ceeReplayRound({ omitted: 12 })], step: -2 },
};
