import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen } from "storybook/test";
import { dropFocus, findDialog, untilPointerReady } from "@/stories/PlayHelpers";
import { ADMIN_TOURNAMENTS, adminPanelFrame, installAdmin } from "@/stories/fixtures/Admin";
import { TournamentsPanel } from "./TournamentsPanel";

/** 赛事：全站赛事的列表，新建、修改、换创建者与删除。 */
const meta = {
  title: "Admin/TournamentsPanel",
  component: TournamentsPanel,
  tags: ["overlay"],
  decorators: [adminPanelFrame],
} satisfies Meta<typeof TournamentsPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

const FIRST = ADMIN_TOURNAMENTS[0]!.title;
const ready = () => screen.findByRole("button", { name: FIRST });
const openFirst = async (userEvent: { click: (element: Element) => Promise<void> }) => {
  await userEvent.click(await ready());
  const dialog = await findDialog(FIRST);
  await dialog.findByLabelText("标题");
  return dialog;
};

export const WithData: Story = {
  name: "有数据",
  beforeEach: () => installAdmin(),
  play: async () => {
    await ready();
  },
};

export const Empty: Story = {
  name: "一个都没有",
  beforeEach: () => installAdmin({ "admin/tournaments/list": { items: [], total: 0 } }),
  play: async () => {
    await screen.findByText("还没有办过赛事。");
  },
};

export const Loading: Story = {
  name: "加载中",
  beforeEach: () => installAdmin({ "admin/tournaments/list": "pending" }),
};

export const Failed: Story = {
  name: "读取失败",
  beforeEach: () => installAdmin({ "admin/tournaments/list": "error" }),
  play: async () => {
    await screen.findByText("赛事没有读出来");
  },
};

export const Detail: Story = {
  name: "修改",
  beforeEach: () => installAdmin(),
  play: async ({ userEvent }) => {
    await openFirst(userEvent);
    dropFocus();
  },
};

export const DetailLoading: Story = {
  name: "修改 · 加载中",
  beforeEach: () => installAdmin({ "admin/tournaments/get": "pending" }),
  play: async ({ userEvent }) => {
    await userEvent.click(await ready());
    await findDialog(FIRST);
    dropFocus();
  },
};

type Events = Parameters<typeof openFirst>[0] & {
  type: (element: Element, text: string) => Promise<void>;
};
const searchOwner = async (userEvent: Events) => {
  const dialog = await openFirst(userEvent);
  await userEvent.click(dialog.getByRole("button", { name: "换人" }));
  await userEvent.type(await dialog.findByRole("combobox", { name: "换一位创建者" }), "月");
  return { dialog, found: await screen.findByRole("option", { name: /803973/ }) };
};

/** 搜索结果浮在表单之上。 */
export const SearchOwner: Story = {
  name: "修改 · 搜创建者",
  beforeEach: () => installAdmin(),
  play: async ({ userEvent }) => {
    await searchOwner(userEvent);
  },
};

/** 弹窗是模态的，浮在它上面的搜索结果也要点得动。 */
export const ChangeOwner: Story = {
  name: "修改 · 换了创建者",
  beforeEach: () => installAdmin(),
  play: async ({ userEvent }) => {
    const { dialog, found } = await searchOwner(userEvent);
    await untilPointerReady(found);
    await userEvent.click(found);
    await dialog.findByText("803973");
    dropFocus();
  },
};

export const SaveFailed: Story = {
  name: "修改 · 保存失败",
  beforeEach: () => installAdmin({ "admin/tournaments/update": "error" }),
  play: async ({ userEvent }) => {
    const dialog = await openFirst(userEvent);
    await userEvent.click(dialog.getByRole("switch", { name: "官方赛事" }));
    await userEvent.click(dialog.getByRole("button", { name: "保存" }));
    await dialog.findByRole("alert");
    dropFocus();
  },
};

export const ConfirmRemove: Story = {
  name: "删除确认",
  beforeEach: () => installAdmin(),
  play: async ({ userEvent }) => {
    const dialog = await openFirst(userEvent);
    await userEvent.click(dialog.getByRole("button", { name: "删除这个赛事" }));
    await screen.findByRole("dialog", { name: "删除这个赛事？" });
    dropFocus();
  },
};

export const Create: Story = {
  name: "新建",
  beforeEach: () => installAdmin(),
  play: async ({ userEvent }) => {
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "新建赛事" }));
    await findDialog("新建赛事");
    dropFocus();
  },
};
