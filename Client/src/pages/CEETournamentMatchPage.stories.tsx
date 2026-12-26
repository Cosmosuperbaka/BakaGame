import type { Meta, StoryObj } from "@storybook/react-vite";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { tournamentMatchPath } from "@/lib/tournament/Labels";
import { presetAccount, STORY_PROFILE } from "@/stories/fixtures/Account";
import {
  freshQuestion,
  matchScene,
  seatedBefore,
  type MatchMoment,
} from "@/stories/fixtures/CEETournament";
import { dropped, presetCEE, presetCEETournament, watched } from "@/stories/StorePresets";
import CEETournamentMatchPage from "./CEETournamentMatchPage";

const meta = {
  title: "页面/CEE 锦标赛/对局",
  component: CEETournamentMatchPage,
  tags: ["page"],
  parameters: { layout: "fullscreen" },
  beforeEach: () => {
    presetCEE({ connected: true });
    return presetAccount({ status: "signedIn", profile: STORY_PROFILE });
  },
} satisfies Meta<typeof CEETournamentMatchPage>;
export default meta;
type Story = StoryObj<typeof meta>;

/** 某个局面；`alter` 改出故事数据里没有的样子。 */
const playing = (
  moment: MatchMoment,
  alter: (match: CEETournamentMatchView) => CEETournamentMatchView = (match) => match
): Story => {
  const { tournamentId, id } = matchScene(moment);
  return {
    parameters: {
      router: {
        route: tournamentMatchPath(tournamentId, id),
        path: tournamentMatchPath(":tournamentId", ":matchId"),
      },
    },
    beforeEach: () => presetCEETournament({ match: watched(alter(matchScene(moment))) }),
  };
};

/** 同一个局面，和服务器断开了。 */
const offline = (...args: Parameters<typeof playing>): Story => {
  const [moment, alter = (match: CEETournamentMatchView) => match] = args;
  return {
    ...playing(moment),
    beforeEach: () => {
      presetCEE({ connected: false });
      return presetCEETournament({ match: dropped((at) => alter(matchScene(moment, at))) });
    },
  };
};

export const 选手作答: Story = playing("player");
export const 选手刚拿到新一题: Story = playing("player", freshQuestion);
export const 选手快到时间: Story = playing("player", (match) => ({
  ...match,
  entrants: match.entrants.map((entrant) =>
    entrant.deadlineAt === null ? entrant : { ...entrant, deadlineAt: Date.now() + 4_500 }
  ),
}));
export const 选手断线: Story = offline("player");
export const 选手断线时计时照走: Story = offline("player", (match) => ({
  ...match,
  rules: { ...match.rules, flow: { ...match.rules.flow, pauseOnDisconnect: false } },
}));
export const 选手等对手到场: Story = playing("before", () => seatedBefore([0]));
export const 双方都到场: Story = playing("before", () => seatedBefore([0, 1]));
export const 用网页打开还没到场: Story = playing("before", () => ({
  ...seatedBefore([1]),
  clientIssue: "required",
}));
export const 选手一题没猜: Story = playing("player", (match) => ({
  ...match,
  question: {
    ...match.question!,
    phase: "settled",
    answer: matchScene("settled").question!.answer,
    guesses: [],
    outcomes: [
      { entrantId: match.entrants[0]!.id, kind: "idle", attempt: null, gain: 0 },
      { entrantId: match.entrants[1]!.id, kind: "exact", attempt: 2, gain: 3 },
    ],
  },
  entrants: match.entrants.map((entrant) => ({ ...entrant, deadlineAt: null })),
  actions: { ...match.actions, guess: false },
}));
/** 最后一次猜中了：换成打完那一刻里自己一方猜中的那一条。 */
export const 选手等其他人: Story = playing("player", (match) => {
  const own = match.seats.find(({ id }) => id === match.seatId)!.entrantId;
  const guesses = match.question!.guesses;
  const hit = matchScene("settled").question!.guesses.find(
    ({ correct, entrantId }) => correct && entrantId === own
  )!;
  return {
    ...match,
    question: { ...match.question!, guesses: [...guesses.slice(0, -1), hit] },
    entrants: match.entrants.map((entrant) =>
      entrant.id === own ? { ...entrant, status: "solved", deadlineAt: null } : entrant
    ),
    actions: { ...match.actions, guess: false },
  };
});
export const 选手用网页打开: Story = playing("web");
export const 选手的客户端过低: Story = playing("web", (match) => ({
  ...match,
  clientIssue: "outdated",
}));
export const 裁判还没开题: Story = playing("beforeReferee");
export const 混战还没开打: Story = playing("brawl", (match) => ({
  ...match,
  phase: "before",
  question: null,
  result: null,
  seats: match.seats.map((seat) => ({ ...seat, online: false })),
  board: {
    ...match.board,
    cuts: [1],
    questions: 0,
    rows: match.board.rows.map((row) => ({
      ...row,
      score: 0,
      hits: 0,
      rank: 1,
      matchPoint: false,
    })),
  },
}));
export const 裁判主持混战: Story = playing("brawlReferee");
export const 裁判答题中: Story = playing("referee");
export const 裁判暂停中: Story = playing("pausedReferee");
/** 这一场由裁判出题：开下一题之前要先选好角色。 */
export const 裁判选角色出题: Story = playing("picking");
export const 等我表态选好的角色: Story = playing("pickMotion");
export const 等我表态: Story = playing("motion");
export const 我提的裁决: Story = playing("motionAuthor");
export const 裁决没通过: Story = playing("motionRejected");
export const 导播: Story = playing("director");
export const 导播开着X光: Story = playing("xray", (match) => ({
  ...match,
  duties: ["director"],
  actions: { ...match.actions, xray: true },
}));
