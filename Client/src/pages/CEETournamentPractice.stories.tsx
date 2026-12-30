import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { tournamentMatchPath } from "@/lib/tournament/Labels";
import { presetAccount, STORY_PROFILE } from "@/stories/fixtures/Account";
import {
  crowded,
  matchScene,
  practiceEntries,
  practiceMatchScene,
  TOURNAMENT_ID,
} from "@/stories/fixtures/CEETournament";
import { dropFocus } from "@/stories/PlayHelpers";
import { presetCEE, presetCEETournament, watched } from "@/stories/StorePresets";
import CEETournamentMatchPage from "./CEETournamentMatchPage";

const meta = {
  title: "页面/CEE 锦标赛/练习房",
  component: CEETournamentMatchPage,
  tags: ["page"],
  parameters: { layout: "fullscreen" },
  beforeEach: () => {
    presetCEE({ connected: true });
    return presetAccount({ status: "signedIn", profile: STORY_PROFILE });
  },
} satisfies Meta<typeof CEETournamentMatchPage>;
export default meta;
type Story = StoryObj<typeof meta>;

const routeOf = (tournamentId: string, matchId: string) => ({
  router: {
    route: tournamentMatchPath(tournamentId, matchId),
    path: tournamentMatchPath(":tournamentId", ":matchId"),
  },
});

const room = (build: () => CEETournamentMatchView): Story => {
  const sample = build();
  return {
    parameters: routeOf(sample.tournamentId, sample.id),
    beforeEach: () => presetCEETournament({ match: watched(build()) }),
  };
};

/** 练习房开打前：席位默认展开，展示空位、在线真人、离线真人、模拟选手与一键填满。 */
export const 等人入座: Story = room(() => {
  const base = matchScene("beforeReferee");
  const seats = base.seats.map((seat, index) => ({
    ...seat,
    online: index === 0 || index === 2,
  }));
  const occupants = seats.map((seat, index) => {
    if (index === 0) return { seatId: seat.id, kind: "account" as const, label: "雾切" };
    if (index === 2) return { seatId: seat.id, kind: "bot" as const };
    if (index === 3) return { seatId: seat.id, kind: "account" as const, label: "松果" };
    return { seatId: seat.id, kind: "empty" as const };
  });
  return practiceMatchScene("beforeReferee", {
    source: practiceEntries()[0]!.source,
    manage: true,
    occupants,
    patch: {
      duties: ["referee", "director"],
      seats,
      phase: "open",
    },
  });
});

/** 选手配模拟选手正在答题：席位条自动收起不挤占作答区，网页端显示正式比赛客户端提示。 */
export const 选手配模拟选手正在打: Story = room(() => {
  const base = matchScene("player");
  const ownSeatId = base.seatId!;
  const occupants = base.seats.map((seat) =>
    seat.id === ownSeatId
      ? { seatId: seat.id, kind: "account" as const, label: STORY_PROFILE.name }
      : { seatId: seat.id, kind: "bot" as const }
  );
  return practiceMatchScene("player", {
    manage: true,
    occupants,
    patch: {
      duties: ["player"],
      seats: base.seats.map((seat) => ({ ...seat, online: true })),
    },
  });
});

/** 裁判视角正在打：顶部一条紧凑的练习房控制条，下面紧跟比分、裁判台与导播台。 */
export const 裁判视角: Story = room(() =>
  practiceMatchScene("referee", {
    manage: true,
    patch: {
      duties: ["referee", "director"],
    },
  })
);

/** 开打后展开席位区，随时可换人、腾空或放模拟选手。 */
export const 裁判视角展开席位: Story = {
  ...裁判视角,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: /^席位/ }));
    dropFocus();
  },
};

/** 混战多席位：8 方混战待入座，检验多列排布、一键填满与滚动区。 */
export const 混战多席位: Story = room(() => {
  const many = crowded(matchScene("brawlReferee"), 8);
  const occupants = many.seats.map((seat, index) => {
    if (index === 0) return { seatId: seat.id, kind: "account" as const, label: "雾切" };
    if (index === 1 || index === 2) return { seatId: seat.id, kind: "bot" as const };
    if (index === 3) return { seatId: seat.id, kind: "account" as const, label: "小岚" };
    return { seatId: seat.id, kind: "empty" as const };
  });
  const seats = many.seats.map((seat, index) => ({
    ...seat,
    online: index <= 2,
  }));
  return practiceMatchScene("brawlReferee", {
    manage: true,
    occupants,
    patch: {
      ...many,
      question: null,
      result: null,
      stats: null,
      phase: "open",
      duties: ["referee", "director"],
      seats,
      board: {
        ...many.board,
        questions: 0,
        rows: many.board.rows.map((row) => ({
          ...row,
          score: 0,
          hits: 0,
          rank: 1,
          matchPoint: false,
        })),
      },
    },
  });
});

/** 练习房打完：看结果、本场数据与回放，仍能从头再来或关闭房间。 */
export const 打完: Story = room(() => {
  const base = matchScene("finished");
  return practiceMatchScene("finished", {
    manage: true,
    patch: {
      duties: ["referee", "director"],
      seats: base.seats.map((seat) => ({ ...seat, online: true })),
    },
  });
});

/** 未登录用户凭链接打开练习房：提示先登录。 */
export const 未登录打开练习房: Story = {
  parameters: routeOf(TOURNAMENT_ID, "PRAC0001"),
  beforeEach: () => {
    const restore = presetAccount({ status: "guest", profile: null });
    presetCEETournament({
      match: watched<CEETournamentMatchView>(null, {
        gone: true,
        error: { code: "MATCH_NOT_FOUND", message: "对局不存在，或者你没有观看权限" },
      }),
    });
    return restore;
  },
};

/** 练习房双身份与局内聊天：支持切换「仅当导播」，并验证聊天折叠控制可用。 */
export const 练习房双身份与聊天: Story = {
  ...room(() => {
    const base = matchScene("referee");
    return practiceMatchScene("referee", {
      manage: true,
      switchRole: true,
      patch: {
        duties: ["referee", "director"],
        chat: {
          channel: "all",
          messages: [
            {
              id: "prac-chat-1",
              createdAt: Date.now() - 80_000,
              channel: "team",
              memberId: "p1",
              label: "雾切",
              role: "player",
              entrantId: base.entrants[0]!.id,
              text: "先热身试一下抢答节奏。",
            },
            {
              id: "prac-chat-2",
              createdAt: Date.now() - 25_000,
              channel: "all",
              memberId: "r1",
              label: "小岚",
              role: "referee",
              entrantId: null,
              text: "收到，准备开始模拟题。",
            },
          ],
        },
      },
    });
  }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const roleToggle = await canvas.findByRole("switch", { name: "仅当导播" });
    await expect(roleToggle).toBeEnabled();
    await expect(roleToggle).not.toBeChecked();
    const chatToggle = await canvas.findByRole("button", { name: /^对局聊天/ });
    await expect(chatToggle).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(chatToggle);
    await expect(chatToggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(chatToggle);
    await expect(chatToggle).toHaveAttribute("aria-expanded", "true");
    dropFocus();
  },
};
