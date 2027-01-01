import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import type {
  CEETournamentMemberView,
  CEETournamentStar,
  CEETournamentStarRules,
} from "@bakagame/shared";
import type { TournamentManagePart } from "@/lib/tournament/Labels";
import { tournamentPageScene } from "@/stories/CEETournamentPageScene";
import { presetAccount, STORY_PROFILE } from "@/stories/fixtures/Account";
import { panelScene, type TournamentMoment } from "@/stories/fixtures/CEETournament";
import { dropFocus, findDialog } from "@/stories/PlayHelpers";
import { presetCEE } from "@/stories/StorePresets";
import CEETournamentPage from "./CEETournamentPage";

const meta = {
  title: "页面/CEE 锦标赛/赛事管理",
  component: CEETournamentPage,
  tags: ["page"],
  parameters: { layout: "fullscreen" },
  beforeEach: () => {
    presetCEE({ connected: true });
    return presetAccount({ status: "signedIn", profile: STORY_PROFILE });
  },
} satisfies Meta<typeof CEETournamentPage>;
export default meta;
type Story = StoryObj<typeof meta>;

type Options = NonNullable<Parameters<typeof tournamentPageScene>[1]>;
const manage = (
  moment: TournamentMoment,
  part: TournamentManagePart,
  options: Omit<Options, "role" | "tab" | "part"> = {}
): Story => tournamentPageScene(moment, { role: "manager", tab: "manage", part, ...options });

/** 邀请码用掉一个，看得到是谁用的；三个页签看的是同一份数据。 */
const people = (query: string): Story =>
  manage("signup", "people", {
    query,
    alter: ({ view, self }) => ({
      self,
      view: {
        ...view,
        invites: view.invites.map((invite, index) =>
          index ? invite : { ...invite, memberId: view.players[0]!.id }
        ),
      },
    }),
  });
export const 人员名单: Story = people("");
export const 人员队伍: Story = people("?view=teams");
export const 人员邀请码: Story = people("?view=invites");
/** 刚建好的赛事：名单上只有主办方自己，赛制也还没排。 */
export const 人员还没有选手: Story = manage("signup", "people", {
  alter: ({ view, self }) => ({
    self,
    view: {
      ...view,
      teams: [],
      players: [],
      invites: [],
      members: view.members.filter(({ id }) => id === self.member?.id),
      stages: [],
      boards: [],
      matches: [],
    },
  }),
});
const many = (members: readonly CEETournamentMemberView[]) =>
  Array.from({ length: 96 }, (_, index) => ({
    ...members[index % members.length]!,
    id: `many${index}`,
    label: `${members[index % members.length]!.label}${index}`,
  }));
export const 人员上百人: Story = manage("signup", "people", {
  alter: ({ view, self }) => ({ self, view: { ...view, members: many(view.members) } }),
});
export const 信息: Story = manage("signup", "info");
export const 信息已开打: Story = manage("playoffs", "info");

/** 赛事已经关掉血战，淘汰赛仍单独规定为开。选择来源只看预览，不改通用草稿。 */
export const 管理规则阶段预览: Story = {
  ...manage("signup", "rules", {
    alter: ({ view, self }) => ({
      self,
      view: {
        ...view,
        rules: { ...view.rules, settings: { ...view.rules.settings, nonstopMode: false } },
        stages: view.stages.map((stage) =>
          stage.name === "淘汰赛"
            ? {
                ...stage,
                rules: {
                  ...stage.rules,
                  settings: { ...view.rules.settings, nonstopMode: true },
                },
              }
            : stage
        ),
      },
    }),
  }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const source = await canvas.findByRole("combobox", { name: "复制来源" }, { timeout: 10_000 });
    await userEvent.click(source);
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(await page.findByRole("option", { name: "阶段 · 淘汰赛" }));
    await expect(await canvas.findByText(/阶段单独规定 · 血战开启/)).toBeVisible();
    await expect(canvas.getByRole("switch", { name: "血战模式" })).not.toBeChecked();
    await expect(canvas.getByRole("button", { name: "保存规则" })).toBeDisabled();
    dropFocus();
  },
};

export const 对局: Story = manage("playoffs", "matches");
export const 对局与训练房入口: Story = {
  ...对局,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // 等懒加载的管理页分块渲染完成，确认不再散落旧的「开练习房」按钮。
    await canvas.findByRole("heading", { level: 1 }, { timeout: 10_000 });
    await expect(canvas.queryByRole("button", { name: /开练习房/ })).toBeNull();
    // 统一从赛事页首唯一「训练房」入口打开，并验证自定义设置的单值复制控件可用。
    const entry = await canvas.findByRole("button", { name: "训练房" }, { timeout: 10_000 });
    await userEvent.click(entry);
    const dialog = await findDialog("创建训练房");
    await userEvent.click(
      within(dialog.getByRole("radiogroup", { name: "训练房创建方式" })).getByRole("radio", {
        name: "自定义设置",
      })
    );
    await dialog.findByRole("combobox", { name: "模板复制项" });
    dropFocus();
  },
};
export const 对局待安排: Story = manage("playoffs", "matches", { query: "?show=ready" });
export const 对局还没锁定赛制: Story = manage("signup", "matches");
export const 对局刚锁定赛制: Story = manage("drawn", "matches");
export const 对局有过期没打的: Story = manage("league", "matches", {
  alter: ({ view, self }) => ({
    self,
    view: {
      ...view,
      matches: view.matches.map((match, index, all) =>
        index === all.findIndex(({ status }) => status === "waiting")
          ? { ...match, status: "expired" }
          : match
      ),
    },
  }),
});
export const 对局还没有赛制: Story = manage("signup", "matches", {
  alter: ({ view, self }) => ({ self, view: { ...view, stages: [], matches: [] } }),
});

export const 预测: Story = manage("league", "predictions", {
  alter: ({ view, self }) => ({ self, view: { ...view, unanswered: 1 } }),
  // 赛事与预测出自两份故事数据：只取不提到对局与选手的自定义几项，摆出各种状态。
  more: () => {
    const { predictions } = panelScene("betting");
    const custom = predictions.predictions.find(({ spec }) => spec.kind === "custom")!;
    const asking = (title: string) => ({ ...custom, spec: { ...custom.spec, title } });
    return {
      predictions: {
        ...predictions,
        predictions: [
          { ...asking("开幕式会不会超过二十分钟"), id: "answer", status: "closed" },
          custom,
          {
            ...asking("抽签时会不会抽到上届冠亚军同组"),
            id: "done",
            status: "settled",
            winners: ["0"],
            note: "以直播录像为准",
          },
        ],
      },
    };
  },
});
const BETS = "?play=bet";
export const 预测淘汰赛: Story = manage("playoffs", "predictions", {
  query: BETS,
  more: () => ({ predictions: panelScene("playoffs").predictions }),
});
export const 预测已结束: Story = manage("finished", "predictions", {
  query: BETS,
  more: () => ({ predictions: panelScene("finished").predictions }),
});
const nothing = () => ({
  predictions: { ...panelScene("betting").predictions, predictions: [], board: [], gamblers: 0 },
});
export const 预测还没开过: Story = manage("major", "predictions", { query: BETS, more: nothing });

const awards = (
  moment: "finished" | "playoffs",
  starRules: CEETournamentStarRules,
  stars?: CEETournamentStar[]
): Story =>
  manage(moment, "stars", {
    alter: ({ view, self }) => ({
      self,
      view: { ...view, starRules, stars: stars ?? view.stars },
    }),
    more: () => ({ stats: panelScene(moment).stats }),
  });
const BY_DATA: CEETournamentStarRules = { MVP: { by: "data" }, EVP: { by: "data" } };
export const 奖项系统评选: Story = awards("finished", BY_DATA);
export const 奖项打到一半: Story = awards("playoffs", BY_DATA);
/** 时间到了，还有对局没打。 */
export const 奖项评不出来: Story = awards("finished", BY_DATA, []);
/** 从系统评的那几位改起。 */
export const 奖项手动颁发: Story = {
  ...奖项系统评选,
  play: async () => {
    const page = within(document.body);
    for (const title of ["MVP", "EVP"]) {
      const group = await page.findByRole("group", { name: `${title} 怎么评` });
      await userEvent.click(within(group).getByRole("radio", { name: /手动颁发/ }));
    }
  },
};
/** 说好手动颁发、还没挑人；EVP 不设。 */
export const 奖项还没挑人: Story = awards(
  "finished",
  { MVP: { by: "host", memberIds: [] }, EVP: { by: "none" } },
  []
);

export const 赛事通行证还没开: Story = manage("signup", "predictions", { more: nothing });
export const 赛事通行证排好了: Story = {
  ...赛事通行证还没开,
  play: async () => {
    const page = within(document.body);
    await userEvent.click(await page.findByRole("switch", { name: /开赛事通行证/ }));
  },
};
/** 赛制还没开打：每一项都能改，改了名额提醒已经挑好的要重来。 */
export const 赛事通行证开着: Story = manage("major", "predictions", {
  alter: ({ view, self }) => ({ self, view: { ...view, matches: [] } }),
  more: () => ({ predictions: panelScene("pickemOpen").predictions }),
});
export const 赛事通行证已开打: Story = manage("major", "predictions", {
  more: () => ({ predictions: panelScene("pickem").predictions }),
});
export const 赛事通行证没有赛制: Story = manage("signup", "predictions", {
  query: "?play=coin",
  alter: ({ view, self }) => ({ self, view: { ...view, stages: [], matches: [] } }),
  more: nothing,
});
export const 预测打不开: Story = manage("playoffs", "predictions", {
  more: () => ({ panelError: { code: "UNKNOWN", message: "打开失败，请稍后重试" } }),
});
