import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn, screen } from "storybook/test";
import type { GameRecordDetail } from "@bakagame/shared";
import { dropFocus, findDialog } from "@/stories/PlayHelpers";
import { installAdmin } from "@/stories/fixtures/Admin";
import {
  ADMIN_GAME_RECORDS,
  ADMIN_MARATHON_RECORD,
  ADMIN_SCORELESS_RECORD,
  ADMIN_SOLO_RECORD,
} from "@/stories/fixtures/AdminGameRecords";
import { GameRecordDialog } from "./GameRecordDialog";

/** 对局笔录：名次、每回合的战报与经过。三款游戏同一副骨架。 */
const meta = {
  title: "Admin/GameRecordDialog",
  component: GameRecordDialog,
  tags: ["overlay"],
  args: { id: "record", onClose: fn() },
} satisfies Meta<typeof GameRecordDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

const showing = (record: GameRecordDetail | "pending" | "error") => () =>
  installAdmin({ "admin/games/get": record });

const settled = async () => {
  await (await findDialog()).findByRole("button", { name: /第 1 回合/ });
  dropFocus();
};

const expandAll: Story["play"] = async ({ userEvent }) => {
  await userEvent.click(await (await findDialog()).findByRole("button", { name: "全部展开" }));
  dropFocus();
};

export const Song: Story = {
  name: "猜歌",
  beforeEach: showing(ADMIN_GAME_RECORDS.song),
  play: settled,
};

export const Faker: Story = {
  name: "谁是卧底",
  beforeEach: showing(ADMIN_GAME_RECORDS.faker),
  play: settled,
};

export const Character: Story = {
  name: "那个游戏",
  beforeEach: showing(ADMIN_GAME_RECORDS.cee),
  play: settled,
};

export const Expanded: Story = {
  name: "全部展开",
  beforeEach: showing(ADMIN_GAME_RECORDS.faker),
  play: expandAll,
};

export const Solo: Story = {
  name: "单人局",
  beforeEach: showing(ADMIN_SOLO_RECORD),
  play: settled,
};

export const Scoreless: Story = {
  name: "没有人得分",
  beforeEach: showing(ADMIN_SCORELESS_RECORD),
  play: settled,
};

/** 旧记录：摘要与事件的字段都读不懂，照样打得开。 */
export const Unreadable: Story = {
  name: "读不懂的旧记录",
  beforeEach: showing({
    ...ADMIN_GAME_RECORDS.song,
    roundCount: 5,
    rounds: ADMIN_GAME_RECORDS.song.rounds.map((round, index) => ({
      ...round,
      summary: index ? { song: "旧格式" } : round.summary,
      players: index ? [] : round.players,
    })),
    timeline: ADMIN_GAME_RECORDS.song.timeline.map((event) => ({ ...event, type: "legacy" })),
  }),
  play: settled,
};

export const NoRounds: Story = {
  name: "没有回合",
  beforeEach: showing({ ...ADMIN_GAME_RECORDS.cee, rounds: [], timeline: [] }),
  play: async () => {
    await screen.findByText("这一局没有留下回合记录");
  },
};

/** 40 回合、每回合 30 条，点「全部展开」看卡不卡。 */
export const Marathon: Story = {
  name: "40 回合",
  beforeEach: showing(ADMIN_MARATHON_RECORD),
  play: settled,
};

export const Loading: Story = {
  name: "加载中",
  beforeEach: showing("pending"),
};

export const Failed: Story = {
  name: "读取失败",
  beforeEach: showing("error"),
  play: async () => {
    await screen.findByText("这一局没有读出来");
  },
};
