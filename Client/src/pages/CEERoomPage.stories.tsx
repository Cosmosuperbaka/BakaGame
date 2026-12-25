import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { dropFocus, findDialog } from "@/stories/PlayHelpers";
import CEERoomPage from "./CEERoomPage";
import { presetCEE } from "@/stories/StorePresets";
import { useCEEStore } from "@/stores/UseCEEStore";
import {
  CEE_CHARACTERS,
  CEE_CUSTOM_SETTINGS,
  CEE_LOBBY_ROOMS,
  CEE_NATIVE_ROOM_ID,
  CEE_ORIGINAL_ROOM_ID,
  CEE_SESSION_TOKEN,
  ceeAnsweringRoom,
  ceeAntiCheatHostRoom,
  ceeAntiCheatPendingRoom,
  ceeChoosingSetterRoom,
  ceeClueGuessingRoom,
  ceeClueSettledRoom,
  ceeGuessingRoom,
  ceeOriginalRoom,
  ceeOriginalSettledRoom,
  ceePreparingRoom,
  ceeSettledRoom,
  ceeSyncWaitingRoom,
  ceeTeamGuessingRoom,
  ceeWaitingGuestRoom,
  ceeWaitingHostRoom,
  presetSavedUsername,
  type CEERoomScenario,
} from "@/stories/fixtures/CEE";
import { SETTLED_RECORD, signedInSeat, stubReplay } from "@/stories/fixtures/Replay";
import { removeCEESession } from "@/lib/CEESession";
import { rejectedProtocol } from "@/lib/ProtocolFailure";

/**
 * 视作已在房间内：连接与大厅订阅就绪，且 Store 的房号和快照与路由一致，
 * useCEERoomLifecycle 因此直接复用现有房态，不发重连或加入命令。
 */
function inRoom({ snapshot, privateState }: CEERoomScenario) {
  presetCEE({
    connected: true,
    lobbyReady: true,
    originalAvailable: true,
    source: snapshot.source,
    roomId: snapshot.roomId,
    sessionToken: CEE_SESSION_TOKEN,
    snapshot,
    privateState,
  });
}

/** 追加作品按编号补名字：故事里替换 `cee.subject.lookup` 的应答，其余命令照常（不会发出）。 */
const SUBJECT_NAMES: Record<number, string> = { 328609: "孤独摇滚！", 1424: "轻音少女" };
function stubSubjectLookup() {
  const sendCommand = useCEEStore.getState().sendCommand;
  useCEEStore.setState({
    sendCommand: ((command, payload) =>
      command === "cee.subject.lookup"
        ? Promise.resolve({
            results: (payload as { subjectIds: number[] }).subjectIds.map((id) => ({
              id,
              name: SUBJECT_NAMES[id] ?? `#${id}`,
              nameCn: SUBJECT_NAMES[id] ?? "",
              type: 2,
              year: null,
              rating: 0,
              heat: 0,
            })),
          })
        : sendCommand(command, payload)) as typeof sendCommand,
  });
}

/**
 * 反馈表的角色图片是懒加载，离视口过远时浏览器不会开始加载，截图脚本等待图片解码会一直挂起。
 * 逐张滚到可见处等它加载完，再把游戏区滚回顶部，截图仍是刚进入页面时的画面。
 * 未渲染的图片（窄屏反馈表收起的头像）永远不会开始加载，直接跳过。
 */
async function loadLazyImages(canvasElement: HTMLElement) {
  const main = canvasElement.querySelector("main");
  if (!main) return;
  for (const image of main.querySelectorAll("img")) {
    if (image.complete || !image.getClientRects().length) continue;
    image.scrollIntoView({ block: "center" });
    await waitFor(() => {
      if (!image.complete) throw new Error("图片尚未加载");
    });
  }
  // 真正滚动的是阶段舞台而不是 main：把 main 里所有滚过的容器都归零。
  for (const element of [main, ...main.querySelectorAll<HTMLElement>("*")])
    if (element.scrollTop) element.scrollTop = 0;
}

const meta = {
  title: "页面/CEE房间",
  component: CEERoomPage,
  tags: ["page"],
  parameters: {
    layout: "fullscreen",
    router: { route: `/cee/room/${CEE_NATIVE_ROOM_ID}`, path: "/cee/room/:roomId" },
  },
} satisfies Meta<typeof CEERoomPage>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WaitingHost: Story = {
  name: "等待阶段 · 房主",
  beforeEach: () => inRoom(ceeWaitingHostRoom()),
};

export const WaitingGuest: Story = {
  name: "等待阶段 · 玩家",
  beforeEach: () => inRoom(ceeWaitingGuestRoom()),
};

/** 反作弊房房主：玩家栏底部的「待批准旁观」给出同意 / 拒绝两个动作。 */
export const AntiCheatHost: Story = {
  name: "反作弊房 · 房主批准旁观",
  beforeEach: () => inRoom(ceeAntiCheatHostRoom()),
};

/** 反作弊房请求者：本人身份既非玩家也非旁观，底部显示「等待房主批准」与取消入口。 */
export const AntiCheatPending: Story = {
  name: "反作弊房 · 等待房主批准",
  beforeEach: () => inRoom(ceeAntiCheatPendingRoom()),
};

/** 反作弊开关落在等待页的「反作弊」面板里，只有建房时开了反作弊的房间才有；原版房不显示这块面板。 */
export const AntiCheatSetting: Story = {
  name: "设置面板 · 反作弊开关",
  beforeEach: () => inRoom(ceeAntiCheatHostRoom()),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: /反作弊/ }));
    dropFocus();
  },
};

/** 设置改为等待页内的折叠面板，逐个展开以便同屏审查三组设置。 */
export const SettingsPanels: Story = {
  name: "设置面板 · 房主",
  beforeEach: () => {
    inRoom(ceeWaitingHostRoom(CEE_CUSTOM_SETTINGS));
    stubSubjectLookup();
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const name of [/题目设置/, /猜测设置/, /房间设置/]) {
      await userEvent.click(canvas.getByRole("button", { name }));
    }
    dropFocus();
  },
};

export const ChoosingSetterHost: Story = {
  name: "指定出题人 · 房主",
  beforeEach: () => inRoom(ceeChoosingSetterRoom("host")),
};

export const ChoosingSetterGuest: Story = {
  name: "指定出题人 · 玩家",
  beforeEach: () => inRoom(ceeChoosingSetterRoom("guest")),
};

/** 非房主展开三组设置：同一份结构，字段只显示取值，房主工具（预设、导入导出、目录同步）不出现。 */
export const SettingsPanelsGuest: Story = {
  name: "设置面板 · 玩家 · 只读",
  beforeEach: () => {
    const scenario = ceeWaitingGuestRoom();
    inRoom({ ...scenario, snapshot: { ...scenario.snapshot, settings: CEE_CUSTOM_SETTINGS } });
    stubSubjectLookup();
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const name of ["题目设置", "猜测设置", "房间设置"])
      await userEvent.click(canvas.getByRole("button", { name }));
    dropFocus();
  },
};

export const Preparing: Story = {
  name: "准备题目 · 房主",
  beforeEach: () => inRoom(ceePreparingRoom()),
};

export const AnsweringSetter: Story = {
  name: "出题阶段 · 出题人",
  beforeEach: () => inRoom(ceeAnsweringRoom("setter")),
};

export const AnsweringGuesser: Story = {
  name: "出题阶段 · 等待出题",
  beforeEach: () => inRoom(ceeAnsweringRoom("guesser")),
};

export const GuessingPlayer: Story = {
  name: "猜测阶段 · 玩家",
  beforeEach: () => inRoom(ceeGuessingRoom("player")),
};

/** 开着比赛线索：反馈表只剩放行的比较项，没有提示区，玩家栏的进度看不出命中共同作品。 */
export const GuessingClues: Story = {
  name: "猜测阶段 · 比赛线索",
  beforeEach: () => inRoom(ceeClueGuessingRoom()),
};

/** 玩家栏按队伍分块，队伍标题给合计分与共享次数、进度。 */
export const GuessingTeams: Story = {
  name: "猜测阶段 · 组队",
  beforeEach: () => inRoom(ceeTeamGuessingRoom()),
};

/** 搜索结果浮在反馈表之上；两个已猜过的角色在全局去重下标为「已被选择」。 */
export const GuessingSearch: Story = {
  name: "猜测阶段 · 搜索结果",
  beforeEach: () => {
    const scenario = ceeGuessingRoom("player");
    inRoom({
      ...scenario,
      privateState: { ...scenario.privateState, bannedCharacterIds: [CEE_CHARACTERS.nijika.id] },
    });
    const { nijika, hitori, ryo, ikuyo, kikuri } = CEE_CHARACTERS;
    useCEEStore.setState({
      searchCharacters: async () =>
        [hitori, nijika, ryo, ikuyo, kikuri].map(({ id, name, nameCn, imageUrl }) => ({
          id,
          name,
          nameCn,
          imageUrl,
        })),
    });
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(canvas.getByRole("combobox", { name: "搜索角色" }), "结束乐队");
    await userEvent.click(canvas.getByRole("button", { name: "搜角色" }));
    await screen.findByRole("listbox", { name: "搜索角色结果" });
  },
};

export const GuessingSpectator: Story = {
  name: "猜测阶段 · 旁观",
  beforeEach: () => inRoom(ceeGuessingRoom("spectator")),
  play: ({ canvasElement }) => loadLazyImages(canvasElement),
};

/** 房间没有开启「旁观可见答案」：旁观者局中收不到答案与猜测，同一格说明「答案揭晓前不对旁观者显示」。 */
export const GuessingSpectatorSealed: Story = {
  name: "猜测阶段 · 旁观 · 答案保密",
  beforeEach: () => inRoom(ceeGuessingRoom("sealedSpectator")),
};

/** 出题人从搜索结果选中答案：「已选择」与搜索结果同一款行，行尾可清除。 */
export const AnsweringSelected: Story = {
  name: "出题阶段 · 已选答案",
  beforeEach: () => {
    inRoom(ceeAnsweringRoom("setter"));
    const { nijika, hitori } = CEE_CHARACTERS;
    useCEEStore.setState({
      searchCharacters: async () =>
        [nijika, hitori].map(({ id, name, nameCn, imageUrl }) => ({ id, name, nameCn, imageUrl })),
    });
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(canvas.getByRole("combobox", { name: "搜索角色" }), "虹夏");
    await userEvent.click(canvas.getByRole("button", { name: "搜角色" }));
    const listbox = await screen.findByRole("listbox", { name: "搜索角色结果" });
    await userEvent.click(within(listbox).getAllByRole("option")[0]);
    await canvas.findByRole("button", { name: "清除已选答案" });
    dropFocus();
  },
};

/** 点开图片提示：占位格展开，图片落在固定高度的格里，级数写在按钮旁。 */
export const GuessingImageHint: Story = {
  name: "猜测阶段 · 图片提示",
  beforeEach: () => {
    inRoom(ceeGuessingRoom("player"));
    const sendCommand = useCEEStore.getState().sendCommand;
    useCEEStore.setState({
      sendCommand: ((command, payload) =>
        command === "cee.game.imageHint"
          ? Promise.resolve({ dataUrl: CEE_CHARACTERS.nijika.imageUrl })
          : sendCommand(command, payload)) as typeof sendCommand,
    });
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "查看图片提示" }));
    await canvas.findByRole("img", { name: "第 6 级图片提示" });
    dropFocus();
  },
};

/** 图片提示请求在途：占位格先展开，格里转圈说明正在生成，按钮转圈。 */
export const GuessingImageHintLoading: Story = {
  name: "猜测阶段 · 图片提示生成中",
  beforeEach: () => {
    inRoom(ceeGuessingRoom("player"));
    const sendCommand = useCEEStore.getState().sendCommand;
    useCEEStore.setState({
      sendCommand: ((command, payload) =>
        command === "cee.game.imageHint"
          ? new Promise<never>(() => {})
          : sendCommand(command, payload)) as typeof sendCommand,
    });
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "查看图片提示" }));
    await within(canvasElement).findByText("正在生成图片提示");
    dropFocus();
  },
};

/** 房主取消本局的确认弹窗：继续在前、危险操作在后，自按钮展开。 */
export const PreparingCancelConfirm: Story = {
  name: "准备题目 · 取消本局确认",
  tags: ["!page", "overlay"],
  beforeEach: () => inRoom(ceePreparingRoom()),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "取消本局" }));
    await screen.findByRole("dialog", { name: "取消本局" });
  },
};

/** 放弃本局的确认弹窗：组队时影响整队，写在说明里。 */
export const GuessingSurrenderConfirm: Story = {
  name: "猜测阶段 · 放弃本局确认",
  tags: ["!page", "overlay"],
  beforeEach: () => inRoom(ceeGuessingRoom("player")),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "放弃本局" }));
    await screen.findByRole("dialog", { name: "放弃本局" });
  },
};

export const SyncWaiting: Story = {
  name: "同步模式 · 等待其他玩家",
  beforeEach: () => inRoom(ceeSyncWaitingRoom()),
};

export const Settled: Story = {
  name: "结算 · 房主",
  beforeEach: () => inRoom(ceeSettledRoom()),
  play: ({ canvasElement }) => loadLazyImages(canvasElement),
};

/** 登录的人结算后就能看这局回放。 */
export const SettledReplay: Story = {
  name: "结算 · 可以看回放",
  beforeEach: () => {
    const { snapshot, privateState } = ceeSettledRoom();
    inRoom({
      privateState,
      snapshot: {
        ...snapshot,
        players: signedInSeat(snapshot.players, privateState.playerId),
        roundSummary: { ...snapshot.roundSummary!, record: SETTLED_RECORD },
      },
    });
    return stubReplay("cee");
  },
};

/** 比赛线索只裁猜测：答案、得分表与下一步照旧。 */
export const SettledClues: Story = {
  name: "结算 · 比赛线索",
  beforeEach: () => inRoom(ceeClueSettledRoom()),
  play: ({ canvasElement }) => loadLazyImages(canvasElement),
};

const originalRoute = { router: { route: `/cee/room/${CEE_ORIGINAL_ROOM_ID}` } };

/** 原版房随机出题要等所有人准备好：房主看得到差谁。 */
export const OriginalSettledHost: Story = {
  name: "原版房 · 结算 · 等人准备",
  parameters: originalRoute,
  beforeEach: () => inRoom(ceeOriginalSettledRoom("host")),
  play: ({ canvasElement }) => loadLazyImages(canvasElement),
};

/** 局中加入的人结算时转成玩家，当场就能准备。 */
export const OriginalSettledLate: Story = {
  name: "原版房 · 结算 · 刚转成玩家",
  parameters: originalRoute,
  beforeEach: () => inRoom(ceeOriginalSettledRoom("late")),
  play: ({ canvasElement }) => loadLazyImages(canvasElement),
};

export const OriginalReconnecting: Story = {
  name: "原版房 · 原版重连中",
  parameters: originalRoute,
  beforeEach: () => inRoom(ceeOriginalRoom()),
};

export const Connecting: Story = {
  name: "连接中",
  // Store 初始状态即未连接：生命周期等待连接，进房门显示加入中。
  beforeEach: () => presetCEE(),
};

/** 直链进房自动加入：不再有「设置用户名」步，无凭据时直接显示加入中。 */
export const JoinDialog: Story = {
  name: "加入房间中",
  tags: ["!page", "overlay"],
  beforeEach: () => {
    // 没有本房凭据也没有快照：页面生命周期自动用本地用户名（或访客名）加入。
    removeCEESession(CEE_NATIVE_ROOM_ID);
    presetCEE({ connected: true, lobbyReady: true, originalAvailable: true });
    // 加入请求一直在途：默认实现没有真实连接，会立即失败并把页面带回大厅。
    useCEEStore.setState({ joinRoom: () => new Promise<never>(() => {}) });
    return presetSavedUsername();
  },
  play: async () => {
    await screen.findByText("正在加入房间...");
  },
};

/** 私密房：直链自动加入被服务端要求密码，直接落到输入密码步；是否私密取自大厅列表。 */
export const JoinPassword: Story = {
  name: "加入房间弹窗 · 输入密码",
  tags: ["!page", "overlay"],
  beforeEach: () => {
    removeCEESession(CEE_NATIVE_ROOM_ID);
    presetCEE({
      connected: true,
      lobbyReady: true,
      originalAvailable: true,
      rooms: CEE_LOBBY_ROOMS.map((room) =>
        room.roomId === CEE_NATIVE_ROOM_ID ? { ...room, hasPassword: true } : room
      ),
    });
    useCEEStore.setState({
      joinRoom: () => rejectedProtocol({ code: "PASSWORD_REQUIRED", message: "该房间需要密码" }),
    });
    return presetSavedUsername();
  },
  play: async () => {
    await screen.findByRole("dialog", { name: "输入房间密码" });
  },
};

/** 密码错误写在密码框下并标红，不再另弹提示条；错误码来自服务端应答。 */
export const JoinPasswordWrong: Story = {
  name: "加入房间弹窗 · 密码错误",
  tags: ["!page", "overlay"],
  beforeEach: () => {
    removeCEESession(CEE_NATIVE_ROOM_ID);
    presetCEE({
      connected: true,
      lobbyReady: true,
      originalAvailable: true,
      rooms: CEE_LOBBY_ROOMS.map((room) =>
        room.roomId === CEE_NATIVE_ROOM_ID ? { ...room, hasPassword: true } : room
      ),
    });
    useCEEStore.setState({
      joinRoom: () => rejectedProtocol({ code: "PASSWORD_INCORRECT", message: "房间密码错误" }),
    });
    return presetSavedUsername();
  },
  play: async () => {
    const dialog = await findDialog("输入房间密码");
    await userEvent.type(dialog.getByLabelText("房间密码"), "1234");
    await userEvent.click(dialog.getByRole("button", { name: "加入房间" }));
    await dialog.findByText("房间密码错误");
    dropFocus();
  },
};

export const MobilePlayers: Story = {
  name: "手机 · 玩家面板",
  tags: ["mobile"],
  globals: { viewport: { value: "mobile", isRotated: false } },
  beforeEach: () => inRoom(ceeGuessingRoom("player")),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "玩家列表" }));
    // 抽屉的可访问名称取自标题：Radix 的 aria-labelledby 决定面板名。
    await screen.findByRole("dialog", { name: "玩家" });
    dropFocus();
  },
};

export const MobileChat: Story = {
  name: "手机 · 聊天面板",
  tags: ["mobile"],
  globals: { viewport: { value: "mobile", isRotated: false } },
  beforeEach: () => inRoom(ceeGuessingRoom("player")),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "聊天" }));
    await screen.findByRole("dialog", { name: "聊天" });
    dropFocus();
  },
};

/** 抽屉关着时有人连发几条：入口按钮挂出未读角标，打开抽屉才清零。 */
export const MobileChatUnread: Story = {
  name: "手机 · 聊天未读",
  tags: ["mobile"],
  globals: { viewport: { value: "mobile", isRotated: false } },
  beforeEach: () => inRoom(ceeGuessingRoom("player")),
  play: async ({ canvasElement }) => {
    const store = useCEEStore.getState();
    const snapshot = store.snapshot!;
    const speaker = snapshot.players.find((player) => player.id !== store.privateState?.playerId)!;
    useCEEStore.setState({
      snapshot: {
        ...snapshot,
        chat: [
          ...snapshot.chat,
          ...Array.from({ length: 120 }, (_, index) => ({
            id: `story-unread-${index}`,
            playerId: speaker.id,
            playerName: speaker.name,
            text: "抽屉关着的时候说的话",
            createdAt: Date.now() + index,
            system: false,
          })),
        ],
      },
    });
    const toggle = within(canvasElement).getByRole("button", { name: "聊天" });
    await waitFor(() => expect(toggle).toHaveAccessibleDescription("120 条未读"));
    dropFocus();
  },
};
