import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import { CEETournamentStoryScope } from "@/stories/CEETournamentStoryScope";
import { presetAccount, STORY_PROFILE } from "@/stories/fixtures/Account";
import {
  tournamentScene,
  type TournamentMoment,
  type TournamentRole,
} from "@/stories/fixtures/CEETournament";
import { presetCEE } from "@/stories/StorePresets";
import { ownEntrantIds } from "@/lib/tournament/Entrants";
import { ownMatches } from "@/lib/tournament/OwnMatches";
import { useCEETournamentDraftStore } from "@/stores/UseCEETournamentDraftStore";
import { CEETournamentScopeContext, useCEETournamentScopeValue } from "../CEETournamentScope";
import { CEETournamentHomeTab } from "./CEETournamentHomeTab";

vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send: vi.fn((type: string) =>
    type === "cee.tournament.inviteCheck"
      ? Promise.resolve({ player: true, staff: [], team: null })
      : new Promise(() => {})
  ),
}));
beforeEach(() => {
  useCEETournamentDraftStore.setState({ drafts: {} });
  presetCEE({ connected: true });
  return presetAccount({ status: "signedIn", profile: STORY_PROFILE });
});

const page = (scene: ReturnType<typeof tournamentScene>, query = "") => (
  <MemoryRouter initialEntries={[`/${query}`]}>
    <CEETournamentStoryScope scene={scene}>
      <CEETournamentHomeTab />
    </CEETournamentStoryScope>
  </MemoryRouter>
);
const show = (moment: TournamentMoment, role: TournamentRole = "guest", query = "") =>
  render(page(tournamentScene(moment, role), query));
/** 各节从上到下的次序，窄屏就是这样排的。 */
const order = () => screen.getAllByRole("heading", { level: 2 }).map((node) => node.textContent);
const terms = () =>
  within(screen.getByLabelText("赛事信息"))
    .getAllByRole("term")
    .map((node) => node.textContent);

it("开赛前先看报名、公告与规则", () => {
  show("signup");
  expect(order().slice(0, 4)).toEqual(["报名参赛", "公告", "规则", "赛制"]);
});

it("开打后先看谁在赢，再是赛制走到哪；参赛身份跟在对局后面", () => {
  show("groups", "player");
  expect(order().slice(0, 5)).toEqual(["正在打", "你已参赛", "赛制", "公告", "规则"]);
});

it("打完后名次下面公布 MVP 与 EVP，没打完时不提", () => {
  const { unmount } = show("playoffs");
  expect(order().some((title) => title!.includes("MVP"))).toBe(false);
  unmount();
  const scene = tournamentScene("finished");
  render(page(scene));
  const nameOf = (memberId: string) => scene.view.players.find(({ id }) => id === memberId)!.label;
  for (const title of ["MVP", "EVP"] as const) {
    const names = scene.view.stars.flatMap((star) =>
      star.title === title ? [nameOf(star.memberId)] : []
    );
    const rows = within(screen.getByRole("list", { name: title })).getAllByRole("listitem");
    expect(rows).toHaveLength(names.length);
    rows.forEach((row, index) => {
      expect(within(row).getByText(names[index]!)).toBeInTheDocument();
      expect(within(row).getByText("Rating")).toBeInTheDocument();
    });
  }
});

it("奖项按自己那份数据认版本：带新版数据的写 Rating1.1 与线索推进", () => {
  const scene = tournamentScene("finished");
  const stars = scene.view.stars.map((star) => {
    const { total } = star;
    if (!total) return star;
    const { questions } = total.stats;
    const units = {
      resultUnits: questions,
      progressUnits: questions,
      speedUnits: questions,
      setupUnits: questions,
    };
    return { ...star, total: { ...total, stats: { ...total.stats, rating11: units } } };
  });
  render(page({ ...scene, view: { ...scene.view, stars } }));
  const mvp = within(screen.getByRole("list", { name: "MVP" }));
  expect(mvp.getByText("Rating1.1")).toBeInTheDocument();
  expect(mvp.getByText("线索推进指数")).toBeInTheDocument();
  expect(mvp.queryByText("参与率")).toBeNull();
});

it("点邀请链接进来的，开打后也先看到报名", () => {
  show("major", "guest", "?invite=ABCD2345EFGH");
  expect(order().slice(0, 3)).toEqual(["凭邀请码参赛", "正在打", "接下来的对局"]);
});

it.each([
  ["公开报名", "", "报名"],
  ["点邀请链接进来", "?invite=ABCD2345EFGH", "加入赛事"],
])("%s：填到一半正好开打，报名卡挪了位置也接着填", async (_, query, submit) => {
  const scene = tournamentScene("signup", "guest");
  const { rerender } = render(page(scene, query));
  const label = () => screen.findByLabelText("参赛名");
  await userEvent.clear(await label());
  await userEvent.type(await label(), "换了个名字");
  rerender(page({ ...scene, view: { ...scene.view, phase: "running" } }, query));
  expect(await label()).toHaveValue("换了个名字");
  expect(screen.getByRole("button", { name: submit })).toBeEnabled();
});

it("一场都没排时不说「别的」，自己有场次才说", () => {
  const scene = tournamentScene("playoffs", "player");
  const idle = (keep: (id: string) => boolean) =>
    render(
      page({
        ...scene,
        view: { ...scene.view, matches: scene.view.matches.filter(({ id }) => keep(id)) },
      })
    );
  const { unmount } = idle(() => false);
  expect(screen.getByText("现在没有对局。")).toBeInTheDocument();
  unmount();
  const [mine] = ownMatches(scene.view.matches, scene.self, ownEntrantIds(scene.self));
  idle((id) => id === mine!.match.id);
  expect(screen.getByText("现在没有别的对局。")).toBeInTheDocument();
});

it("打完了先看成绩", () => {
  show("finished");
  expect(order().slice(0, 4)).toEqual(["最终成绩", "MVP 与 EVP", "赛制", "公告"]);
});

it.each([
  ["guest", true],
  ["player", false],
] as const)("%s：赛事信息里要不要提醒用客户端比赛", (role, told) => {
  show("groups", role);
  expect(terms().includes("比赛")).toBe(told);
});

it.each([
  ["player", "轮到你的对局"],
  ["referee", "要你执裁的对局"],
] as const)("%s：自己那一场正在打，横幅上写到了哪一题、几比几", (role, name) => {
  show("playoffs", role);
  const banner = screen.getByRole("region", { name });
  expect(banner).toHaveTextContent(/第 2 局 · 第 \d+ 题/);
  expect(banner).toHaveTextContent(/青空文库\d+:\d+星屑航线局分 (0 : 1|1 : 0)/);
});

it("自己那一场是混战：写领先的几方，自己落在后面也写", () => {
  const scene = tournamentScene("playoffs", "player");
  const match = scene.view.matches.find(({ status }) => status === "live")!;
  const others = scene.view.players.filter(({ label }) => label !== "雾切").slice(0, 4);
  const self = scene.view.players.find(({ label }) => label === "雾切")!;
  const live = {
    ...match,
    entrantIds: [self, ...others].map(({ id }) => id),
    bestOf: 1 as const,
    live: {
      ...match.live!,
      scores: [2, 14, 9, 7, 5],
      ranks: [5, 1, 2, 3, 4],
      wins: [0, 0, 0, 0, 0],
    },
  };
  const matches = scene.view.matches.map((entry) => (entry.id === match.id ? live : entry));
  render(page({ self: scene.self, view: { ...scene.view, matches } }));
  const banner = within(screen.getByRole("region", { name: "轮到你的对局" }));
  expect(banner.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    `${others[0]!.label}14`,
    `${others[1]!.label}9`,
    `${others[2]!.label}7`,
    "你2",
    "还有 1 方",
  ]);
});

it("整届结束时主页最终成绩按 successor 展示新归属，名单下方展示替补记录", () => {
  const scene = tournamentScene("finished", "guest");
  const soloWinnerId = scene.view.boards[1]!.rows[0]!.entrantId;
  const original = scene.view.players.find((player) => player.id === soloWinnerId)!;
  render(
    page({
      self: scene.self,
      view: {
        ...scene.view,
        players: scene.view.players.map((player) =>
          player.id === soloWinnerId
            ? { ...player, successor: { id: "sub-win", label: "接替新星" } }
            : player
        ),
        substitutions: [
          {
            originalId: original.id,
            originalLabel: original.label,
            memberId: "sub-win",
            label: "接替新星",
            games: 3,
            totalGames: 4,
            tookOver: true,
          },
        ],
      },
    })
  );
  const results = within(
    screen.getByRole("heading", { level: 2, name: "最终成绩" }).closest("section")!
  );
  expect(results.getByText("接替新星")).toBeInTheDocument();
  const subList = within(screen.getByRole("region", { name: "替补记录" }));
  expect(subList.getByText(`接替新星 代 ${original.label}`)).toBeInTheDocument();
  expect(subList.getByText("已接替席位")).toBeInTheDocument();
});

it("只有预排时主页列出时间和晋级来源，点击只打开场次详情", async () => {
  const { view, self } = tournamentScene("playoffs", "player");
  const startAt = Date.now() + 3_600_000;
  const plan = {
    id: "reservation",
    title: "晋级资格战",
    startAt,
    endAt: startAt + 3_600_000,
    draft: null,
    crew: null,
  };
  const nodeId = "p-l4-0";
  const stages = view.stages.map((stage) => ({
    ...stage,
    nodes: stage.nodes.map((node) => (node.id === nodeId ? { ...node, plan } : node)),
  }));
  const openMatch = vi.fn();
  const planned = { ...view, stages, matches: [] };
  function Home() {
    const scope = useCEETournamentScopeValue(planned, self, openMatch);
    return (
      <CEETournamentScopeContext.Provider value={scope}>
        <CEETournamentHomeTab />
      </CEETournamentScopeContext.Provider>
    );
  }
  render(
    <MemoryRouter>
      <Home />
    </MemoryRouter>
  );
  expect(screen.getByRole("heading", { name: "接下来的对局" })).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "轮到你的对局" })).toBeNull();
  expect(screen.queryByText("现在没有对局。")).toBeNull();
  const card = screen.getByRole("button", {
    name: /晋级资格战.*败者组第 3 轮胜者.*胜者组决赛败者.*预定.*对阵待定/,
  });
  expect(card).toHaveTextContent(/预定.*\d\d:\d\d/);
  expect(card.querySelector("a")).toBeNull();
  expect(openMatch).not.toHaveBeenCalled();
  await userEvent.click(card);
  expect(openMatch).toHaveBeenCalledExactlyOnceWith({ nodeId, matchId: null }, expect.anything());
});
