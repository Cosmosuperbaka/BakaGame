import { manage, send, sent } from "@/test/TournamentManageKit";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CEETournamentView } from "@bakagame/shared";
import { useCEEStore } from "@/stores/UseCEEStore";

/** 打开「人员」里的队伍一页；`count` 只留前几支。 */
async function teams(count = 3) {
  const view = await manage("signup", "people", (base: CEETournamentView) => ({
    ...base,
    teams: base.teams.slice(0, count),
  }));
  await userEvent.click(screen.getByRole("radio", { name: /^队伍/ }));
  return view;
}
const nameOf = (index: number) => screen.getByRole("textbox", { name: `第 ${index} 支队伍的名字` });
const names = () =>
  screen
    .getAllByRole("textbox", { name: /^第 \d+ 支队伍的名字$/ })
    .map((field) => (field as HTMLInputElement).value);
const add = () => userEvent.click(screen.getByRole("button", { name: "加一支队伍" }));
const save = () => screen.getByRole("button", { name: "保存队伍" });

describe("队伍", () => {
  it("改名、换次序、删掉、再加一支，保存时照眼前的次序一起交，名字两头的空格去掉", async () => {
    const view = await teams();
    const [first, second, third] = view.teams;
    const showToast = vi.fn();
    useCEEStore.setState({ showToast });
    expect(save()).toBeDisabled();
    await userEvent.type(nameOf(1), " 二队 ");
    screen.getByRole("button", { name: `调整「${third!.name}」的次序，按上下方向键移动` }).focus();
    await userEvent.keyboard("{ArrowUp}");
    expect(names()).toEqual([`${first!.name} 二队 `, third!.name, second!.name]);
    await userEvent.click(screen.getByRole("button", { name: `删除「${second!.name}」` }));
    await add();
    await userEvent.type(nameOf(3), "新来的");
    await userEvent.click(save());
    expect(sent("cee.tournament.teams")).toEqual([
      {
        tournamentId: view.id,
        revision: view.revision,
        teams: [
          { id: first!.id, name: `${first!.name} 二队` },
          { id: third!.id, name: third!.name },
          { id: null, name: "新来的" },
        ],
      },
    ]);
    expect(showToast).toHaveBeenCalledExactlyOnceWith("队伍已保存", "success");
  });

  it("每支队伍写着现有的队员；新加的还没有人", async () => {
    const view = await teams(1);
    const members = view.players.filter(({ teamId }) => teamId === view.teams[0]!.id);
    expect(members.length).toBeGreaterThan(1);
    expect(screen.getByText(members.map(({ label }) => label).join("、"))).toBeInTheDocument();
    await add();
    await userEvent.type(nameOf(2), "新来的");
    expect(screen.getByText("还没有队员")).toBeInTheDocument();
  });

  it("没起名字、重名的写在那一行，改好才能存；点「几处要改」落到头一处", async () => {
    const view = await teams();
    await add();
    expect(nameOf(4)).toHaveFocus();
    expect(screen.getByText("还没起名字")).toBeInTheDocument();
    await userEvent.type(nameOf(4), view.teams[0]!.name);
    expect(screen.getByText("和另一支队伍重名")).toBeInTheDocument();
    await userEvent.clear(nameOf(2));
    expect(save()).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "2 处要改" }));
    expect(nameOf(2)).toHaveFocus();
    await userEvent.type(nameOf(2), "改好了");
    await userEvent.type(nameOf(4), "二队");
    expect(screen.queryByRole("button", { name: /处要改$/ })).toBeNull();
    expect(save()).toBeEnabled();
  });

  it("连着打的几个字算一步：撤销一次就回到原来的名字，重做又回来", async () => {
    const view = await teams();
    const { name } = view.teams[0]!;
    await userEvent.type(nameOf(1), "二队");
    await userEvent.click(screen.getByRole("button", { name: "撤销" }));
    expect(nameOf(1)).toHaveValue(name);
    expect(save()).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "重做" }));
    expect(nameOf(1)).toHaveValue(`${name}二队`);
  });

  it("没存上：写明原因，改的还在，可以直接再存", async () => {
    await teams();
    await userEvent.type(nameOf(1), "二队");
    const typed = names();
    send.mockRejectedValueOnce(new Error("这支队伍已经在赛程里了"));
    await userEvent.click(save());
    expect(await screen.findByText("这支队伍已经在赛程里了")).toBeInTheDocument();
    expect(names()).toEqual(typed);
    await waitFor(() => expect(save()).toBeEnabled());
    await userEvent.click(save());
    expect(sent("cee.tournament.teams")).toHaveLength(2);
    expect(screen.queryByText("这支队伍已经在赛程里了")).toBeNull();
  });

  it("一支都没有时说明要先建队伍，当场就能加", async () => {
    await teams(0);
    expect(screen.getByText(/^还没有队伍。/)).toBeInTheDocument();
    await add();
    expect(screen.queryByText(/^还没有队伍。/)).toBeNull();
    expect(names()).toEqual([""]);
  });
});
