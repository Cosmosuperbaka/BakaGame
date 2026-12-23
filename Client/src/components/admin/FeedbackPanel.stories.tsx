import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen } from "storybook/test";
import { dropFocus, findDialog } from "@/stories/PlayHelpers";
import {
  ADMIN_FEEDBACK,
  ADMIN_FEEDBACK_ANON,
  ADMIN_FEEDBACK_DETAIL,
  adminPanelFrame,
  installAdmin,
} from "@/stories/fixtures/Admin";
import { FeedbackPanel } from "./FeedbackPanel";

/** 反馈：默认只看待处理的；点开是一段对话，可以回复、改状态。 */
const meta = {
  title: "Admin/FeedbackPanel",
  component: FeedbackPanel,
  tags: ["overlay"],
  decorators: [adminPanelFrame],
} satisfies Meta<typeof FeedbackPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

const ready = () => screen.findByText(ADMIN_FEEDBACK[0].title);

/** 默认只看待处理的，第一条标题极长。 */
export const WithData: Story = {
  name: "有数据",
  beforeEach: () => installAdmin(),
  play: async () => {
    await ready();
  },
};

/** 看全部：33 条，每行标出状态，出现翻页。 */
export const AllStatuses: Story = {
  name: "看全部",
  beforeEach: () => installAdmin(),
  play: async ({ userEvent }) => {
    await ready();
    await userEvent.click(screen.getByRole("radio", { name: "全部" }));
    await screen.findByText("第 1–20 条，共 33 条");
    dropFocus();
  },
};

export const Empty: Story = {
  name: "没有反馈",
  beforeEach: () => installAdmin({ "admin/feedback/list": { items: [], total: 0 } }),
  play: async () => {
    await screen.findByText("没有待处理的反馈");
  },
};

export const Loading: Story = {
  name: "加载中",
  beforeEach: () => installAdmin({ "admin/feedback/list": "pending" }),
};

export const Failed: Story = {
  name: "读取失败",
  beforeEach: () => installAdmin({ "admin/feedback/list": "error" }),
  play: async () => {
    await screen.findByText("反馈没有读出来");
  },
};

/** 登录用户提的：正文、在哪一局、什么设备，两条回复与回复框。 */
export const Detail: Story = {
  name: "详情",
  beforeEach: () => installAdmin(),
  play: async ({ userEvent }) => {
    await userEvent.click(await ready());
    await (await findDialog()).findByText(ADMIN_FEEDBACK_DETAIL.replies[0].content);
    dropFocus();
  },
};

/** 匿名提的：没有回复框，写明为什么。 */
export const DetailAnonymous: Story = {
  name: "详情 · 匿名",
  beforeEach: () => installAdmin({ "admin/feedback/get": ADMIN_FEEDBACK_ANON }),
  play: async ({ userEvent }) => {
    await userEvent.click((await screen.findAllByText(ADMIN_FEEDBACK[4].title))[0]);
    await (await findDialog()).findByText(ADMIN_FEEDBACK_ANON.content);
    dropFocus();
  },
};

export const ReplyFailed: Story = {
  name: "详情 · 回复失败",
  beforeEach: () => installAdmin({ "admin/feedback/reply": "error" }),
  play: async ({ userEvent }) => {
    await userEvent.click(await ready());
    const dialog = await findDialog();
    await userEvent.type(await dialog.findByLabelText("回复"), "已经修好了，请更新后再试。");
    await userEvent.click(dialog.getByRole("button", { name: "发送回复" }));
    await dialog.findByRole("alert");
    dropFocus();
  },
};
