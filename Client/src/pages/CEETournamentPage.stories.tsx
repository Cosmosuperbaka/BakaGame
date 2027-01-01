import type { Meta, StoryObj } from "@storybook/react-vite";
import type { TournamentTab } from "@/lib/tournament/Labels";
import { tournamentPageScene } from "@/stories/CEETournamentPageScene";
import { presetAccount, STORY_PROFILE } from "@/stories/fixtures/Account";
import {
  practiceEntries,
  tournamentScene,
  type TournamentRole,
} from "@/stories/fixtures/CEETournament";
import { chronicleView, type ChronicleStory } from "@/stories/fixtures/CEETournamentChronicles";
import { presetCEE, presetCEETournament, watched } from "@/stories/StorePresets";
import CEETournamentPage from "./CEETournamentPage";

const meta = {
  title: "页面/CEE 锦标赛/赛事",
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

const scene: (...args: Parameters<typeof tournamentPageScene>) => Story = tournamentPageScene;

export const 主页报名中: Story = scene("signup");
export const 主页等待审核: Story = scene("signup", { role: "applicant" });
const guest = (...args: Parameters<typeof tournamentPageScene>): Story => {
  const story = tournamentPageScene(...args);
  return {
    ...story,
    beforeEach: () => {
      // 换账号会把赛事数据清掉，先换好再摆。
      const restore = presetAccount({ status: "guest", profile: null });
      story.beforeEach();
      return restore;
    },
  };
};
/** 双方都打出来了、还没定时间的那一场里的一个人。 */
const paired: Parameters<typeof tournamentPageScene>[1] = {
  role: "player",
  alter: ({ view, self }) => {
    const nodes = view.stages.flatMap((stage) => stage.nodes);
    const own = nodes.find(({ status }) => status === "ready")!.slots[0]!.entrantId;
    const member = view.players.find(({ id, teamId }) => id === own || teamId === own)!;
    return { view, self: { ...self, enter: [], member: { ...self.member!, ...member } } };
  },
};
/** 预定的时间过了二十分钟，还没开始。 */
const overdue: NonNullable<Parameters<typeof tournamentPageScene>[1]>["alter"] = (shown) => ({
  ...shown,
  view: {
    ...shown.view,
    matches: shown.view.matches.map((match) =>
      match.status === "waiting" ? { ...match, startAt: Date.now() - 20 * 60_000 } : match
    ),
  },
});

/** 名单收好了，赛制还没排。 */
export const 主页等着排对局: Story = scene("signup", {
  role: "player",
  alter: ({ view, self }) => ({ view: { ...view, stages: [], boards: [] }, self }),
});
export const 主页对手先定了: Story = scene("signup", { role: "player" });
export const 主页对手已定: Story = scene("playoffs", paired);
export const 主页过点没开: Story = scene("playoffs", { alter: overdue });
export const 对阵图过点没开: Story = scene("playoffs", { tab: "bracket", alter: overdue });
export const 观战过点没开: Story = scene("major", { tab: "watch", alter: overdue });
export const 导播场外看比分: Story = scene("playoffs", { tab: "watch", role: "director" });
export const 场外看混战: Story = scene("placed", { tab: "watch", role: "manager" });
export const 导播场外等开赛: Story = scene("playoffs", {
  tab: "watch",
  role: "director",
  alter: (shown) => ({
    ...shown,
    view: {
      ...shown.view,
      matches: shown.view.matches.filter((match) => match.status === "waiting").slice(0, 1),
    },
  }),
});
export const 主页小组赛选手: Story = scene("groups", { role: "player" });
export const 主页淘汰赛: Story = scene("playoffs");
export const 主页轮到选手: Story = scene("playoffs", { role: "player" });
export const 主页裁判: Story = scene("playoffs", { role: "referee" });
export const 主页带练习房列表: Story = scene("playoffs", {
  role: "referee",
  alter: ({ view, self }) => ({
    view,
    self: { ...self, practices: practiceEntries() },
  }),
});
export const 主页已结束: Story = scene("finished", { role: "player" });
export const 主页没查成邀请码: Story = scene("major", { query: "?invite=ABCD2345EFGH" });
export const 主页邀请码抄漏了: Story = scene("major", { query: "?invite=ABCD-2345-EFG" });
export const 没登录点邀请链接: Story = guest("major", { query: "?invite=ABCD2345EFGH" });
export const 没登录邀请码抄漏了: Story = guest("major", { query: "?invite=ABCD-2345" });
export const 主页名单已定: Story = scene("league");
export const 对阵图淘汰赛: Story = scene("playoffs", { role: "player", tab: "bracket" });
export const 对阵图小组赛: Story = scene("groups", { role: "player", tab: "bracket" });
export const 对阵图瑞士轮: Story = scene("major", { tab: "bracket", query: "?stage=m" });
export const 对阵图循环赛: Story = scene("league", { tab: "bracket", query: "?stage=a" });
export const 成绩排名进行中: Story = scene("playoffs", { role: "player", tab: "standings" });
export const 成绩排名已结束: Story = scene("finished", { role: "player", tab: "standings" });
export const 管理赛制: Story = scene("signup", { role: "manager", tab: "manage" });
export const 管理赛制已锁定: Story = scene("drawPlanned", { role: "manager", tab: "manage" });
export const 管理赛制已开打: Story = scene("playoffs", { role: "manager", tab: "manage" });
/** 站点管理员能强行改已经开打的赛制。 */
export const 管理赛制站点管理员: Story = scene("playoffs", {
  role: "manager",
  tab: "manage",
  alter: ({ view, self }) => ({ view, self: { ...self, admin: true } }),
});
export const 管理赛制开局带分: Story = scene("unplaced", {
  role: "manager",
  tab: "manage",
  query: "?stage=f",
  alter: ({ view, self }) => ({ view: { ...view, locked: false }, self }),
});
/** 决赛只接走了各组第二名，另有一个阶段又接了同样的名次：两种提醒，都不拦着保存；还有一个阶段缺人。 */
export const 管理赛制有提醒: Story = {
  ...scene("drawPlanned", { role: "manager", tab: "manage" }),
  beforeEach: () => {
    const { view: base, self } = tournamentScene("drawPlanned", "manager");
    const view = { ...base, locked: false };
    const [split, ...rest] = view.stages;
    const last = rest.at(-1)!;
    const entries = last.entries.map((entry) =>
      entry.kind === "ranks" ? { ...entry, ranks: [2] } : entry
    );
    const stages = [
      split!,
      ...rest.slice(0, -1),
      { ...last, entries },
      { ...last, id: "again", name: "复活赛", entries: entries.slice(0, 2) },
      {
        ...last,
        id: "guests",
        name: "外卡赛",
        entries: [{ kind: "seeds" as const, count: 4, entrantIds: [view.teams[0]!.id] }],
        rules: { flow: { ...view.rules.flow, autoStart: !view.rules.flow.autoStart } },
      },
    ];
    presetCEETournament({ tournament: watched({ ...view, stages }), self });
  },
};
export const 管理规则: Story = scene("playoffs", {
  role: "manager",
  tab: "manage",
  part: "rules",
});
/** 新建的赛事还没排赛制：先挑一套常见的。 */
export const 管理赛制从头开始: Story = {
  ...scene("signup", { role: "manager", tab: "manage" }),
  beforeEach: () => {
    const { view, self } = tournamentScene("signup", "manager");
    presetCEETournament({ tournament: watched({ ...view, stages: [], boards: [] }), self });
  },
};

// ---------- 往届赛事 ----------

const past = (story: ChronicleStory, tab?: TournamentTab, role?: TournamentRole): Story =>
  tournamentPageScene("finished", {
    role,
    tab,
    alter: ({ self }) => ({ view: chronicleView(story), self }),
  });
export const 往届主页: Story = past("year");
export const 往届主页组队: Story = past("trios");
export const 往届主页没有名次: Story = past("swiss");
export const 往届对阵图小组赛: Story = past("year", "bracket");
export const 往届对阵图循环赛: Story = past("league", "bracket");
export const 往届对阵图瑞士轮: Story = past("swiss", "bracket");
export const 往届对阵图双败: Story = past("trios", "bracket");
export const 往届对阵图混战双败: Story = past("rooms", "bracket");
export const 往届对阵图自由约战: Story = past("duels", "bracket");
export const 往届成绩排名: Story = past("rooms", "standings");
export const 往届成绩排名组队: Story = past("league", "standings");
export const 往届管理: Story = past("year", "manage", "manager");
