import { manage, sent } from "@/test/TournamentManageKit";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type {
  CEETournamentStarRules,
  CEETournamentStarTitle,
  CEETournamentView,
} from "@bakagame/shared";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentStore } from "@/stores/UseCEETournamentStore";
import { panelScene } from "@/stories/fixtures/CEETournament";

/** 打完的赛事，打开管理页的奖项。 */
async function awards(alter?: (view: CEETournamentView) => CEETournamentView) {
  const view = await manage("finished", "stars", alter);
  act(() => useCEETournamentStore.setState({ stats: panelScene("finished").stats }));
  return view;
}
const idsOf = (view: CEETournamentView, title: CEETournamentStarTitle) =>
  view.stars.flatMap((star) => (star.title === title ? [star.memberId] : []));
const nameOf = (view: CEETournamentView, memberId: string) =>
  view.players.find(({ id }) => id === memberId)!.label;
const way = (title: CEETournamentStarTitle, name: RegExp) =>
  userEvent.click(
    within(screen.getByRole("group", { name: `${title} 怎么评` })).getByRole("radio", { name })
  );
const picker = (title: CEETournamentStarTitle) =>
  within(screen.getByRole("group", { name: `把 ${title} 颁给谁` }));
const chip = (view: CEETournamentView, title: CEETournamentStarTitle, memberId: string) =>
  picker(title).getByRole("button", { name: new RegExp(`^${nameOf(view, memberId)}`) });
const save = () => userEvent.click(screen.getByRole("button", { name: "保存奖项" }));
const saved = () => sent("cee.tournament.stars") as { stars: CEETournamentStarRules }[];

it("预览就是照现在的数据评出来的几位；改成手动先填上他们，存的就是看到的", async () => {
  const view = await awards();
  const [mvp] = idsOf(view, "MVP");
  const evps = idsOf(view, "EVP");
  for (const memberId of [mvp!, ...evps])
    expect(screen.getByText(nameOf(view, memberId), { exact: false })).toBeInTheDocument();
  await way("MVP", /手动颁发/);
  await way("EVP", /手动颁发/);
  expect(chip(view, "MVP", mvp!)).toHaveAttribute("aria-pressed", "true");
  const showToast = vi.fn();
  useCEEStore.setState({ showToast });
  await save();
  const [payload] = saved();
  expect(payload).toMatchObject({
    tournamentId: view.id,
    revision: view.revision,
    stars: { MVP: { by: "host", memberIds: [mvp] }, EVP: { by: "host" } },
  });
  const { EVP } = payload!.stars;
  expect(EVP.by === "host" && [...EVP.memberIds].sort()).toEqual([...evps].sort());
  await waitFor(() => expect(showToast).toHaveBeenCalledWith("奖项已保存", "success"));
});

it("把 EVP 里的一位改评成 MVP，他就从 EVP 里拿掉，也挑不了他", async () => {
  const view = await awards();
  const [taken, ...others] = idsOf(view, "EVP");
  await way("EVP", /手动颁发/);
  await way("MVP", /手动颁发/);
  await userEvent.click(chip(view, "MVP", taken!));
  expect(chip(view, "MVP", taken!)).toHaveAttribute("aria-pressed", "true");
  expect(
    picker("EVP").queryByRole("button", { name: new RegExp(nameOf(view, taken!)) })
  ).toBeNull();
  await save();
  const { MVP, EVP } = saved()[0]!.stars;
  expect(MVP).toEqual({ by: "host", memberIds: [taken] });
  expect(EVP.by === "host" && [...EVP.memberIds].sort()).toEqual([...others].sort());
});

it("不设 MVP 时，原来的 MVP 也能评上 EVP，和服务端评的一致", async () => {
  const view = await awards();
  const [mvp] = idsOf(view, "MVP");
  await way("MVP", /不设/);
  await way("EVP", /手动颁发/);
  expect(chip(view, "EVP", mvp!)).toHaveAttribute("aria-pressed", "true");
  await save();
  expect(saved()[0]!.stars.MVP).toEqual({ by: "none" });
});

it("时间到了名次没决出的，说清系统评不出来", async () => {
  await awards((view) => ({ ...view, stars: [] }));
  expect(screen.getAllByText(/名次却没有全部决出，系统评不出来/)).toHaveLength(2);
});

it("还没有选手的赛事，先说要有选手", async () => {
  await manage("signup", "stars", (view) => ({ ...view, players: [] }));
  expect(screen.getByText(/还没有选手，有了选手才能颁奖/)).toBeInTheDocument();
});
