import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen, userEvent, within } from "storybook/test";
import type { CEECharacterMatch } from "@bakagame/shared";
import { CEE_CHARACTERS } from "@/stories/fixtures/CEE";
import { freshQuestion, matchScene } from "@/stories/fixtures/CEETournament";
import { presetCEETournament } from "@/stories/StorePresets";
import { CEEDataSourceContext, type CEEDataSource } from "@/components/cee/CEEDataSource";
import { CEETournamentPlay } from "./CEETournamentPlay";

const { ikuyo, hitori, ryo, nijika, kikuri } = CEE_CHARACTERS;
/** 重名和普通结果都带出处。长标题与角色名分别截断。 */
const FOUND: CEECharacterMatch[] = [
  { id: 9001, name: "喜多", nameCn: "喜多", work: "孤独摇滚！" },
  { id: 9002, name: "喜多", nameCn: "喜多", work: "轻音少女" },
  ...[ikuyo, hitori, ryo, nijika, kikuri].map(({ id, name, nameCn, imageUrl }) => ({
    id,
    name,
    nameCn,
    imageUrl,
    work: id === hitori.id ? "剧场总集篇 孤独摇滚！ Re:Re:" : "孤独摇滚！",
  })),
];
const source: CEEDataSource = {
  searchCharacters: async () => FOUND,
  searchSubjects: async () => [],
  loadSubjectCharacters: async () => [],
  lookupSubjects: async () => [],
  characterImage: async () => undefined,
  subjectImage: async () => undefined,
  cacheKeyPrefix: "story-tournament",
};

/** 选手作答：时间与次数一直在搜索框旁边，结果往下展开、不盖住比分板。 */
const meta = {
  title: "锦标赛/选手作答",
  component: CEETournamentPlay,
  args: { match: matchScene("player") },
  beforeEach: () => presetCEETournament(),
  decorators: [
    (Story) => (
      <CEEDataSourceContext.Provider value={source}>
        <div className="mx-auto max-w-6xl p-4">
          <Story />
        </div>
      </CEEDataSourceContext.Provider>
    ),
  ],
} satisfies Meta<typeof CEETournamentPlay>;
export default meta;
type Story = StoryObj<typeof meta>;

export const 结果里有同名角色: Story = {
  args: { match: freshQuestion(matchScene("player")) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(canvas.getByRole("combobox"), "喜多");
    await userEvent.click(canvas.getByRole("button", { name: "搜角色" }));
    await screen.findByRole("listbox");
  },
};
