import type { Meta, StoryObj } from "@storybook/react-vite";
import type { InviteCheck } from "@/hooks/UseCEETournamentInvite";
import { DEAD_INVITE_TEXT } from "@/lib/tournament/Enroll";
import { presetAccount, STORY_PROFILE } from "@/stories/fixtures/Account";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { presetCEE } from "@/stories/StorePresets";
import { CEETournamentInvitation } from "./CEETournamentApplyCard";
import { CEETournamentScopeContext, useCEETournamentScopeValue } from "../CEETournamentScope";

const noop = () => {};
/** 点邀请链接进来的那一块，能不能用由服务端答；这里直接给出几种答案。 */
function Invitation({ check, open = false }: { check: InviteCheck; open?: boolean }) {
  const { view } = tournamentScene("signup");
  const scope = useCEETournamentScopeValue(view, null, noop);
  return (
    <CEETournamentScopeContext.Provider value={scope}>
      <div className="max-w-md p-6">
        <section aria-label="报名" className="space-y-3 rounded-md border bg-panel p-5">
          <h2 className="text-lg font-semibold">凭邀请码参赛</h2>
          <CEETournamentInvitation
            code="ABCD2345EFGH"
            check={check}
            onDone={noop}
            onIgnore={open ? noop : null}
          />
        </section>
      </div>
    </CEETournamentScopeContext.Provider>
  );
}

const meta = {
  title: "锦标赛/邀请链接",
  component: Invitation,
  parameters: { layout: "fullscreen" },
  beforeEach: () => {
    presetCEE({ connected: true });
    return presetAccount({ status: "signedIn", profile: STORY_PROFILE });
  },
} satisfies Meta<typeof Invitation>;
export default meta;
type Story = StoryObj<typeof meta>;

export const 正在查邀请码: Story = { args: { check: { status: "checking" } } };
export const 邀请码能用: Story = {
  args: {
    check: {
      status: "usable",
      offer: { player: true, staff: [], team: "放课后茶会" },
      refuse: () => {},
    },
  },
};
export const 邀请码请来当裁判: Story = {
  args: {
    check: {
      status: "usable",
      offer: { player: false, staff: ["referee", "director"], team: null },
      refuse: () => {},
    },
  },
};
export const 邀请码用过了: Story = {
  args: { check: { status: "dead", message: DEAD_INVITE_TEXT.INVITE_USED! } },
};
export const 邀请码不对还能报名: Story = {
  args: { check: { status: "dead", message: DEAD_INVITE_TEXT.INVITE_NOT_FOUND! }, open: true },
};
export const 没查成邀请码: Story = {
  args: {
    check: { status: "failed", message: "操作太频繁了，过一会儿再试", retry: noop },
  },
};
