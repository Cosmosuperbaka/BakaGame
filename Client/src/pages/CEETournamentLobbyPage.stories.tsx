import type { CEETournamentListEntry } from "@bakagame/shared";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { TOURNAMENT_LOBBY_PATH } from "@/lib/tournament/Labels";
import type { LobbyTab } from "@/lib/tournament/Lobby";
import { presetAccount, STORY_PROFILE } from "@/stories/fixtures/Account";
import { lobbyScene } from "@/stories/fixtures/CEETournament";
import { chronicleEntries } from "@/stories/fixtures/CEETournamentChronicles";
import { presetCEE, presetCEETournament, watched } from "@/stories/StorePresets";
import CEETournamentLobbyPage from "./CEETournamentLobbyPage";

const meta = {
  title: "页面/CEE 锦标赛/大厅",
  component: CEETournamentLobbyPage,
  tags: ["page"],
  parameters: { layout: "fullscreen" },
  beforeEach: () => {
    presetCEE({ connected: true });
    return presetAccount({ status: "signedIn", profile: STORY_PROFILE });
  },
} satisfies Meta<typeof CEETournamentLobbyPage>;
export default meta;
type Story = StoryObj<typeof meta>;

const page = (tournaments: CEETournamentListEntry[], more = false) => ({
  tournaments,
  next: more ? { endAt: tournaments.at(-1)!.endAt, id: tournaments.at(-1)!.id } : null,
  status: "ready" as const,
});
const byEnd = (left: CEETournamentListEntry, right: CEETournamentListEntry) =>
  right.endAt - left.endAt;
/** 在这里办完的两届：一届第三名并列，一届团队赛与个人赛同时打。 */
function recentEntries(): CEETournamentListEntry[] {
  const [tied, entry] = lobbyScene().archive.tournaments.map((shown) => ({
    ...shown,
    official: true,
  }));
  const [brawl] = chronicleEntries();
  return [
    { ...tied!, title: "冬至友谊赛" },
    {
      ...entry!,
      title: "秋季双线赛",
      tracks: [
        { ...entry!.tracks[0]!, title: "团队赛" },
        { ...brawl!.tracks[0]!, title: "个人赛" },
      ],
    },
  ];
}
/** 另外两个正在办的：一个在打八方混战，还有几场同时在打；一个眼下没有对局。 */
function busyEntries(): CEETournamentListEntry[] {
  const entry = lobbyScene().lobby.tournaments.find(({ playing }) => playing)!;
  const names = ["林间", "夏目", "雾切", "千早", "苏打饼", "豆沙包", "阿绫", "小满"];
  return [
    {
      ...entry,
      id: "BRAWL234",
      title: "跨年八人混战夜",
      official: false,
      duties: ["referee"],
      live: 3,
      playing: {
        ...entry.playing!,
        matchId: "brawl",
        title: "第 2 轮第 1 场",
        stageName: "循环混战",
        bestOf: 1,
        names,
        scores: [6, 14, 9, 3, 12, 0, 7, 5],
        wins: names.map(() => 0),
        game: 1,
        question: 11,
      },
      outline: [
        { layer: 0, kind: "league", unit: "solo", size: 8, entrants: 24 },
        { layer: 1, kind: "single", unit: "solo", size: 8, entrants: 8 },
      ],
      players: 24,
    },
    { ...entry, id: "QUIET234", title: "冬季社团联赛", duties: [], live: 0, playing: null },
  ];
}
interface Options {
  empty?: boolean;
  host?: boolean;
  /** 有还在办的官方赛事。 */
  current?: boolean;
  /** 同时还办着别的赛事。 */
  busy?: boolean;
  /** 排在往届记录前面、在这里办完的几届。 */
  recent?: () => CEETournamentListEntry[];
}
const scene = (
  tab: LobbyTab,
  { empty = false, host = true, current = true, busy = false, recent = () => [] }: Options = {}
): Story => ({
  parameters: {
    router: { route: `${TOURNAMENT_LOBBY_PATH}?tab=${tab}`, path: TOURNAMENT_LOBBY_PATH },
  },
  beforeEach: () => {
    const { lobby, archive } = lobbyScene();
    const official = [...recent(), ...chronicleEntries()];
    const all = [...archive.tournaments, ...official].sort(byEnd);
    presetCEETournament({
      lobby: watched({
        ...lobby,
        canCreate: host,
        tournaments: empty
          ? []
          : [
              ...lobby.tournaments.filter((entry) => current || !entry.official),
              ...(busy ? busyEntries() : []),
            ],
      }),
      archive: { all: page(empty ? [] : all), official: page(empty ? [] : official, !empty) },
    });
  },
});

export const 进行中: Story = scene("running");
export const 进行中好几个: Story = scene("running", { busy: true });
export const 官方赛事: Story = scene("official", { current: false });
export const 官方赛事正在办: Story = scene("official");
export const 官方赛事并列第三: Story = scene("official", { current: false, recent: recentEntries });
export const 官方赛事两条赛程: Story = scene("official", {
  current: false,
  recent: () => recentEntries().slice(1),
});
export const 已结束: Story = scene("finished");
export const 我的: Story = scene("mine");
export const 没有赛事: Story = scene("running", { empty: true, host: false });
export const 没有赛事可以新建: Story = scene("running", { empty: true });
export const 正在连接: Story = {
  parameters: { router: { route: TOURNAMENT_LOBBY_PATH, path: TOURNAMENT_LOBBY_PATH } },
  beforeEach: () => presetCEETournament(),
};
