import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import type { CEECompetitionClues, CEEGuess } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { STORY_PLAYERS } from "@/stories/fixtures/Common";
import { STORY_CLUES, ceeGuess, ceeWithClues } from "@/stories/fixtures/CEE";
import { competitionColumns } from "./CEEComparison";
import { CEEFeedbackTable } from "./CEEFeedbackTable";

const [HOST, ME, PEACH] = STORY_PLAYERS;

/** 答案是伊地知虹夏：同作品角色作品数与年份相同、标签部分命中，跨作品角色多为远档，最后一次猜中。 */
const ROUND: CEEGuess[] = [
  ceeGuess({ player: ME, character: "gojo", at: 10 }, "nijika"),
  ceeGuess({ player: PEACH, character: "yui", at: 22 }, "nijika"),
  ceeGuess({ player: ME, character: "ryo", at: 31 }, "nijika"),
  ceeGuess({ player: HOST, character: "ikuyo", at: 40 }, "nijika"),
  ceeGuess({ player: PEACH, character: "nijika", at: 52 }, "nijika"),
];

/** 未知性别与评分、被他人先发现的标签以及游戏专属标签。 */
const EDGE_CASES: CEEGuess[] = [
  {
    ...ROUND[2]!,
    id: "edge",
    feedback: {
      ...ROUND[2]!.feedback,
      gender: { value: "?", comparison: "?" },
      rating: { value: -1, comparison: "?" },
      tags: ROUND[2]!.feedback.tags.map((tag, index) =>
        index === 1 ? { ...tag, text: "???", matched: false, hidden: true } : tag
      ),
      extraTags: [
        {
          section: "乐队担当",
          tags: [
            { text: "贝斯", matched: false },
            { text: "作曲", matched: true },
          ],
        },
      ],
    },
  },
];

/** 共同作品与游戏专属标签各种多少：只有一部、放不下两行、分区多、一个分区里取值多。 */
const works = (...names: string[]) =>
  names.map((nameCn, index) => ({ id: index + 1, name: nameCn, nameCn }));
const spec = (section: string, ...tags: string[]) => ({
  section,
  tags: tags.map((tag) => {
    const matched = tag.startsWith("*");
    return { text: matched ? tag.slice(1) : tag, matched };
  }),
});
const CLUES: CEEGuess[] = [
  {
    ...ROUND[0]!,
    id: "clues-values",
    feedback: {
      ...ROUND[0]!.feedback,
      sharedAppearances: [],
      extraTags: [
        spec("稀有度", "3星", "4星", "*5星"),
        spec("属性", "中立", "*善", "地"),
        spec("职阶", "*Rider", "Lancer"),
        spec("宝具", "蓝卡", "*对军", "解除强化", "提升NP", "*眩晕"),
      ],
    },
  },
  {
    ...ROUND[3]!,
    id: "clues-many",
    feedback: {
      ...ROUND[3]!.feedback,
      sharedAppearances: works(
        "BanG Dream!",
        "BanG Dream! 第二季",
        "BanG Dream! 第三季",
        "BanG Dream! 少女乐团派对！",
        "剧场版 BanG Dream! FILM LIVE",
        "剧场版 BanG Dream! FILM LIVE 2nd Stage",
        "剧场版 BanG Dream! Episode of Roselia Ⅰ：约定",
        "剧场版 BanG Dream! Episode of Roselia Ⅱ：Song I am.",
        "剧场版 BanG Dream! Poppin'Dream!"
      ),
      extraTags: [
        spec("乐队", "Poppin'Party"),
        spec("担当", "*吉他手", "主唱"),
        spec("学校", "*花咲川女子学园"),
      ],
    },
  },
  {
    ...ROUND[2]!,
    id: "clues-one",
    feedback: { ...ROUND[2]!.feedback, sharedAppearances: works("孤独摇滚！"), extraTags: [] },
  },
];

const meta = {
  title: "CEE/CEEFeedbackTable",
  component: CEEFeedbackTable,
  args: { guesses: ROUND, showRound: false },
  // 与 1440 宽房间页的游戏区同宽：表格在区内横向滚动，角色列贴住左缘。
  decorators: [
    (Story) => (
      <div className="w-[36rem] max-w-full">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof CEEFeedbackTable>;

export default meta;
type Story = StoryObj<typeof meta>;

export const AllTones: Story = { name: "一局猜测 · 全部档位" };

/** 逐条到达：挂载时只有第一条，点按钮再来一条，新行逐格翻开；最后一条猜中，所有格同时翻开。 */
function ArrivingGuesses(props: React.ComponentProps<typeof CEEFeedbackTable>) {
  const [count, setCount] = useState(1);
  return (
    <div className="space-y-3">
      <Button
        type="button"
        size="sm"
        disabled={count >= props.guesses.length}
        onClick={() => setCount((current) => current + 1)}
      >
        下一次猜测
      </Button>
      <CEEFeedbackTable {...props} guesses={props.guesses.slice(0, count)} />
    </div>
  );
}

export const Arriving: Story = {
  name: "新猜测逐格翻开",
  render: (args) => <ArrivingGuesses {...args} />,
};

export const SyncRounds: Story = {
  name: "同步模式 · 标出轮次",
  args: {
    showRound: true,
    guesses: ROUND.slice(0, 3).map((guess, index) => ({ ...guess, syncRound: index + 1 })),
  },
};

export const Clues: Story = { name: "共同作品与专属标签", args: { guesses: CLUES } };

/** 手机宽度：线索行落在标签下面，占满整宽。 */
export const CluesNarrow: Story = {
  name: "窄容器 · 共同作品与专属标签",
  args: { guesses: CLUES },
  decorators: [
    (Story) => (
      <div className="w-[19rem] max-w-full">
        <Story />
      </div>
    ),
  ],
};

export const EdgeCases: Story = { name: "未知性别、评分与隐藏标签", args: { guesses: EDGE_CASES } };

const under = (clues: CEECompetitionClues) => ({
  columns: competitionColumns(clues),
  guesses: ROUND.map((guess) => ceeWithClues(guess, clues)),
});
const ALL_CLUES: CEECompetitionClues = { gender: true, year: true, rating: true, popularity: true };
const NO_CLUES: CEECompetitionClues = {
  gender: false,
  year: false,
  rating: false,
  popularity: false,
};

/** 比赛线索只去掉没放行的格子，剩下的仍在原来的位置；没有标签列，角色列吃掉余下的宽度。 */
export const AllClues: Story = { name: "比赛线索 · 四项全开", args: under(ALL_CLUES) };

export const SomeClues: Story = { name: "比赛线索 · 只给部分", args: under(STORY_CLUES) };

export const NoClues: Story = { name: "比赛线索 · 全部关闭", args: under(NO_CLUES) };

export const CluesPending: Story = {
  name: "比赛线索 · 尚无猜测",
  args: { columns: competitionColumns(STORY_CLUES), guesses: [] },
};

export const NarrowClues: Story = {
  name: "比赛线索 · 窄容器",
  args: under(ALL_CLUES),
  decorators: [
    (Story) => (
      <div className="w-[20rem]">
        <Story />
      </div>
    ),
  ],
};

/** 赛事里的两种特殊行：猜了已锁系列的不给线索；猜中了但答案没公布的只说有人猜中。 */
export const Concealed: Story = {
  name: "没有线索与暂不公开的猜测",
  args: {
    guesses: [
      ROUND[0]!,
      {
        ...ROUND[1]!,
        feedback: null,
        mark: "系列已锁",
        blank: "已锁的系列不给线索，这次照常算一次机会",
      },
      { ...ROUND[2]!, mark: "同系列" },
      { ...ROUND[4]!, character: null, feedback: null, blank: "公布答案后显示" },
    ],
  },
};

/** 手机宽度：容器窄于 30rem 时收起头像、收窄角色列。 */
export const Narrow: Story = {
  name: "窄容器 · 收起头像",
  decorators: [
    (Story) => (
      <div className="w-[20rem]">
        <Story />
      </div>
    ),
  ],
};

export const Empty: Story = { name: "尚无猜测", args: { guesses: [] } };
