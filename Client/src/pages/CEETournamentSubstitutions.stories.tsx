import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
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

/** 为一场未开打的对局预置一名替补，便于直接验收改派、撤销与指定新席位。 */
function withWaitingSubstitution({
  view,
  self,
}: {
  view: CEETournamentView;
  self: CEETournamentSelfView;
}) {
  const waiting = view.matches.find((match) => !match.begun && !match.result && !match.exhibition);
  if (!waiting) return { view, self };
  const teamId = waiting.entrantIds[0]!;
  const original = view.players.find((player) => player.teamId === teamId || player.id === teamId);
  const replacement = view.members.find(
    (member) =>
      member.awaiting === null &&
      !waiting.entrantIds.includes(member.id) &&
      !view.players.some(
        (player) => waiting.entrantIds.includes(player.teamId ?? "") && player.id === member.id
      )
  );
  if (!original || !replacement) return { view, self };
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
                  entrantId: teamId,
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
          tookOver: false,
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

async function openFirstWaitingSubDialog(canvasElement: HTMLElement, switchToQq = false) {
  const { view } = tournamentScene("playoffs", "manager");
  const waiting = view.matches.find((match) => !match.begun && !match.result && !match.exhibition);
  if (!waiting) return;
  const canvas = within(canvasElement);
  const card = await canvas.findByRole("button", { name: new RegExp(waiting.title) });
  await userEvent.click(await untilPointerReady(card));
  const detail = await findDialog();
  await userEvent.click(await detail.findByRole("button", { name: "替补" }));
  const editor = await findDialog("单场替补");
  const assign = await editor.findByRole("button", { name: "指定替补" });
  await userEvent.click(await untilPointerReady(assign));
  if (switchToQq) {
    await userEvent.click(await editor.findByRole("radio", { name: "填 QQ 号" }));
  }
  dropFocus();
}

export const 提前安排替补: Story = {
  ...tournamentPageScene("playoffs", {
    role: "manager",
    tab: "bracket",
    alter: withWaitingSubstitution,
  }),
  play: async ({ canvasElement }) => openFirstWaitingSubDialog(canvasElement, false),
};

export const 提前安排替补手机: Story = {
  ...tournamentPageScene("playoffs", {
    role: "manager",
    tab: "bracket",
    alter: withWaitingSubstitution,
  }),
  tags: ["mobile"],
  globals: MOBILE,
  play: async ({ canvasElement }) => openFirstWaitingSubDialog(canvasElement, true),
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
