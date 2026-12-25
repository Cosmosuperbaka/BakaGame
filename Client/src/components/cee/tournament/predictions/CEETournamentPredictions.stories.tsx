import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import type { PredictionKind } from "@/lib/tournament/Predictions";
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
export const 猜选手数据: Story = adding("statLine");
export const 猜谁最高: Story = adding("totalTop");
export const 出线竞猜: Story = adding("pickem", "drawn");
/** 改成和实际出线的不一样，旁边写明。 */
export const 出线竞猜改了名额: Story = {
  ...出线竞猜,
  play: async (context) => {
    await 出线竞猜.play?.(context);
    const cut = await within(document.body).findByRole("spinbutton", { name: /出线/ });
    await userEvent.click(cut);
    await userEvent.keyboard("{ArrowUp}");
  },
};
export const 自己出题: Story = adding("custom");

const answering = (moment: "betting" | "finished"): Story => ({
  render: () => (
    <CEETournamentStoryScope scene={tournamentScene("playoffs", "manager")}>
      <CEETournamentPredictionAnswer
        open
        origin={null}
        prediction={panelScene(moment).predictions.predictions.find(
          ({ spec }) => spec.kind === "custom"
        )!}
        onClose={noop}
      />
    </CEETournamentStoryScope>
  ),
});
export const 公布结果: Story = answering("betting");
export const 改结果: Story = answering("finished");
