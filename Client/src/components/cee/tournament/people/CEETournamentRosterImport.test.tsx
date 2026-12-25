import { manage, send, sent } from "@/test/TournamentManageKit";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CEETournamentView } from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "@bakagame/shared/values";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentStore } from "@/stores/UseCEETournamentStore";
import { watched } from "@/stories/StorePresets";
import { chooseOption } from "@/test/ChooseOption";

/** 打开「加人」，把这些行贴进去。 */
async function importing(lines: (view: CEETournamentView) => string[]) {
  const view = await manage("signup", "people");
  await userEvent.click(screen.getByRole("button", { name: "加人" }));
  const dialog = within(await screen.findByRole("dialog", { name: "加人" }));
  await userEvent.click(dialog.getByRole("textbox", { name: "名单" }));
  await userEvent.paste(lines(view).join("\n"));
  return { view, dialog, submit: () => dialog.getByRole("button", { name: /^加入/ }) };
}
const added = () => sent("cee.tournament.rosterAdd")[0].entries;

describe("一次加好几个人", () => {
  it("写了队伍的各归各队，没写的归到整批选的那一支", async () => {
    const { view, dialog, submit } = await importing(({ teams }) => [
      `700001 一号 ${teams[0]!.name}`,
      "700002 二号",
    ]);
    const showToast = vi.fn();
    useCEEStore.setState({ showToast });
    const [own, usual] = view.teams;
    await chooseOption(dialog.getByRole("combobox", { name: "没写队伍的归到" }), usual!.name);
    const preview = within(dialog.getByRole("list", { name: "读出来的名单" }));
    expect(preview.getAllByRole("listitem").map(({ textContent }) => textContent)).toEqual([
      `1700001一号${own!.name}`,
      `2700002二号${usual!.name}`,
    ]);
    await userEvent.click(submit());
    const grant = { player: true, staff: [] };
    expect(added()).toEqual([
      { qqNumber: "700001", label: "一号", grant: { ...grant, teamId: own!.id } },
      { qqNumber: "700002", label: "二号", grant: { ...grant, teamId: usual!.id } },
    ]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(showToast).toHaveBeenCalledExactlyOnceWith("已加入 2 人", "success");
  });

  it("只当工作人员的不分队；一样身份都没选时先要选", async () => {
    const { dialog, submit } = await importing(({ teams }) => [`700001 一号 ${teams[0]!.name}`]);
    await userEvent.click(dialog.getByRole("button", { name: "选手" }));
    expect(dialog.getByText("先选他们是什么身份")).toBeInTheDocument();
    expect(submit()).toBeDisabled();
    await userEvent.click(dialog.getByRole("button", { name: "裁判" }));
    await userEvent.click(submit());
    expect(added()).toEqual([
      expect.objectContaining({ grant: { player: false, staff: ["referee"], teamId: null } }),
    ]);
  });

  it("还没有的队伍当场建好：原有的一支不少，推送到了名单自己对上", async () => {
    const { view, dialog, submit } = await importing(() => [
      "700001 一号 蓝色列车",
      "700002 二号 蓝色列车",
      "700003 三号 红色列车",
    ]);
    expect(dialog.getByText("还没有这些队伍：蓝色列车、红色列车")).toBeInTheDocument();
    expect(dialog.getByText("还有 3 行要改")).toBeInTheDocument();
    const create = () => userEvent.click(dialog.getByRole("button", { name: "建好这 2 支队伍" }));
    send.mockRejectedValueOnce(new Error("队伍太多了"));
    await create();
    expect(await dialog.findByText("队伍太多了")).toBeInTheDocument();
    await create();
    const [, payload] = sent("cee.tournament.teams");
    expect(payload).toEqual({
      tournamentId: view.id,
      revision: view.revision,
      teams: [
        ...view.teams.map(({ id, name }) => ({ id, name })),
        { id: null, name: "蓝色列车" },
        { id: null, name: "红色列车" },
      ],
    });
    const teams = [
      ...view.teams,
      { id: "blue", name: "蓝色列车" },
      { id: "red", name: "红色列车" },
    ];
    act(() => useCEETournamentStore.setState({ tournament: watched({ ...view, teams }) }));
    expect(dialog.queryByText(/^还没有这些队伍/)).toBeNull();
    await userEvent.click(submit());
    expect(added().map(({ grant }: { grant: { teamId: string } }) => grant.teamId)).toEqual([
      "blue",
      "blue",
      "red",
    ]);
  });

  it("一次贴得太多时先拦下，说明一次最多几人", async () => {
    const count = LIMITS.rosterPerCommand + 1;
    const { dialog, submit } = await importing(() =>
      Array.from({ length: count }, (_, index) => `${700001 + index} 选手${index}`)
    );
    expect(
      dialog.getByText(`一次最多加 ${LIMITS.rosterPerCommand} 人，剩下的下次再贴`)
    ).toBeInTheDocument();
    expect(submit()).toBeDisabled();
  });

  it("按 Esc 关掉：什么都不发，再打开是空的", async () => {
    await importing(() => ["700001 一号"]);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(send).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "加人" }));
    expect(await screen.findByRole("textbox", { name: "名单" })).toHaveValue("");
  });

  it("没加成：原因写在弹窗里，贴的名单还在", async () => {
    const { dialog, submit } = await importing(() => ["700001 一号"]);
    send.mockRejectedValueOnce(new Error("一号已经在名单上了"));
    await userEvent.click(submit());
    expect(await dialog.findByText("一号已经在名单上了")).toBeInTheDocument();
    expect(dialog.getByRole("textbox", { name: "名单" })).toHaveValue("700001 一号");
  });
});
