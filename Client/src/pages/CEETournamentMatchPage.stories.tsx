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
export const 裁判答题中: Story = playing("referee", (match) => ({
  ...match,
  xray: false,
  question: {
    ...match.question!,
    answer: null,
    refereeAnswer: matchScene("xray").question!.answer!,
  },
}));
export const 管理员监看中: Story = playing("referee", (match) => ({
  ...match,
  duties: ["admin", "referee", "director"],
  staffRole: "standby",
  xray: false,
  question: { ...match.question!, answer: null },
}));
export const 管理员选择导播: Story = playing("director", (match) => ({
  ...match,
  duties: ["admin", "director"],
  staffRole: "director",
}));
export const 管理员选择裁判: Story = playing("referee", (match) => ({
  ...match,
  duties: ["admin", "referee", "director"],
  staffRole: "referee",
  xray: false,
  question: {
    ...match.question!,
    answer: null,
    refereeAnswer: matchScene("xray").question!.answer!,
  },
}));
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
/** 正式对局选手答题中：含队聊与裁判全场消息。 */
export const 选手队聊: Story = playing("player", (match) => ({
  ...match,
  chat: {
    channel: "team",
    messages: [
      {
        id: "m-all-1",
        createdAt: Date.now() - 120_000,
        channel: "all",
        memberId: "ref-1",
        label: "小岚",
        role: "referee",
        entrantId: null,
        text: "请各位按时作答。",
      },
      {
        id: "m-team-1",
        createdAt: Date.now() - 40_000,
        channel: "team",
        memberId: "mate-1",
        label: "雾切",
        role: "player",
        entrantId: match.entrants[0]!.id,
        text: "感觉像社团题材，先猜轻音试试。",
      },
    ],
  },
}));
/** 正式对局裁判视角：可见双方队内消息并全场发言。 */
export const 裁判全场聊天: Story = playing("referee", (match) => ({
  ...match,
  chat: {
    channel: "all",
    messages: [
      {
        id: "m-team-a",
        createdAt: Date.now() - 90_000,
        channel: "team",
        memberId: "mate-a",
        label: "雾切",
        role: "player",
        entrantId: match.entrants[0]!.id,
        text: "这一题我来抢先手。",
      },
      {
        id: "m-team-b",
        createdAt: Date.now() - 60_000,
        channel: "team",
        memberId: "mate-b",
        label: "松果",
        role: "player",
        entrantId: match.entrants[1]!.id,
        text: "再等一条线索。",
      },
      {
        id: "m-dir-1",
        createdAt: Date.now() - 20_000,
        channel: "all",
        memberId: "dir-1",
        label: "阿灯",
        role: "director",
        entrantId: null,
        text: "导播画面一切正常。",
      },
    ],
  },
}));
/** 正式对局观众视角：只读展示公开消息。 */
export const 观众只读聊天: Story = playing("live", (match) => ({
  ...match,
  chat: {
    channel: null,
    messages: [
      {
        id: "m-pub-1",
        createdAt: Date.now() - 100_000,
        channel: "all",
        memberId: "ref-1",
        label: "小岚",
        role: "referee",
        entrantId: null,
        text: "比赛进入关键赛点局。",
      },
      {
        id: "m-pub-2",
        createdAt: Date.now() - 30_000,
        channel: "all",
        memberId: "dir-1",
        label: "阿灯",
        role: "director",
        entrantId: null,
        text: "稍后揭晓本题答案。",
      },
    ],
  },
}));
