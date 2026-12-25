import type { Meta, StoryObj } from "@storybook/react-vite";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { matchScene, signedRulings } from "@/stories/fixtures/CEETournament";
import { CEETournamentRulingLog } from "./CEETournamentRulingLog";

const meta = {
  title: "锦标赛/裁判记录",
  component: CEETournamentRulingLog,
  decorators: [
    (Story) => (
      <div className="mx-auto max-w-3xl p-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof CEETournamentRulingLog>;
export default meta;
type Story = StoryObj<typeof meta>;

/** 除了不等人与作废，再添上清空系列、裁定与改判各一条。 */
const everything = (): CEETournamentMatchView => {
  const match = signedRulings(matchScene("finished"));
  const [first, second] = match.entrants.map(({ id }) => id) as [string, string];
  const after = { at: match.rulings.at(-1)!.at, number: null };
  const minute = 60_000;
  return {
    ...match,
    rulings: [
      ...match.rulings,
      {
        kind: "resetBans",
        at: after.at + 4 * minute,
        number: 21,
        note: null,
        ranking: null,
        by: ["周末", "小岚"],
      },
      {
        ...after,
        kind: "award",
        at: after.at + 30 * minute,
        note: "对手的网络恢复不了，双方同意不再等",
        ranking: [[first], [second]],
        by: ["小岚", "周末"],
      },
      {
        ...after,
        kind: "reaward",
        at: after.at + 90 * minute,
        note: "赛后核对录像，最后一题应当算猜中",
        ranking: [[second], [first]],
        by: ["清酒馆主"],
      },
    ],
  };
};

export const 工作人员看到的: Story = { args: { match: everything() } };
export const 其他人看到的: Story = { args: { match: matchScene("finished") } };
