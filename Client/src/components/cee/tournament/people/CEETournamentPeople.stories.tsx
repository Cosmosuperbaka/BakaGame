import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { CEETournamentStoryScope } from "@/stories/CEETournamentStoryScope";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { CEETournamentInviteDialog } from "./CEETournamentInviteDialog";
import { CEETournamentMemberDialog } from "./CEETournamentMemberDialog";
import { CEETournamentRosterAdd } from "./CEETournamentRosterAdd";

const noop = () => {};
type Scene = ReturnType<typeof tournamentScene>;

const meta = {
  title: "锦标赛/人员",
  parameters: { layout: "fullscreen" },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const adding = (play?: Story["play"]): Story => ({
  render: () => (
    <CEETournamentStoryScope scene={tournamentScene("signup", "manager")}>
      <CEETournamentRosterAdd open origin={null} onClose={noop} />
    </CEETournamentStoryScope>
  ),
  play,
});
const pasting = (text: string): Story =>
  adding(async () => {
    const page = within(document.body);
    await userEvent.click(await page.findByRole("radio", { name: "批量粘贴" }));
    await userEvent.click(await page.findByRole("textbox", { name: "名单" }));
    await userEvent.paste(text);
  });
export const 加人: Story = adding();
export const 接连加了几个人: Story = adding(async () => {
  const page = within(document.body);
  for (const [index, name] of ["冬青", "Baka Cirno", "阿满"].entries()) {
    await userEvent.type(await page.findByRole("textbox", { name: "QQ 号" }), `${10001 + index}`);
    await userEvent.type(page.getByRole("textbox", { name: "参赛名" }), `${name}{Enter}`);
    await page.findByText(name);
  }
});
export const 批量加人: Story = pasting("");
export const 加人预览: Story = pasting(
  "10001 冬青 青空文库\n10002，阿满，青空文库\n10003 Baka Cirno 夜行列车\n10004 三月"
);
export const 加人有错行: Story = pasting(
  "10001 冬青 青空文库\n冬青 10001\n10002\n10001 三月\n10005，橘子，蓝色列车\n10006，柚子，蓝色列车"
);

const editing = (pick: (scene: Scene) => string): Story => ({
  render: () => {
    const scene = tournamentScene("playoffs", "manager");
    return (
      <CEETournamentStoryScope scene={scene}>
        <CEETournamentMemberDialog open memberId={pick(scene)} origin={null} onClose={noop} />
      </CEETournamentStoryScope>
    );
  },
});
export const 改等待登录的人: Story = editing(
  ({ view }) => view.members.find(({ awaiting }) => awaiting)!.id
);
export const 改上过场的人: Story = editing(
  ({ view }) => view.members.find(({ seated }) => seated)!.id
);
export const 管理员改自己: Story = {
  render: () => {
    const { view, self } = tournamentScene("playoffs", "manager");
    const own = view.members.find(({ staff }) => staff.includes("admin"))!;
    const scene = { view, self: { ...self, own: false, duties: own.staff, member: own } };
    return (
      <CEETournamentStoryScope scene={scene}>
        <CEETournamentMemberDialog open memberId={own.id} origin={null} onClose={noop} />
      </CEETournamentStoryScope>
    );
  },
};

export const 生成邀请码: Story = {
  render: () => (
    <CEETournamentStoryScope scene={tournamentScene("signup", "manager")}>
      <CEETournamentInviteDialog open origin={null} onClose={noop} />
    </CEETournamentStoryScope>
  ),
};
