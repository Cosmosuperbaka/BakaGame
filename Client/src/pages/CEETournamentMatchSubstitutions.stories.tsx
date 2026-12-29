import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { tournamentMatchPath } from "@/lib/tournament/Labels";
import { presetAccount, STORY_PROFILE } from "@/stories/fixtures/Account";
import { matchScene, tournamentScene } from "@/stories/fixtures/CEETournament";
import { dropFocus, findDialog, untilPointerReady } from "@/stories/PlayHelpers";
import { presetCEE, presetCEETournament, watched } from "@/stories/StorePresets";
import CEETournamentMatchPage from "./CEETournamentMatchPage";

const meta = {
  title: "页面/CEE 锦标赛/对局替补",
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

const MOBILE = { viewport: { value: "mobile", isRotated: false } };

const routeOf = (match: CEETournamentMatchView, query = "") => ({
  router: {
    route: `${tournamentMatchPath(match.tournamentId, match.id)}${query}`,
    path: tournamentMatchPath(":tournamentId", ":matchId"),
  },
});

function withSeatSubstitute(match: CEETournamentMatchView, subLabel = "外援小岚") {
  const [first, ...rest] = match.seats;
  if (!first) return match;
  return {
    ...match,
    seats: [
      {
        ...first,
        id: "temp-sub-seat",
        label: subLabel,
        original: { id: first.id, label: first.label },
        online: true,
      },
      ...rest,
    ],
  };
}

function buildPreparingMatch(): CEETournamentMatchView {
  const base = matchScene("beforeReferee");
  return {
    ...withSeatSubstitute(base, "外援小岚"),
    duties: ["admin", "referee"],
    actions: { ...base.actions, substitute: true },
  };
}

function buildLockedLiveMatch(): CEETournamentMatchView {
  const base = matchScene("xray");
  return {
    ...withSeatSubstitute(base, "外援小岚"),
    duties: ["admin", "referee", "director"],
    actions: { ...base.actions, substitute: false },
  };
}

function buildBrawlSubMatch(): CEETournamentMatchView {
  const base = matchScene("brawl");
  return withSeatSubstitute(base, "外援小岚");
}

function matchStory(
  build: () => CEETournamentMatchView,
  query = "",
  withTournamentRoster = false
): Story {
  const sample = build();
  return {
    parameters: routeOf(sample, query),
    beforeEach: () => {
      const { view } = tournamentScene("playoffs", "manager");
      presetCEETournament({
        match: watched(build()),
        ...(withTournamentRoster
          ? { tournament: watched({ ...view, id: sample.tournamentId }) }
          : {}),
      });
    },
  };
}

async function openSubstituteDialog(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  const button = await canvas.findByRole("button", { name: "安排替补" });
  await userEvent.click(await untilPointerReady(button));
  await findDialog("单场替补");
  dropFocus();
}

export const 准备期安排替补: Story = {
  ...matchStory(buildPreparingMatch, "", true),
  play: async ({ canvasElement }) => openSubstituteDialog(canvasElement),
};

export const 准备期安排替补手机: Story = {
  ...准备期安排替补,
  tags: ["mobile"],
  globals: MOBILE,
};

export const 对局中替补同显与首题锁定: Story = matchStory(buildLockedLiveMatch, "?view=player");

export const 对局中替补同显手机: Story = {
  ...对局中替补同显与首题锁定,
  tags: ["mobile"],
  globals: MOBILE,
};

export const 混战替补同显手机: Story = {
  ...matchStory(buildBrawlSubMatch),
  tags: ["mobile"],
  globals: MOBILE,
};
