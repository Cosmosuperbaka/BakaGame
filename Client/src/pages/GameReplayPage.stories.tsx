import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  STORY_PROFILE,
  StubDenial,
  presetAccount,
  stubApi,
  type StubReply,
} from "@/stories/fixtures/Account";
import { matchReplay, stubReplay } from "@/stories/fixtures/Replay";
import GameReplayPage from "./GameReplayPage";

/** 从「我的对局」或链接打开的一份回放：看得到就直接进房间，看不到时整页说明。 */
const meta = {
  title: "页面/对局回放",
  component: GameReplayPage,
  tags: ["page"],
  parameters: {
    layout: "fullscreen",
    router: { route: `/replay/${matchReplay("song").replay.id}`, path: "/replay/:id" },
  },
} satisfies Meta<typeof GameReplayPage>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 已登录，回放接口给出同一种答复。 */
const signedIn = (reply: StubReply) => () => {
  const restoreAccount = presetAccount({ status: "signedIn", profile: STORY_PROFILE });
  const restoreApi = stubApi({ "replays/get": reply });
  return () => {
    restoreApi();
    restoreAccount();
  };
};

export const Playing: Story = {
  name: "放映",
  beforeEach: () => {
    const restoreAccount = presetAccount({ status: "signedIn", profile: STORY_PROFILE });
    const restoreApi = stubReplay("song");
    return () => {
      restoreApi();
      restoreAccount();
    };
  },
};
export const Loading: Story = { name: "正在读取", beforeEach: signedIn("pending") };
export const Guest: Story = {
  name: "没有登录",
  beforeEach: () => presetAccount({ status: "guest" }),
};
export const RoomOpen: Story = {
  name: "房间尚未关闭",
  beforeEach: signedIn(new StubDenial("ROOM_NOT_CLOSED", 409, "房间关闭后才能查看回放")),
};
export const Missing: Story = {
  name: "没有找到",
  beforeEach: signedIn(new StubDenial("NOT_FOUND", 404)),
};
export const Failed: Story = { name: "没有读出来", beforeEach: signedIn("error") };
export const AccountUnavailable: Story = {
  name: "账号服务连不上",
  beforeEach: () => presetAccount({ status: "unavailable" }),
};
