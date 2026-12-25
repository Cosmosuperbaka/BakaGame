import { manage, send, sent } from "@/test/TournamentManageKit";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CEETournamentView } from "@bakagame/shared";
import { tournamentInviteUrl } from "@/lib/tournament/Labels";
import { useCEEStore } from "@/stores/UseCEEStore";
import { chooseOption } from "@/test/ChooseOption";

const writeText = vi.fn();
beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText } }));
  return () => vi.unstubAllGlobals();
});

/** 打开「人员」里的邀请码一页。 */
async function invites(alter?: (view: CEETournamentView) => CEETournamentView) {
  const view = await manage("signup", "people", alter);
  await userEvent.click(screen.getByRole("radio", { name: /^邀请码/ }));
  return view;
}
const codesFor = ({ invites }: CEETournamentView, player: boolean) =>
  invites.filter(({ grant }) => grant.player === player).map(({ code }) => code);
const batch = (title: string) => within(screen.getByRole("region", { name: title }));

async function creating(alter?: (view: CEETournamentView) => CEETournamentView) {
  const view = await invites(alter);
  await userEvent.click(screen.getByRole("button", { name: "生成邀请码" }));
  const dialog = within(await screen.findByRole("dialog", { name: "生成邀请码" }));
  return { view, dialog, submit: () => dialog.getByRole("button", { name: "生成" }) };
}

describe("生成邀请码", () => {
  it("按填的个数、身份与队伍生成；生成好了一次复制全部链接", async () => {
    const { view, dialog, submit } = await creating();
    const team = view.teams[1]!;
    await userEvent.click(dialog.getByRole("button", { name: "减少生成几个" }));
    await userEvent.click(dialog.getByRole("button", { name: "裁判" }));
    await chooseOption(dialog.getByRole("combobox", { name: "队伍" }), team.name);
    send.mockResolvedValueOnce({ codes: ["AAAA", "BBBB"] });
    await userEvent.click(submit());
    expect(sent("cee.tournament.inviteCreate")).toEqual([
      {
        tournamentId: view.id,
        count: 7,
        grant: { player: true, staff: ["referee"], teamId: team.id },
      },
    ]);
    const done = within(await screen.findByRole("dialog", { name: "生成了 2 个邀请码" }));
    expect(done.getAllByRole("listitem").map(({ textContent }) => textContent)).toEqual([
      "AAAA",
      "BBBB",
    ]);
    await userEvent.click(done.getByRole("button", { name: "复制全部链接" }));
    expect(writeText).toHaveBeenCalledExactlyOnceWith(
      ["AAAA", "BBBB"].map((code) => tournamentInviteUrl(view.id, code)).join("\n")
    );
    expect(await done.findByRole("button", { name: "已复制" })).toBeInTheDocument();
    await userEvent.click(done.getByRole("button", { name: "完成" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("一样身份都没选时不能生成；不当选手就不用选队伍", async () => {
    const { dialog, submit } = await creating();
    expect(submit()).toBeEnabled();
    await userEvent.click(dialog.getByRole("button", { name: "选手" }));
    expect(submit()).toBeDisabled();
    await waitFor(() => expect(dialog.queryByRole("combobox", { name: "队伍" })).toBeNull());
    await userEvent.click(dialog.getByRole("button", { name: "导播" }));
    expect(submit()).toBeEnabled();
  });

  it("不收报名时发不了选手的，说明原因；只发工作人员的照常", async () => {
    const { dialog, submit } = await creating(({ info, ...view }) => ({
      ...view,
      info: { ...info, registration: { ...info.registration, mode: "closed" } },
    }));
    expect(dialog.getByText(/^现在设的是不收报名/)).toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "裁判" }));
    expect(submit()).toBeDisabled();
    await userEvent.click(dialog.getByRole("button", { name: "选手" }));
    expect(dialog.queryByText(/^现在设的是不收报名/)).toBeNull();
    expect(submit()).toBeEnabled();
  });

  it("按 Esc 关掉：一个都不生成", async () => {
    await creating();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(send).not.toHaveBeenCalled();
  });

  it("没生成成：原因留在弹窗里，填的都还在", async () => {
    const { dialog, submit } = await creating();
    await userEvent.click(dialog.getByRole("button", { name: "增加生成几个" }));
    send.mockRejectedValueOnce(new Error("没用掉的邀请码太多了"));
    await userEvent.click(submit());
    expect(await dialog.findByText("没用掉的邀请码太多了")).toBeInTheDocument();
    expect(dialog.getByRole("spinbutton", { name: "生成几个" })).toHaveValue("9");
  });
});

describe("发出去的邀请码", () => {
  it("同样身份的归在一批，整批撤回要先确认；没撤成时原因留在确认框里", async () => {
    const view = await invites();
    const codes = codesFor(view, true);
    expect(batch("选手").getByText(`${codes.length} 个没用`)).toBeInTheDocument();
    await userEvent.click(batch("选手").getByRole("button", { name: "全部撤回" }));
    const confirm = within(
      await screen.findByRole("dialog", { name: `撤回这 ${codes.length} 个邀请码？` })
    );
    expect(send).not.toHaveBeenCalled();
    send.mockRejectedValueOnce(new Error("连接断开了"));
    await userEvent.click(confirm.getByRole("button", { name: "撤回" }));
    expect(await confirm.findByText("连接断开了")).toBeInTheDocument();
    await userEvent.click(confirm.getByRole("button", { name: "撤回" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const payload = { tournamentId: view.id, codes };
    expect(sent("cee.tournament.inviteRevoke")).toEqual([payload, payload]);
  });

  it("只撤其中一个，或只复制其中一个的链接", async () => {
    const view = await invites();
    const [, code] = codesFor(view, true);
    const row = within(batch("选手").getByText(code!).closest("li")!);
    await userEvent.click(row.getByRole("button", { name: "复制链接" }));
    expect(writeText).toHaveBeenCalledExactlyOnceWith(tournamentInviteUrl(view.id, code!));
    await userEvent.click(row.getByRole("button", { name: `撤回 ${code}` }));
    const confirm = within(await screen.findByRole("dialog", { name: "撤回这个邀请码？" }));
    await userEvent.click(confirm.getByRole("button", { name: "撤回" }));
    expect(sent("cee.tournament.inviteRevoke")).toEqual([{ tournamentId: view.id, codes: [code] }]);
  });

  it("只剩一个的那一批没有整批的按钮", async () => {
    const view = await invites();
    expect(codesFor(view, false)).toHaveLength(1);
    expect(batch("裁判").queryByRole("button", { name: "全部撤回" })).toBeNull();
    expect(batch("裁判").queryByRole("button", { name: "复制全部链接" })).toBeNull();
  });

  it("复制不了时说一声，按钮不写「已复制」", async () => {
    await invites();
    const showToast = vi.fn();
    useCEEStore.setState({ showToast });
    writeText.mockRejectedValue(new Error("没有权限"));
    await userEvent.click(batch("选手").getByRole("button", { name: "复制全部链接" }));
    await waitFor(() =>
      expect(showToast).toHaveBeenCalledExactlyOnceWith("复制失败，请重试", "error")
    );
    expect(screen.queryByRole("button", { name: "已复制" })).toBeNull();
  });

  it("用掉的收在一起，点开看得到是谁用的；人已经不在名单上的写已离开", async () => {
    const view = await invites((base) => ({
      ...base,
      invites: base.invites.map((invite, index) => {
        if (index > 1) return invite;
        return { ...invite, memberId: index ? "gone" : base.players[0]!.id };
      }),
    }));
    const [first, second] = view.invites;
    expect(screen.queryByText(first!.code)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "已经用掉 2 个" }));
    const row = (code: string) => screen.getByText(code).closest("li")!;
    expect(row(first!.code)).toHaveTextContent(`${first!.code}${view.players[0]!.label}选手`);
    expect(row(second!.code)).toHaveTextContent(`${second!.code}已离开选手`);
    expect(within(row(first!.code)).queryByRole("button")).toBeNull();
  });

  it("一个都没发过时说明怎么用，从说明里也能去生成", async () => {
    await invites((view) => ({ ...view, invites: [] }));
    const note = screen.getByText(/^还没有发过邀请码/);
    const buttons = screen.getAllByRole("button", { name: "生成邀请码" });
    const own = buttons.find((button) => note.parentElement!.contains(button))!;
    await userEvent.click(own);
    expect(await screen.findByRole("dialog", { name: "生成邀请码" })).toBeInTheDocument();
  });
});
