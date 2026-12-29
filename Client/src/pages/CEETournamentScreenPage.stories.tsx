import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { tournamentScreenPath } from "@/lib/tournament/Labels";
import {
  crowded,
  freshQuestion,
  matchScene,
  timeUp,
  type MatchMoment,
} from "@/stories/fixtures/CEETournament";
import { dropped, presetCEE, presetCEETournament, watched } from "@/stories/StorePresets";
import CEETournamentScreenPage from "./CEETournamentScreenPage";

const meta = {
  title: "页面/CEE 锦标赛/直播画面",
  component: CEETournamentScreenPage,
  tags: ["page"],
  parameters: { layout: "fullscreen" },
  beforeEach: () => presetCEE({ connected: true }),
} satisfies Meta<typeof CEETournamentScreenPage>;
export default meta;
type Story = StoryObj<typeof meta>;

const showing = (
  moment: MatchMoment,
  alter: (match: CEETournamentMatchView) => CEETournamentMatchView = (match) => match
): Story => {
  const { tournamentId, id } = matchScene(moment);
  return {
    parameters: {
      router: {
        route: tournamentScreenPath(tournamentId, id),
        path: tournamentScreenPath(":tournamentId", ":matchId"),
      },
    },
    beforeEach: () => presetCEETournament({ match: watched(alter(matchScene(moment))) }),
  };
};

export const 还没人猜: Story = showing("director", freshQuestion);
export const 断线: Story = {
  ...showing("director"),
  beforeEach: () => {
    presetCEE({ connected: false });
    return presetCEETournament({ match: dropped((at) => matchScene("director", at)) });
  },
};
export const 答题中: Story = showing("director");
export const X光: Story = showing("xray");
export const 一题结束: Story = showing("settled");
export const 作答不公开: Story = showing("hidden");
export const 还没开打: Story = showing("before");
export const 打完: Story = showing("finished");
export const 混战: Story = showing("brawl");
export const 混战还没人猜: Story = showing("brawl", freshQuestion);
export const 十二人混战还没人猜: Story = showing("clock", (match) =>
  freshQuestion(crowded(match, 12))
);
export const 总计时混战: Story = showing("clock");
export const 总时间到了还在答: Story = showing("clock", timeUp);
export const 十二人混战: Story = showing("clock", (match) => crowded(match, 12));
export const 十六人混战: Story = showing("clock", (match) => crowded(match, 16));
/** 第一题之前：各方都是零分、并列第一，规则写在榜的旁边。 */
export const 十六人混战还没开打: Story = showing("clock", (match) => {
  const { board, ...rest } = crowded(match, 16);
  return {
    ...rest,
    question: null,
    entrants: rest.entrants.map((entrant) => ({
      ...entrant,
      status: "waiting",
      attempts: null,
      deadlineAt: null,
    })),
    board: {
      ...board,
      questions: 0,
      clock: board.clock && { ...board.clock, usedMs: 0, runningSince: null },
      rows: board.rows.map((row) => ({ ...row, rank: 1, score: 0, hits: 0, matchPoint: false })),
    },
  };
});
/** 即使视图带队聊与全场聊天数据，对外直播画面也绝不显示聊天内容。 */
export const 带聊天数据的大屏: Story = {
  ...showing("xray", (match) => ({
    ...match,
    chat: {
      channel: "all",
      messages: [
        {
          id: "screen-secret",
          createdAt: Date.now(),
          channel: "team",
          memberId: "p1",
          label: "选手甲",
          role: "player",
          entrantId: match.entrants[0]!.id,
          text: "绝密队内战术消息",
        },
        {
          id: "screen-pub",
          createdAt: Date.now(),
          channel: "all",
          memberId: "r1",
          label: "小岚",
          role: "referee",
          entrantId: null,
          text: "全场可见裁判提醒",
        },
      ],
    },
  })),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole("region", { name: "比分" });
    await expect(canvas.queryByRole("region", { name: "对局聊天" })).toBeNull();
    await expect(canvas.queryByText("绝密队内战术消息")).toBeNull();
    await expect(canvas.queryByText("全场可见裁判提醒")).toBeNull();
  },
};
