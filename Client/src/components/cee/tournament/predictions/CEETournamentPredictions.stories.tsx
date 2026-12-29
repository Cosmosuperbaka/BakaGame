import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { isBetPrediction, type PredictionKind } from "@/lib/tournament/Predictions";
import { PREDICTION_KIND_TEXT } from "@/lib/tournament/PredictionDraft";
import { CEETournamentStoryScope } from "@/stories/CEETournamentStoryScope";
import {
  panelScene,
  tournamentScene,
  type TournamentMoment,
} from "@/stories/fixtures/CEETournament";
import { CEETournamentPredictionAdd } from "./CEETournamentPredictionAdd";
import { CEETournamentPredictionAnswer } from "./CEETournamentPredictionAnswer";

const noop = () => {};

const meta = {
  title: "锦标赛/开设预测",
  parameters: { layout: "fullscreen" },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const adding = (kind?: PredictionKind, moment: TournamentMoment = "league"): Story => ({
  render: () => (
    <CEETournamentStoryScope scene={tournamentScene(moment, "manager")}>
      <CEETournamentPredictionAdd open origin={null} onClose={noop} />
    </CEETournamentStoryScope>
  ),
  ...(kind && {
    play: async () => {
      const body = within(document.body);
      await userEvent.click(await body.findByRole("combobox", { name: "猜什么" }));
      await userEvent.click(await body.findByRole("option", { name: PREDICTION_KIND_TEXT[kind] }));
    },
  }),
});
export const 猜谁会赢: Story = adding();
export const 最终冠军: Story = adding("champion", "playoffs");
export const 猜选手数据: Story = adding("statLine");
export const 猜谁最高: Story = adding("totalTop");
export const 自己出题: Story = adding("custom");
export const 自定义多选: Story = {
  render: () => (
    <CEETournamentStoryScope scene={tournamentScene("league", "manager")}>
      <CEETournamentPredictionAdd open origin={null} onClose={noop} />
    </CEETournamentStoryScope>
  ),
  play: async () => {
    const body = within(document.body);
    await userEvent.click(await body.findByRole("combobox", { name: "猜什么" }));
    await userEvent.click(await body.findByRole("option", { name: PREDICTION_KIND_TEXT.custom }));
    await userEvent.click(await body.findByRole("radio", { name: "多选" }));
  },
};
export const 自定义判断: Story = {
  render: () => (
    <CEETournamentStoryScope scene={tournamentScene("league", "manager")}>
      <CEETournamentPredictionAdd open origin={null} onClose={noop} />
    </CEETournamentStoryScope>
  ),
  play: async () => {
    const body = within(document.body);
    await userEvent.click(await body.findByRole("combobox", { name: "猜什么" }));
    await userEvent.click(await body.findByRole("option", { name: PREDICTION_KIND_TEXT.custom }));
    await userEvent.click(await body.findByRole("radio", { name: "判断" }));
  },
};

const answering = (moment: "betting" | "finished"): Story => ({
  render: () => (
    <CEETournamentStoryScope scene={tournamentScene("playoffs", "manager")}>
      <CEETournamentPredictionAnswer
        open
        origin={null}
        prediction={panelScene(moment)
          .predictions.predictions.filter(isBetPrediction)
          .find(({ spec }) => spec.kind === "custom")!}
        onClose={noop}
      />
    </CEETournamentStoryScope>
  ),
});
export const 公布结果: Story = answering("betting");
export const 公布多选结果: Story = {
  render: () => {
    const base = panelScene("betting")
      .predictions.predictions.filter(isBetPrediction)
      .find(({ spec }) => spec.kind === "custom")!;
    return (
      <CEETournamentStoryScope scene={tournamentScene("playoffs", "manager")}>
        <CEETournamentPredictionAnswer
          open
          origin={null}
          prediction={{
            ...base,
            id: "story-multi",
            status: "closed",
            spec: {
              kind: "custom",
              selection: "multiple",
              title: "哪些队会进前三",
              options: ["青空文库", "白夜茶话", "海角电台", "松风社"],
              closeAt: Date.now() - 60_000,
            },
            options: [
              { id: "0", pool: 0, backers: 3 },
              { id: "1", pool: 0, backers: 2 },
              { id: "2", pool: 0, backers: 1 },
              { id: "3", pool: 0, backers: 0 },
            ],
            combinations: { total: 750, stakes: { "0,1": 200, "0,2": 150 } },
            backers: 3,
            winners: [],
          }}
          onClose={noop}
        />
      </CEETournamentStoryScope>
    );
  },
};
export const 公布判断结果: Story = {
  render: () => {
    const base = panelScene("betting")
      .predictions.predictions.filter(isBetPrediction)
      .find(({ spec }) => spec.kind === "custom")!;
    return (
      <CEETournamentStoryScope scene={tournamentScene("playoffs", "manager")}>
        <CEETournamentPredictionAnswer
          open
          origin={null}
          prediction={{
            ...base,
            id: "story-bool",
            status: "closed",
            spec: {
              kind: "custom",
              selection: "boolean",
              title: "总决赛会打满五局吗",
              options: ["会", "不会"],
              closeAt: Date.now() - 60_000,
            },
            winners: [],
          }}
          onClose={noop}
        />
      </CEETournamentStoryScope>
    );
  },
};
export const 改结果: Story = answering("finished");
