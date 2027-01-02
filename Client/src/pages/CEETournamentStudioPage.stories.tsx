import type { Meta, StoryObj } from "@storybook/react-vite";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { matchScene, tournamentScene, type MatchMoment } from "@/stories/fixtures/CEETournament";
import { presetCEE, presetCEETournament, watched } from "@/stories/StorePresets";
import { tournamentStudioPath } from "@/lib/tournament/Labels";
import CEETournamentStudioPage from "./CEETournamentStudioPage";
const meta = {
  title: "页面/CEE 锦标赛/全局导播",
  component: CEETournamentStudioPage,
  tags: ["page"],
  parameters: { layout: "fullscreen" },
  beforeEach: () => presetCEE({ connected: true }),
} satisfies Meta<typeof CEETournamentStudioPage>;
export default meta;
type Story = StoryObj<typeof meta>;
function scene(
  moment: "drawPlanned" | "drawing" | "drawn" | "finished" | "placed",
  intermission = false
): Story {
  const { view } = tournamentScene(moment);
  const stage = view.stages.find((s) => s.draws.some((d) => d.reveal !== "instant"));
  const draw = stage?.draws.find((d) => d.reveal !== "instant");
  const source =
    intermission || !stage || !draw ? "interval" : "draw/" + stage.id + "/" + draw.round;
  return {
    parameters: {
      router: {
        route: tournamentStudioPath(view.id) + "?source=" + source,
        path: tournamentStudioPath(":tournamentId"),
      },
    },
    beforeEach: () => {
      const fresh = tournamentScene(moment);
      return presetCEETournament({ tournament: watched(fresh.view), self: fresh.self });
    },
  };
}
export const 等待揭签 = scene("drawPlanned");
export const 正在抽签 = scene("drawing");
export const 抽签结果 = scene("drawn");
export const 场间 = scene("drawPlanned", true);

/** 场间的下一场和上一场并排。开赛时间相对于展示时钟固定。 */
export const 场间战报: Story = {
  ...scene("finished", true),
  beforeEach: () => {
    const { view, self } = tournamentScene("finished");
    const previous = view.matches.find(({ result }) => !!result)!;
    const next = view.matches.find(({ id }) => id !== previous.id)!;
    const now = Date.now();
    const preview = {
      ...next,
      title: "下一轮决赛",
      status: "waiting" as const,
      startAt: now + 382000,
      endAt: now + 7200000,
      result: null,
      begun: false,
      live: null,
    };
    return presetCEETournament({
      tournament: watched({ ...view, phase: "running", matches: [previous, preview] }),
      self,
    });
  },
};

/** 已经揭晓三场对阵，主办方还没安排开赛时间。 */
export const 对阵已定: Story = {
  ...scene("placed", true),
  beforeEach: () => {
    const { view, self } = tournamentScene("placed");
    const stage = view.stages.find(
      ({ nodes }) =>
        nodes.length === 3 && nodes.every((n) => n.status === "undrawn" && n.slots.length === 2)
    )!;
    const nodes = stage.nodes.map((node, i) => ({
      ...node,
      status: "ready" as const,
      slots: node.slots.map((slot, j) => ({
        ...slot,
        entrantId: stage.seats[i * 2 + j]!.entrantId,
      })),
    }));
    return presetCEETournament({
      tournament: watched({
        ...view,
        matches: view.matches.filter(({ result }) => !!result),
        stages: view.stages.map((s) => (s.id === stage.id ? { ...s, nodes } : s)),
      }),
      self,
    });
  },
};

/** 正在转播一场对局：看开题以后作答有没有被比分板挤出画面。 */
function onAir(
  moment: MatchMoment,
  view: "classic" | "team" | "player",
  alter: (match: CEETournamentMatchView) => CEETournamentMatchView = (match) => match
): Story {
  return {
    parameters: {
      router: {
        route: `${tournamentStudioPath(tournamentScene("playoffs").view.id)}?view=${view}`,
        path: tournamentStudioPath(":tournamentId"),
      },
    },
    beforeEach: () => {
      const { view: cup, self } = tournamentScene("playoffs", "director");
      const match = alter(matchScene(moment));
      const entry = { ...cup.matches[0]!, id: match.id, status: "live" as const, result: null };
      return presetCEETournament({
        tournament: watched({ ...cup, matches: [entry] }),
        self,
        match: watched(match),
      });
    },
  };
}

/** 队名、选手名与角色名都很长，三局两胜打到一比零。 */
const longNames = (match: CEETournamentMatchView): CEETournamentMatchView => ({
  ...match,
  entrants: match.entrants.map((entrant, index) => ({
    ...entrant,
    name: `${entrant.name}与名字特别长的第${index + 1}支参赛队伍`,
  })),
  board: {
    ...match.board,
    bestOf: 3,
    rows: match.board.rows.map((row, index) => ({ ...row, wins: index ? 0 : 1 })),
  },
  question: match.question && {
    ...match.question,
    guesses: match.question.guesses.map((guess) => ({
      ...guess,
      playerName: `${guess.playerName}的长昵称`,
      character: guess.character && {
        ...guess.character,
        nameCn: "薇尔莉特·伊芙加登·布干维尔",
      },
    })),
  },
});

export const 对局按队伍 = onAir("xray", "team");
export const 对局按个人 = onAir("xray", "player");
export const 对局原视角 = onAir("xray", "classic");
export const 对局长名 = onAir("xray", "team", longNames);
export const 对局答案揭晓 = onAir("settled", "team");
export const 混战按队伍 = onAir("brawl", "team");
export const 混战按个人 = onAir("brawl", "player");

export const 分组转播: Story = {
  parameters: {
    router: {
      route: tournamentStudioPath(tournamentScene("playoffs").view.id),
      path: tournamentStudioPath(":tournamentId"),
    },
  },
  beforeEach: () => {
    const { view, self } = tournamentScene("playoffs", "director");
    const match = matchScene("live");
    const entry = view.matches.find(({ id }) => id === match.id)!;
    return presetCEETournament({
      tournament: watched({ ...view, matches: [entry] }),
      self,
      match: watched(match),
    });
  },
};
