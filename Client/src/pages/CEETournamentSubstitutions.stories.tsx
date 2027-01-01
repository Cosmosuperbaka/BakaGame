import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import type { CEETournamentSelfView, CEETournamentView } from "@bakagame/shared";
import { packCEETournamentLines, unpackCEETournamentLines } from "@bakagame/shared/values";
import { tournamentPageScene } from "@/stories/CEETournamentPageScene";
import { presetAccount, STORY_PROFILE } from "@/stories/fixtures/Account";
import { panelScene, tournamentScene } from "@/stories/fixtures/CEETournament";
import { dropFocus, findDialog, untilPointerReady } from "@/stories/PlayHelpers";
import { presetCEE } from "@/stories/StorePresets";
import CEETournamentPage from "./CEETournamentPage";

const meta = {
  title: "页面/CEE 锦标赛/单场替补",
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

const MOBILE = { viewport: { value: "mobile", isRotated: false } };

/** 瑞士轮的个人对局中，一方已有替补，另一方仍可指定。 */
function withWaitingSubstitution({
  view,
  self,
}: {
  view: CEETournamentView;
  self: CEETournamentSelfView;
}) {
  const waiting = view.matches.find((match) => match.status === "waiting" && !match.exhibition);
  if (!waiting) throw new Error("提前安排替补需要一场尚未开题的正式赛");
  const original = view.players.find((player) => player.id === waiting.entrantIds[0]);
  const replacement = view.members.find(
    (member) => member.awaiting === null && !waiting.entrantIds.includes(member.id)
  );
  if (!original || !replacement) throw new Error("提前安排替补需要原选手和一名可用的替补");
  return {
    self,
    view: {
      ...view,
      matches: view.matches.map((match) =>
        match.id === waiting.id
          ? {
              ...match,
              substitutions: [
                {
                  originalId: original.id,
                  originalLabel: original.label,
                  memberId: replacement.id,
                  label: replacement.label,
                  entrantId: original.id,
                },
              ],
            }
          : match
      ),
    },
  };
}

/** 为多场对局挂上替补，方便验收对阵图/完整流程图里的紧凑 `替` 标签与连线。 */
function withBracketSubstitutions({
  view,
  self,
}: {
  view: CEETournamentView;
  self: CEETournamentSelfView;
}) {
  const nextMatches = view.matches.map((match, index) => {
    if (match.exhibition || index > 3) return match;
    const entrantId = match.entrantIds[index % match.entrantIds.length]!;
    const original = view.players.find(
      (player) => player.teamId === entrantId || player.id === entrantId
    );
    if (!original) return match;
    return {
      ...match,
      substitutions: [
        {
          originalId: original.id,
          originalLabel: original.label,
          memberId: `sub-ext-${index}`,
          label: index === 1 ? "超长外援名字测试" : index === 2 ? "外援小岚" : "候补阿明",
          entrantId,
        },
      ],
    };
  });
  return { self, view: { ...view, matches: nextMatches } };
}

/** 赛中本人以替补身份上场，并展示未结算的替补小局统计。 */
function withRunningSubstitute({
  view,
  self,
}: {
  view: CEETournamentView;
  self: CEETournamentSelfView;
}) {
  const live = view.matches.find((match) => match.status === "live" && !match.exhibition);
  if (!live) return { view, self };
  const entrantId = live.entrantIds[0]!;
  const original = view.players.find(
    (player) => player.teamId === entrantId || player.id === entrantId
  );
  if (!original) return { view, self };
  const subId = "temp-me-sub";
  const subLabel = STORY_PROFILE.name;
  return {
    self: {
      ...self,
      enter: [...new Set([...self.enter, live.id])],
      member: self.member ? { ...self.member, id: subId, label: subLabel } : null,
    },
    view: {
      ...view,
      matches: view.matches.map((match) =>
        match.id === live.id
          ? {
              ...match,
              substitutions: [
                {
                  originalId: original.id,
                  originalLabel: original.label,
                  memberId: subId,
                  label: subLabel,
                  entrantId,
                },
              ],
            }
          : match
      ),
      substitutions: [
        {
          originalId: original.id,
          originalLabel: original.label,
          memberId: subId,
          label: subLabel,
          games: 1,
          totalGames: 2,
          tookOver: null,
        },
      ],
    },
  };
}

/** 赛后同屏对比：冠军席位 3/4 局严格过半接替，另一席位 1/2 局未过半归属不变。 */
function withFinishedContrast({
  view,
  self,
}: {
  view: CEETournamentView;
  self: CEETournamentSelfView;
}) {
  const soloBoard = view.boards[1];
  if (!soloBoard || soloBoard.rows.length < 2) return { view, self };
  const firstId = soloBoard.rows[0]!.entrantId;
  const secondId = soloBoard.rows[1]!.entrantId;
  const first = view.players.find((player) => player.id === firstId);
  const second = view.players.find((player) => player.id === secondId);
  if (!first || !second) return { view, self };
  return {
    self,
    view: {
      ...view,
      players: view.players.map((player) =>
        player.id === first.id
          ? { ...player, successor: { id: "temp-sub-win", label: "外援小岚" } }
          : player
      ),
      substitutions: [
        {
          originalId: first.id,
          originalLabel: first.label,
          memberId: "temp-sub-win",
          label: "外援小岚",
          games: 3,
          totalGames: 4,
          tookOver: true,
        },
        {
          originalId: second.id,
          originalLabel: second.label,
          memberId: "temp-sub-stay",
          label: "候补阿明",
          games: 1,
          totalGames: 2,
          tookOver: false,
        },
      ],
    },
  };
}

async function openWaitingSubDialog(canvasElement: HTMLElement, switchToQq = false) {
  const canvas = within(canvasElement);
  const card = await canvas.findByRole("button", { name: /替补 / });
  await userEvent.click(await untilPointerReady(card));
  const detail = await findDialog();
  await userEvent.click(
    await untilPointerReady(await detail.findByRole("button", { name: "替补" }))
  );
  const editor = await findDialog("单场替补");
  await expect(await editor.findByRole("button", { name: "改派" })).toBeEnabled();
  const assign = await editor.findByRole("button", { name: "指定替补" });
  await userEvent.click(await untilPointerReady(assign));
  if (switchToQq) {
    const qq = await editor.findByRole("radio", { name: "填 QQ 号" });
    await userEvent.click(await untilPointerReady(qq));
  }
  const target = switchToQq
    ? await editor.findByRole("textbox", { name: "QQ 号" })
    : await editor.findByRole("group", { name: "选择替补成员" });
  await waitFor(() => expect(target).toBeVisible());
  const refund = await editor.findByRole("radio", { name: "作废退款" });
  await expect(refund).toBeChecked();
  if (switchToQq) {
    const keep = await editor.findByRole("radio", { name: "保留预测" });
    await userEvent.click(await untilPointerReady(keep));
    await expect(keep).toBeChecked();
  }
  const submit = await editor.findByRole("button", { name: "确认指定" });
  submit.scrollIntoView({ block: "nearest" });
  dropFocus();
}

export const 提前安排替补: Story = {
  ...tournamentPageScene("major", {
    role: "manager",
    tab: "bracket",
    query: "?stage=m&view=stage",
    alter: withWaitingSubstitution,
  }),
  play: async ({ canvasElement }) => openWaitingSubDialog(canvasElement),
};

export const 提前安排替补手机: Story = {
  ...提前安排替补,
  tags: ["mobile"],
  globals: MOBILE,
  play: async ({ canvasElement }) => openWaitingSubDialog(canvasElement, true),
};

export const 对阵图替补同显: Story = tournamentPageScene("playoffs", {
  tab: "bracket",
  alter: withBracketSubstitutions,
});

export const 对阵图替补同显手机: Story = {
  ...对阵图替补同显,
  tags: ["mobile"],
  globals: MOBILE,
};

export const 赛中替补与未结算记录: Story = tournamentPageScene("playoffs", {
  role: "player",
  tab: "home",
  alter: withRunningSubstitute,
});

export const 赛中替补与未结算记录手机: Story = {
  ...赛中替补与未结算记录,
  tags: ["mobile"],
  globals: MOBILE,
};

export const 赛后归属对比: Story = tournamentPageScene("finished", {
  tab: "standings",
  query: "?board=1",
  alter: withFinishedContrast,
});

export const 赛后归属对比手机: Story = {
  ...赛后归属对比,
  tags: ["mobile"],
  globals: MOBILE,
};

/** 赛后数据页仍认实际参赛者：未报名临时替补单列统计并标注替补注记。 */
export const 赛后数据仍认实际参赛者: Story = tournamentPageScene("finished", {
  tab: "stats",
  alter: withFinishedContrast,
  more: () => {
    const { view } = tournamentScene("finished");
    const stats = panelScene("finished").stats!;
    const soloWinner = view.boards[1]?.rows[0]?.entrantId;
    const matchIndex = stats.matches.findIndex((entry) =>
      unpackCEETournamentLines(entry.lines).some((line) => line.memberId === soloWinner)
    );
    if (!soloWinner || matchIndex < 0) return { stats };
    const nextMatches = stats.matches.map((entry, index) => {
      if (index !== matchIndex) return entry;
      const lines = unpackCEETournamentLines(entry.lines).map((line) =>
        line.memberId === soloWinner ? { ...line, memberId: "temp-sub-win" } : line
      );
      return { ...entry, lines: packCEETournamentLines(lines) };
    });
    return { stats: { ...stats, matches: nextMatches } };
  },
});
