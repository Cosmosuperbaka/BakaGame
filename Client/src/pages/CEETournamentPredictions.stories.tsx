import type { Meta, StoryObj } from "@storybook/react-vite";
import type { CEETournamentPredictionView, CEETournamentWalletView } from "@bakagame/shared";
import {
  ceeTournamentOwnDraft,
  ceeTournamentPickKey,
  useCEETournamentDraftStore,
} from "@/stores/UseCEETournamentDraftStore";
import { useCEETournamentStore } from "@/stores/UseCEETournamentStore";
import { panelScene, tournamentScene } from "@/stories/fixtures/CEETournament";
import { tournamentPageScene } from "@/stories/CEETournamentPageScene";
import CEETournamentPage from "./CEETournamentPage";

const meta = {
  title: "页面/CEE 锦标赛/立即捡钱",
  component: CEETournamentPage,
  tags: ["page"],
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof CEETournamentPage>;
export default meta;
type Story = StoryObj<typeof meta>;

const betting = (
  moment: Parameters<typeof tournamentPageScene>[0],
  panel: Parameters<typeof panelScene>[0],
  {
    query = "",
    wallet = (own) => own,
    change = (prediction) => prediction,
  }: {
    query?: string;
    /** 逐项改出故事数据里没有的局面。 */
    change?: (prediction: CEETournamentPredictionView) => CEETournamentPredictionView;
    wallet?: (own: CEETournamentWalletView) => CEETournamentWalletView | null;
  } = {}
) => {
  const scene = panelScene(panel);
  const predictions = scene.predictions.predictions.map(change);
  const open = predictions.filter(({ status }) => status === "open").length;
  return tournamentPageScene(moment, {
    tab: "predictions",
    query,
    // 两份数据不是同一刻导出的，页签上的数目照这一页的写。
    alter: ({ view, self }) => ({ view: { ...view, predictions: open }, self }),
    more: () => ({
      predictions: { ...scene.predictions, predictions },
      wallet: wallet(scene.wallet!),
    }),
  });
};

export const 可以参加: Story = betting("playoffs", "betting", {
  wallet: (own) => ({ ...own, claimable: true, bets: own.bets.slice(0, 4) }),
});
export const 我参加的: Story = betting("playoffs", "betting", { query: "?show=mine" });
export const 等结果: Story = betting("playoffs", "playoffs", { query: "?show=done" });
export const 已有结果: Story = betting("finished", "finished");
export const 没登录: Story = betting("playoffs", "betting", { wallet: () => null });
export const 有些不能押: Story = betting("playoffs", "betting", {
  wallet: (own) => {
    const { predictions } = panelScene("betting").predictions;
    const limits = predictions.flatMap(({ id, spec, options }): [string, string[]][] => {
      if (spec.kind === "winner") return [[id, [options[0]!.id]]];
      return "matchId" in spec || spec.kind === "custom" ? [[id, []]] : [];
    });
    return { ...own, bets: [], limits: Object.fromEntries(limits) };
  },
});
export const 出线竞猜: Story = betting("major", "pickemOpen");
export const 出线竞猜还没挑: Story = betting("major", "pickemOpen", {
  wallet: (own) => ({ ...own, picks: [] }),
});
export const 出线竞猜已截止: Story = betting("major", "pickem");
/** 首轮对上的两方放进了同一格，还没保存。 */
const clashing = betting("major", "pickemOpen", { wallet: (own) => ({ ...own, picks: [] }) });
export const 出线竞猜对上了: Story = {
  ...clashing,
  beforeEach: () => {
    clashing.beforeEach();
    const { view } = tournamentScene("major");
    const [prediction] = panelScene("pickemOpen").predictions.predictions;
    const slots = view.stages[0]!.nodes.find(({ round }) => round === 1)!.slots;
    const perfect = slots.flatMap(({ entrantId }) => entrantId ?? []);
    const key = ceeTournamentPickKey(view.id, prediction!.id);
    const draft = ceeTournamentOwnDraft({ perfect, advance: [], winless: [] }, true);
    useCEETournamentDraftStore.getState().put(key, draft);
    return () => useCEETournamentDraftStore.getState().drop(key);
  },
};
/** 正看着时开打了：先留在原处。 */
export const 刚刚截止: Story = {
  ...betting("playoffs", "betting"),
  play: () =>
    useCEETournamentStore.setState(({ predictions: panel, tournament }) => {
      if (!panel || !tournament.view) return {};
      const predictions = panel.predictions.map((entry) =>
        "matchId" in entry.spec ? { ...entry, status: "closed" as const } : entry
      );
      const open = predictions.filter(({ status }) => status === "open").length;
      return {
        predictions: { ...panel, predictions },
        // 页签上的数随赛事一起推来，服务端会同时改。
        tournament: { ...tournament, view: { ...tournament.view, predictions: open } },
      };
    }),
};
export const 改判过: Story = betting("finished", "finished", {
  query: "?show=mine",
  change: (prediction) =>
    "matchId" in prediction.spec
      ? {
          ...prediction,
          note: "这一场改判了：谁赢和名次按新赛果算，比分和数据仍按打出来的算",
        }
      : prediction,
});
export const 对局取消了: Story = betting("playoffs", "betting", {
  query: "?show=mine",
  change: (prediction) => {
    if (prediction.spec.kind !== "winner") return prediction;
    const { view } = tournamentScene("playoffs");
    return {
      ...prediction,
      spec: { kind: "winner", matchId: "gone" },
      status: "void",
      note: "对局取消了，押的已退回",
      cancelled: {
        place: "淘汰赛 · 胜者组决赛",
        names: prediction.options.map(({ id }) => ({
          id,
          name: view.teams.find((team) => team.id === id)?.name ?? id,
        })),
      },
    };
  },
});
