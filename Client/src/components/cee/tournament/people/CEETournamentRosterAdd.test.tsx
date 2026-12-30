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
import { deferred } from "@/test/Deferred";

async function adding() {
  const view = await manage("signup", "people");
  await userEvent.click(screen.getByRole("button", { name: "加人" }));
  return { view, dialog: within(await screen.findByRole("dialog", { name: "加人" })) };
}
/** 打开「加人」，换到批量，把这些行贴进去。 */
async function importing(lines: (view: CEETournamentView) => string[]) {
  const { view, dialog } = await adding();
  await userEvent.click(dialog.getByRole("radio", { name: "批量粘贴" }));
  await userEvent.click(dialog.getByRole("textbox", { name: "名单" }));
  await userEvent.paste(lines(view).join("\n"));
  return { view, dialog, submit: () => dialog.getByRole("button", { name: /^加入/ }) };
}
const added = () => sent("cee.tournament.rosterAdd")[0].entries;

describe("一个一个加", () => {
  it("应答前锁住录入内容和模式，成功后才清空并聚焦下一个人", async () => {
    const { dialog } = await adding();
    const qq = dialog.getByRole("textbox", { name: "QQ 号" });
    const label = dialog.getByRole("textbox", { name: "参赛名" });
    const reply = deferred<object>();
    send.mockReturnValueOnce(reply.promise);
    await userEvent.type(qq, "700001");
    await userEvent.type(label, "一号{Enter}");
    expect(qq).toBeDisabled();
    expect(label).toBeDisabled();
    expect(dialog.getByRole("radio", { name: "批量粘贴" })).toBeDisabled();
    expect(dialog.getByRole("button", { name: "裁判" })).toBeDisabled();
    expect(dialog.getByRole("combobox", { name: "队伍" })).toBeDisabled();
    await act(async () => reply.resolve({}));
    expect(qq).toBeEnabled();
    expect(qq).toHaveFocus();
    expect(label).toHaveValue("");
    expect(dialog.getByRole("list", { name: "刚加进名单的" })).toHaveTextContent("一号");
  });

  it("填好按回车就加进去，接着填下一个；身份与队伍沿用上一个的", async () => {
    const { view, dialog } = await adding();
    const [team] = view.teams;
    const qqNumber = dialog.getByRole("textbox", { name: "QQ 号" });
    const label = dialog.getByRole("textbox", { name: "参赛名" });
    expect(qqNumber).toHaveFocus();
    await chooseOption(dialog.getByRole("combobox", { name: "队伍" }), team!.name);
    await userEvent.type(qqNumber, "700001");
    await userEvent.type(label, "Ave Mujica 的 Oblivionis{Enter}");
    const names = await dialog.findByRole("list", { name: "刚加进名单的" });
    expect(names).toHaveTextContent("Ave Mujica 的 Oblivionis");
    expect([qqNumber, label].map((field) => (field as HTMLInputElement).value)).toEqual(["", ""]);
    expect(qqNumber).toHaveFocus();
    await userEvent.type(qqNumber, "700002");
    await userEvent.type(label, "二号{Enter}");
    await waitFor(() => expect(names).toHaveTextContent("二号Ave Mujica 的 Oblivionis"));
    const grant = { player: true, staff: [], teamId: team!.id };
    expect(sent("cee.tournament.rosterAdd").map(({ entries }) => entries)).toEqual([
      [{ qqNumber: "700001", label: "Ave Mujica 的 Oblivionis", grant }],
      [{ qqNumber: "700002", label: "二号", grant }],
    ]);
  });

  it("没加成的留在原处；号码写错时说明该怎么写", async () => {
    const { dialog } = await adding();
    const qqNumber = dialog.getByRole("textbox", { name: "QQ 号" });
    await userEvent.type(qqNumber, "7000");
    expect(dialog.queryByRole("alert")).toBeNull();
    await userEvent.type(dialog.getByRole("textbox", { name: "参赛名" }), "一号");
    expect(dialog.getByText("QQ 号是 5 到 11 位数字")).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "加入名单" })).toBeDisabled();
    await userEvent.type(qqNumber, "01");
    send.mockRejectedValueOnce(new Error("一号已经在名单上了"));
    await userEvent.click(dialog.getByRole("button", { name: "加入名单" }));
    expect(await dialog.findByText("一号已经在名单上了")).toBeInTheDocument();
    expect(qqNumber).toHaveValue("700001");
  });
});

describe("一次加好几个人", () => {
  it("批量加入时不能切到逐个填，失败后按原文和原身份重试", async () => {
    const text = "700001 一号\n700002 二号";
    const { dialog, submit } = await importing(() => [text]);
    await userEvent.click(dialog.getByRole("button", { name: "裁判" }));
    const reply = deferred<object>();
    send.mockReturnValueOnce(reply.promise);
    await userEvent.click(submit());
    const list = dialog.getByRole("textbox", { name: "名单" });
    const mode = dialog.getByRole("radio", { name: "逐个填" });
    expect(list).toBeDisabled();
    expect(mode).toBeDisabled();
    await act(async () => reply.reject(new Error("暂时没加成")));
    expect(dialog.getByText("暂时没加成")).toBeInTheDocument();
    expect(list).toHaveValue(text);
    expect(list).toBeEnabled();
    expect(mode).toBeEnabled();
    await userEvent.click(submit());
    expect(sent("cee.tournament.rosterAdd")).toHaveLength(2);
    const [first, retry] = sent("cee.tournament.rosterAdd");
    expect(retry).toEqual(first);
    expect(retry.entries[0].grant.staff).toEqual(["referee"]);
  });

  it("退出再打开后旧批次才成功，不关掉新窗口", async () => {
    const { submit } = await importing(() => ["700001 一号"]);
    const reply = deferred<object>();
    send.mockReturnValueOnce(reply.promise);
    await userEvent.click(submit());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "加人" }));
    const next = await screen.findByRole("textbox", { name: "QQ 号" });
    await userEvent.type(next, "700002");
    await act(async () => reply.resolve({}));
    expect(next).toBeInTheDocument();
    expect(next).toHaveValue("700002");
    expect(screen.getByRole("dialog", { name: "加人" })).toHaveAttribute("data-state", "open");
  });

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
    expect(dialog.getByText("先选是什么身份")).toBeInTheDocument();
    expect(submit()).toBeDisabled();
    await userEvent.click(dialog.getByRole("button", { name: "裁判" }));
    await userEvent.click(submit());
    expect(added()).toEqual([
      expect.objectContaining({ grant: { player: false, staff: ["referee"], teamId: null } }),
    ]);
  });

  it("还没有的队伍当场建好：原有的一支不少，推送到了名单自己对上", async () => {
    const { view, dialog, submit } = await importing(() => [
      "700001，一号，蓝色列车",
      "700002，二号，蓝色列车",
      "700003，三号，红色列车",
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
    await userEvent.click(await screen.findByRole("radio", { name: "批量粘贴" }));
    expect(screen.getByRole("textbox", { name: "名单" })).toHaveValue("");
  });

  it("没加成：原因写在弹窗里，贴的名单还在", async () => {
    const { dialog, submit } = await importing(() => ["700001 一号"]);
    send.mockRejectedValueOnce(new Error("一号已经在名单上了"));
    await userEvent.click(submit());
    expect(await dialog.findByText("一号已经在名单上了")).toBeInTheDocument();
    expect(dialog.getByRole("textbox", { name: "名单" })).toHaveValue("700001 一号");
  });
});
