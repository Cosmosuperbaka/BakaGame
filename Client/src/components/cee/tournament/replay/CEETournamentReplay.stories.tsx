import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { replayScene } from "@/stories/fixtures/CEETournament";
import { CEETournamentReplayTheater } from "./CEETournamentReplayTheater";

const duel = replayScene("duel");
const brawl = replayScene("brawl");
const readFrom =
  ({ questions }: typeof duel) =>
  async (number: number) =>
    questions.find((question) => question.number === number)!;
const chapterOf = ({ log }: typeof duel, number: number) =>
  log.questions.findIndex((question) => question.number === number);
const last = { chapter: duel.log.questions.length - 1, step: 999, playing: false };

/** 锦标赛的放映：一题一章，比分板与作答跟着步骤走。 */
const meta = {
  title: "对局回放/锦标赛",
  component: CEETournamentReplayTheater,
  tags: ["page"],
  parameters: { layout: "fullscreen" },
  args: { log: duel.log, read: readFrom(duel), onLeave: () => {} },
  decorators: [
    (Story) => (
      <div className="h-screen">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof CEETournamentReplayTheater>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Opening: Story = {
  name: "开场",
  args: { start: { chapter: 1, step: 0, playing: false } },
};
export const Playing: Story = {
  name: "答题中",
  args: { start: { chapter: 1, step: 5, playing: false } },
};
export const Paused: Story = {
  name: "暂停",
  args: {
    start: {
      chapter: 0,
      step: 2 + duel.questions[0]!.steps.findIndex(({ type }) => type === "paused"),
      playing: false,
    },
  },
};
export const Reveal: Story = {
  name: "一题揭晓",
  args: { start: { chapter: 0, step: 999, playing: false } },
};
export const Voided: Story = {
  name: "作废的一题",
  args: { start: { chapter: chapterOf(duel, 3), step: 999, playing: false } },
};
export const Finished: Story = { name: "打完整场", args: { start: last } };
export const Brawl: Story = {
  name: "混战 · 答题中",
  args: {
    log: brawl.log,
    read: readFrom(brawl),
    start: { chapter: 1, step: 9, playing: false },
  },
};
export const BrawlFinished: Story = {
  name: "混战 · 打完整场",
  args: {
    log: brawl.log,
    read: readFrom(brawl),
    start: { chapter: brawl.log.questions.length - 1, step: 999, playing: false },
  },
};
export const Loading: Story = {
  name: "读取中",
  args: { read: () => new Promise<never>(() => {}) },
};
export const Failed: Story = {
  name: "读取失败",
  args: { read: () => Promise.reject(new Error("对局记录暂时读不出来，请稍后再试")) },
};
export const NoChatLeak: Story = {
  name: "回放不显示聊天",
  args: {
    log: {
      ...duel.log,
      match: {
        ...duel.log.match,
        chat: {
          channel: "all",
          messages: [
            {
              id: "replay-secret",
              createdAt: Date.now(),
              channel: "team",
              memberId: "p1",
              label: "选手甲",
              role: "player",
              entrantId: duel.log.match.entrants[0]!.id,
              text: "绝密回放队聊",
            },
            {
              id: "replay-pub",
              createdAt: Date.now(),
              channel: "all",
              memberId: "r1",
              label: "小岚",
              role: "referee",
              entrantId: null,
              text: "全场回放公告",
            },
          ],
        },
      },
    },
    start: { chapter: 1, step: 5, playing: false },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole("region", { name: "比分" });
    await expect(canvas.queryByRole("region", { name: "对局聊天" })).toBeNull();
    await expect(canvas.queryByText("绝密回放队聊")).toBeNull();
    await expect(canvas.queryByText("全场回放公告")).toBeNull();
  },
};
