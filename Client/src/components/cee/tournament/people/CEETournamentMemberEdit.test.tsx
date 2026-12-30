import { manage, send, sent } from "@/test/TournamentManageKit";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CEETournamentMemberView, CEETournamentView } from "@bakagame/shared";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentStore } from "@/stores/UseCEETournamentStore";
import { watched } from "@/stories/StorePresets";
import { chooseOption } from "@/test/ChooseOption";
import { deferred } from "@/test/Deferred";

type Pick = (member: CEETournamentMemberView) => boolean;
const waiting: Pick = ({ awaiting }) => awaiting !== null;

/** 点开名单上某个人的「修改」；`patch` 先把他改成什么样。 */
async function editing(
  pick: Pick,
  patch: Partial<CEETournamentMemberView> = {},
  moment: "signup" | "playoffs" = "signup"
) {
  const view = await manage(moment, "people", (base) => {
    const target = base.members.find(pick)!;
    return {
      ...base,
      members: base.members.map((entry) => (entry === target ? { ...entry, ...patch } : entry)),
    };
  });
  const member = view.members.find((entry) => pick(entry))!;
  await userEvent.click(screen.getByRole("button", { name: `修改「${member.label}」` }));
  const dialog = within(await screen.findByRole("dialog", { name: member.label }));
  return { view, member, dialog, save: () => dialog.getByRole("button", { name: "保存" }) };
}
const closed = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

function updateRoster(
  view: CEETournamentView,
  id: string,
  patch: Partial<CEETournamentMemberView>
) {
  act(() =>
    useCEETournamentStore.setState({
      tournament: watched({
        ...view,
        revision: view.revision + 1,
        members: view.members.map((row) => (row.id === id ? { ...row, ...patch } : { ...row })),
      }),
    })
  );
}

describe("修改名单上的一个人", () => {
  it("管理身份已撤回，旧表单不能覆盖；载入最新资料后可以按新身份保存", async () => {
    const { view, member, dialog, save } = await editing(waiting, { staff: ["admin"] });
    const name = () => dialog.getByRole("textbox", { name: "参赛名" });
    await userEvent.type(name(), "二号");
    await userEvent.type(dialog.getByRole("textbox", { name: "绑定的 QQ 号" }), "12345");
    const teamId = view.teams[1]!.id;
    updateRoster(view, member.id, {
      label: "新名字",
      staff: ["referee"],
      player: "approved",
      teamId,
    });
    expect(save()).toBeDisabled();
    expect(name()).toHaveValue(member.label + "二号");
    fireEvent.submit(name().closest("form")!);
    expect(send).not.toHaveBeenCalled();
    await userEvent.click(dialog.getByRole("button", { name: "载入最新资料" }));
    expect(name()).toHaveValue("新名字");
    expect(dialog.getByRole("textbox", { name: "绑定的 QQ 号" })).toHaveValue("");
    await userEvent.type(name(), "三号");
    await userEvent.click(save());
    expect(sent("cee.tournament.member")).toEqual([
      {
        tournamentId: view.id,
        memberId: member.id,
        label: "新名字三号",
        staff: ["referee"],
        player: "approved",
        teamId,
        qqNumber: null,
      },
    ]);
  });

  it("他人资料变化不影响当前输入；保存失败可直接重试", async () => {
    const { view, member, dialog, save } = await editing(waiting);
    const name = dialog.getByRole("textbox", { name: "参赛名" });
    await userEvent.type(name, "二号");
    await userEvent.click(dialog.getByRole("button", { name: "裁判" }));
    send.mockRejectedValueOnce(new Error("暂时没存上"));
    await userEvent.click(save());
    expect(await dialog.findByText("暂时没存上")).toBeInTheDocument();
    updateRoster(view, view.members.find(({ id }) => id !== member.id)!.id, { label: "另一位" });
    expect(name).toHaveValue(member.label + "二号");
    expect(save()).toBeEnabled();
    await userEvent.click(save());
    const [before, retry] = sent("cee.tournament.member");
    expect(retry).toEqual(before);
    expect(retry).toMatchObject({ label: member.label + "二号", staff: ["referee"] });
    await closed();
  });

  it("审批已变，关掉旧窗口再打开就是新资料，不发送旧的审批结果", async () => {
    const { view, member, save } = await editing(waiting, { player: "rejected" });
    updateRoster(view, member.id, { player: "approved" });
    expect(save()).toBeDisabled();
    await userEvent.keyboard("{Escape}");
    await closed();
    expect(send).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: `修改「${member.label}」` }));
    const fresh = within(await screen.findByRole("dialog", { name: member.label }));
    expect(fresh.getByRole("button", { name: "选手" })).toHaveAttribute("aria-pressed", "true");
    expect(fresh.getByRole("button", { name: "保存" })).toBeEnabled();
    expect(fresh.queryByRole("button", { name: "载入最新资料" })).toBeNull();
  });

  it("移出确认期间上过场，立即撤下确认，不再允许移除", async () => {
    const { view, member, dialog } = await editing(waiting);
    await userEvent.click(dialog.getByRole("button", { name: "移出名单" }));
    const title = `把「${member.label}」移出名单？`;
    await screen.findByRole("dialog", { name: title });
    updateRoster(view, member.id, { awaiting: null, seated: true });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: title })).toBeNull());
    expect(dialog.queryByRole("button", { name: "移出名单" })).toBeNull();
    await userEvent.click(dialog.getByRole("button", { name: "载入最新资料" }));
    expect(dialog.getByRole("textbox", { name: "绑定的 QQ 号" })).toBeDisabled();
    expect(send).not.toHaveBeenCalled();
  });

  it("改参赛名、身份、队伍与还没登录的 QQ 号，一次存好", async () => {
    const { view, member, dialog, save } = await editing(waiting);
    const showToast = vi.fn();
    useCEEStore.setState({ showToast });
    const label = dialog.getByRole("textbox", { name: "参赛名" });
    await userEvent.clear(label);
    expect(save()).toBeDisabled();
    await userEvent.type(label, " 新名字 ");
    await userEvent.click(dialog.getByRole("button", { name: "导播" }));
    await chooseOption(dialog.getByRole("combobox", { name: "队伍" }), view.teams[2]!.name);
    const qq = dialog.getByRole("textbox", { name: "绑定的 QQ 号" });
    expect(qq).toHaveAccessibleDescription(
      `现在填的是 ${member.awaiting}，等他登录。填错了在这里改。`
    );
    await userEvent.type(qq, "1234");
    expect(dialog.getByText("QQ 号是 5 到 11 位数字")).toBeInTheDocument();
    expect(save()).toBeDisabled();
    await userEvent.type(qq, "5");
    await userEvent.click(save());
    expect(sent("cee.tournament.member")).toEqual([
      {
        tournamentId: view.id,
        memberId: member.id,
        label: "新名字",
        qqNumber: "12345",
        staff: ["director"],
        player: "approved",
        teamId: view.teams[2]!.id,
      },
    ]);
    await closed();
    expect(showToast).toHaveBeenCalledExactlyOnceWith("已保存", "success");
  });

  it("不再当选手的，队伍也一起去掉；QQ 号空着就是不换", async () => {
    const { dialog, member, save } = await editing(({ teamId }) => teamId !== null);
    expect(member.teamId).not.toBeNull();
    await userEvent.click(dialog.getByRole("button", { name: "选手" }));
    await userEvent.click(dialog.getByRole("button", { name: "裁判" }));
    await userEvent.click(save());
    expect(sent("cee.tournament.member")).toEqual([
      expect.objectContaining({
        memberId: member.id,
        qqNumber: null,
        staff: ["referee"],
        player: "none",
        teamId: null,
      }),
    ]);
  });

  it("报名没通过的：只改名字仍旧是没通过，点回「选手」才算通过", async () => {
    const { dialog, save } = await editing(waiting, { player: "rejected" });
    send.mockRejectedValueOnce(new Error("这个名字有人用了"));
    await userEvent.type(dialog.getByRole("textbox", { name: "参赛名" }), "二号");
    await userEvent.click(save());
    // 没存上的留在原处，接着改。
    expect(await dialog.findByText("这个名字有人用了")).toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "选手" }));
    await userEvent.click(save());
    expect(sent("cee.tournament.member").map(({ player }) => player)).toEqual([
      "rejected",
      "approved",
    ]);
  });

  it("按 Esc 关掉：改了一半的不存，再点开还是原来的名字", async () => {
    const { member, dialog } = await editing(waiting);
    await userEvent.type(dialog.getByRole("textbox", { name: "参赛名" }), "二号");
    await userEvent.keyboard("{Escape}");
    await closed();
    expect(send).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: `修改「${member.label}」` }));
    expect(await screen.findByRole("textbox", { name: "参赛名" })).toHaveValue(member.label);
  });

  it("上过场的人不能移出名单，也不能换账号", async () => {
    const { dialog } = await editing(({ seated }) => seated, {}, "playoffs");
    expect(dialog.getByText("上过场的人只能改名字、队伍与身份。")).toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: "移出名单" })).toBeNull();
    expect(dialog.getByRole("textbox", { name: "绑定的 QQ 号" })).toBeDisabled();
  });

  it("移出名单要先确认；没成的原因留在确认框里，成了两层一起关", async () => {
    const { view, member, dialog } = await editing(waiting);
    await userEvent.click(dialog.getByRole("button", { name: "移出名单" }));
    const confirm = within(
      await screen.findByRole("dialog", { name: `把「${member.label}」移出名单？` })
    );
    expect(send).not.toHaveBeenCalled();
    const remove = () => userEvent.click(confirm.getByRole("button", { name: "移出名单" }));
    send.mockRejectedValueOnce(new Error("他已经排进对局了"));
    await remove();
    expect(await confirm.findByText("他已经排进对局了")).toBeInTheDocument();
    await remove();
    await closed();
    const payload = { tournamentId: view.id, memberId: member.id };
    expect(sent("cee.tournament.memberRemove")).toEqual([payload, payload]);
  });
});

const rows = () =>
  within(screen.getByRole("list", { name: "名单" }))
    .getAllByRole("button", { name: /^修改「/ })
    .map((button) => button.getAttribute("aria-label")!.slice(3, -1));
const labels = ({ members }: CEETournamentView, pick: Pick) =>
  members.filter(pick).map(({ label }) => label);

describe("名单", () => {
  it("队伍就地改：点开选另一支，或改成没分队", async () => {
    const view = await manage("signup", "people");
    const member = view.members.find(({ teamId }) => teamId === view.teams[0]!.id)!;
    // 选完就收回成一行字；新的队伍等推送带来，这里还是原来那一支。
    const cell = () =>
      screen.findByRole("button", { name: `「${member.label}」的队伍：${view.teams[0]!.name}` });
    await chooseOption(await cell(), view.teams[1]!.name);
    await chooseOption(await cell(), "没分队");
    expect(sent("cee.tournament.member")).toEqual(
      [view.teams[1]!.id, null].map((teamId) => ({
        tournamentId: view.id,
        memberId: member.id,
        qqNumber: null,
        label: member.label,
        staff: member.staff,
        player: "approved",
        teamId,
      }))
    );
  });

  it("按身份、按队伍、按名字找；找不到时说没有这样的人", async () => {
    const view = await manage("signup", "people");
    const filter = () => screen.getByRole("combobox", { name: "只看哪些人" });
    await chooseOption(filter(), "导播");
    expect(rows().sort()).toEqual(labels(view, ({ staff }) => staff.includes("director")).sort());
    const team = view.teams[3]!;
    await chooseOption(filter(), team.name);
    expect(rows()).toEqual(labels(view, ({ teamId }) => teamId === team.id));
    const [first] = rows();
    const search = screen.getByRole("textbox", { name: "按名字找" });
    await userEvent.type(search, first!);
    expect(rows()).toEqual([first]);
    await userEvent.type(search, "查无此人");
    expect(screen.getByText("没有找到这样的人。")).toBeInTheDocument();
    await userEvent.clear(search);
    await chooseOption(filter(), "所有人");
    expect(rows()).toHaveLength(labels(view, ({ player }) => player !== "pending").length);
  });

  it("一名选手都没有时说明怎么加，点了就能贴名单", async () => {
    await manage("signup", "people", (view) => ({ ...view, members: [], players: [] }));
    await userEvent.click(screen.getByRole("button", { name: "把名单贴进来" }));
    expect(await screen.findByRole("dialog", { name: "加人" })).toBeInTheDocument();
  });
});

describe("待审核的报名", () => {
  const pending = (view: CEETournamentView) =>
    view.members.filter(({ player }) => player === "pending");

  it("单份审核没回应前，不能再把这一批全部通过", async () => {
    await manage("signup", "people");
    const reply = deferred<object>();
    send.mockReturnValueOnce(reply.promise);
    const list = within(screen.getByRole("region", { name: "待审核的报名" }));
    await userEvent.click(list.getAllByRole("button", { name: "不通过" })[1]!);
    const all = list.getByRole("button", { name: "全部通过" });
    expect(all).toBeDisabled();
    await act(async () => reply.resolve({}));
    expect(all).toBeEnabled();
  });

  async function startBatch() {
    const view = await manage("signup", "people");
    const reply = deferred<object>();
    send.mockReturnValueOnce(reply.promise);
    await userEvent.click(screen.getByRole("button", { name: "全部通过" }));
    const [first, second] = pending(view);
    expect(sent("cee.tournament.member")).toEqual([
      expect.objectContaining({ memberId: first!.id }),
    ]);
    return {
      view,
      first: first!,
      second: second!,
      finish: () => act(async () => reply.resolve({})),
    };
  }

  it.each<[string, Partial<CEETournamentMemberView>]>([
    ["已被退回", { player: "rejected" }],
    ["刚加了裁判身份", { staff: ["referee"] }],
  ])("全部通过期间，下一人%s就停下，不覆盖新名单", async (_reason, patch) => {
    const { view, second, finish } = await startBatch();
    const showToast = vi.fn();
    useCEEStore.setState({ showToast });
    act(() =>
      useCEETournamentStore.setState({
        tournament: watched({
          ...view,
          members: view.members.map((row) => (row.id === second.id ? { ...row, ...patch } : row)),
        }),
      })
    );
    await finish();
    expect(sent("cee.tournament.member")).toHaveLength(1);
    expect(showToast).toHaveBeenCalledWith("报名有变化，请重新核对", "info");
  });

  it("本人第一份已通过的推送不打断余下审核，新到的报名留到下次", async () => {
    const { view, first, second, finish } = await startBatch();
    act(() =>
      useCEETournamentStore.setState({
        tournament: watched({
          ...view,
          revision: view.revision + 1,
          members: [
            ...view.members.map((row) =>
              row.id === first.id ? { ...row, player: "approved" as const } : { ...row }
            ),
            { ...second, id: "later", label: "后来报名的人" },
          ],
        }),
      })
    );
    await finish();
    expect(sent("cee.tournament.member").map(({ memberId }) => memberId)).toEqual(
      pending(view).map(({ id }) => id)
    );
  });

  it("离开名单后，上一份的回应不再触发下一份审核", async () => {
    const { finish } = await startBatch();
    await userEvent.click(screen.getByRole("radio", { name: /^队伍/ }));
    expect(screen.queryByRole("region", { name: "待审核的报名" })).toBeNull();
    await finish();
    expect(sent("cee.tournament.member")).toHaveLength(1);
  });

  it("等待回应时管理员身份被撤回，不再继续审核", async () => {
    const { finish } = await startBatch();
    const self = useCEETournamentStore.getState().self!;
    act(() => useCEETournamentStore.setState({ self: { ...self, manage: false } }));
    await finish();
    expect(sent("cee.tournament.member")).toHaveLength(1);
  });

  it("不通过只退这一份", async () => {
    const view = await manage("signup", "people");
    const [, second] = pending(view);
    const list = within(screen.getByRole("region", { name: "待审核的报名" }));
    const row = within(list.getByText(second!.label).closest("li")!);
    await userEvent.click(row.getByRole("button", { name: "不通过" }));
    expect(sent("cee.tournament.member")).toEqual([
      expect.objectContaining({ memberId: second!.id, player: "rejected", teamId: null }),
    ]);
  });

  it("全部通过是一份一份来的：中间有一份不成就停下，后面的不再发", async () => {
    const view = await manage("signup", "people");
    const [first, second, ...rest] = pending(view);
    expect(rest.length).toBeGreaterThan(0);
    send.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("人数满了"));
    const all = () => screen.getByRole("button", { name: "全部通过" });
    await userEvent.click(all());
    await waitFor(() => expect(all()).toBeEnabled());
    expect(sent("cee.tournament.member").map(({ memberId, player }) => [memberId, player])).toEqual(
      [
        [first!.id, "approved"],
        [second!.id, "approved"],
      ]
    );
  });
});
