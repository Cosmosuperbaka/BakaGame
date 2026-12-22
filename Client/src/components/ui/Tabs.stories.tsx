import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen } from "storybook/test";
import { Input } from "./Input";
import { Tabs, TabsContent, TabsKeepAlive, TabsList, TabsTrigger } from "./Tabs";

const meta = {
  title: "基础控件/Tabs",
  component: Tabs,
} satisfies Meta<typeof Tabs>;

export default meta;
type Story = StoryObj<typeof meta>;

function RoomSourceTabs({ initial = "native" }: { initial?: "native" | "original" }) {
  return (
    <Tabs defaultValue={initial} className="w-[28rem]">
      <TabsList className="mb-4">
        <TabsTrigger value="native">增强房</TabsTrigger>
        <TabsTrigger value="original">原版房</TabsTrigger>
      </TabsList>
      <TabsContent value="native" className="space-y-3">
        <p className="text-sm text-muted-foreground">增强房使用本项目的多人玩法与聊天功能。</p>
        <p className="rounded-md border border-dashed py-12 text-center text-sm text-muted-foreground">
          暂无房间
        </p>
      </TabsContent>
      <TabsContent value="original" className="space-y-3">
        <p className="text-sm text-muted-foreground">与原版玩家一起游玩，聊天仅增强版玩家可见。</p>
        <p role="status" className="rounded-md border p-4 text-sm">
          原版服务器暂未接入，暂时只能新建普通房间。
        </p>
      </TabsContent>
    </Tabs>
  );
}

export const FirstTab: Story = {
  name: "默认标签",
  render: () => <RoomSourceTabs />,
};

export const SecondTab: Story = {
  name: "第二个标签",
  render: () => <RoomSourceTabs initial="original" />,
};

/** 保活的内容：切走只是藏起来，填到一半的筛选回来时还在；切换不带动效。 */
export const KeepAlive: Story = {
  name: "切走再回来，内容还在",
  render: () => (
    <Tabs defaultValue="users" className="w-[28rem]">
      <TabsList className="mb-4">
        <TabsTrigger value="users">用户</TabsTrigger>
        <TabsTrigger value="games">对局</TabsTrigger>
      </TabsList>
      <TabsKeepAlive value="users">
        <Input aria-label="搜索" placeholder="昵称或 QQ 号" />
      </TabsKeepAlive>
      <TabsKeepAlive value="games">
        <p className="text-sm text-muted-foreground">还没有对局</p>
      </TabsKeepAlive>
    </Tabs>
  ),
  play: async ({ userEvent }) => {
    await userEvent.type(screen.getByRole("textbox", { name: "搜索" }), "小布丁");
    await userEvent.click(screen.getByRole("tab", { name: "对局" }));
    await screen.findByText("还没有对局");
    await userEvent.click(screen.getByRole("tab", { name: "用户" }));
    await screen.findByDisplayValue("小布丁");
  },
};
