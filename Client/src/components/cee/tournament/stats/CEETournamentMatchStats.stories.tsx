import type { Meta, StoryObj } from "@storybook/react-vite";
import { matchStatTeams } from "@/lib/tournament/Stats";
import { matchScene, rating11Stats } from "@/stories/fixtures/CEETournament";
import { CEETournamentMatchStats } from "./CEETournamentMatchStats";

const meta = {
  title: "锦标赛/本场数据",
  component: CEETournamentMatchStats,
  tags: ["page"],
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <div className="p-4">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof CEETournamentMatchStats>;
export default meta;
type Story = StoryObj<typeof meta>;

const duel = matchScene("finished");
const solo = matchScene("brawlFinished");
const third = { id: "third", name: "海风与夏日观测小队" };
const members = solo.seats.slice(0, 2);
const extra = solo.stats!.lines.filter(([id]) => members.some((seat) => seat.id === id));

export const 三队混战: Story = {
  args: {
    stats: {
      ...duel.stats!,
      games: [],
      lines: [
        ...duel.stats!.lines,
        ...extra.map(([id, , ...values]): (typeof extra)[number] => [id, third.id, ...values]),
      ],
    },
    teams: matchStatTeams([...duel.entrants, third], {
      ranking: [[third.id], [duel.entrants[1]!.id], [duel.entrants[0]!.id]],
    }),
    nameOf: (id) => [...duel.seats, ...members].find((seat) => seat.id === id)?.label,
    subNoteOf: (id) => (id === members[0]!.id ? "代 水色信笺" : undefined),
    finished: true,
    exhibition: false,
  },
};

export const 新版评分: Story = {
  args: {
    stats: rating11Stats(duel.stats!),
    teams: matchStatTeams(duel.entrants, duel.result),
    nameOf: (id) => duel.seats.find((seat) => seat.id === id)?.label,
    finished: true,
    exhibition: false,
  },
};

export const 个人混战: Story = {
  args: {
    stats: solo.stats!,
    teams: null,
    nameOf: (id) => solo.seats.find((seat) => seat.id === id)?.label,
    finished: true,
    exhibition: false,
  },
};
