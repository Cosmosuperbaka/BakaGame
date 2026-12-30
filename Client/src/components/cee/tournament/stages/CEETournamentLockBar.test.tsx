import { manage, send, sent } from "@/test/TournamentManageKit";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type {
  CEETournamentSelfView,
  CEETournamentStage,
  CEETournamentView,
} from "@bakagame/shared";
import { rejectedProtocol } from "@/lib/ProtocolFailure";
import { deferred } from "@/test/Deferred";

const bar = () => within(screen.getByRole("group", { name: "锁定赛制" }));
const button = (name: string) => bar().getByRole("button", { name });
/** 换状态带动画，旧的一条退场之后新的才出来。 */
const appear = (name: string) => bar().findByRole("button", { name });
const asAdmin = (_view: CEETournamentView, self: CEETournamentSelfView) => ({
  ...self,
  admin: true,
});
/** 在赛制图上点开一个阶段，给名字后面添几个字。 */
async function rename(stage: string, suffix: string) {
  const chart = within(screen.getByRole("region", { name: "正在编辑的赛制图" }));
  await userEvent.click(chart.getByRole("button", { name: new RegExp(`^${stage}`) }));
  await userEvent.type(await screen.findByDisplayValue(stage), suffix);
}

describe("锁定整个赛制", () => {
  it("排好就能锁定；还有没保存的改动时先不让锁", async () => {
    const view = await manage("signup", "format");
    await userEvent.click(button("锁定赛制"));
    const { id: tournamentId, revision } = view;
    expect(sent("cee.tournament.lock")).toEqual([{ tournamentId, revision, locked: true }]);
    await rename("小组赛 A", " 组");
    expect(await bar().findByText("先保存改动，再锁定。")).toBeInTheDocument();
    expect(button("锁定赛制")).toBeDisabled();
  });

  it("还没有阶段用上时能解锁；约好了直播抽签的先说清会一起取消", async () => {
    const view = await manage("drawPlanned", "format", (cup) => ({
      ...cup,
      stages: cup.stages.map((stage) => ({ ...stage, locked: false })),
    }));
    expect(bar().getByText(/解锁会取消约好的直播抽签/)).toBeInTheDocument();
    await userEvent.click(button("解锁"));
    expect(sent("cee.tournament.lock")).toEqual([
      { tournamentId: view.id, revision: view.revision, locked: false },
    ]);
  });

  it("用上之后主办方既不能解锁，也看不到强行修改", async () => {
    await manage("groups", "format");
    expect(bar().getByText(/赛程已经定下/)).toBeInTheDocument();
    expect(bar().queryByRole("button")).toBeNull();
    expect(screen.queryByRole("button", { name: "换成常见赛制" })).toBeNull();
  });
});

describe("站点管理员强行修改", () => {
  it("先放开整张图，保存时列出会作废的，点头了才带着强行再存一次", async () => {
    const view = await manage("groups", "format", undefined, asAdmin);
    await userEvent.click(button("强行修改"));
    await appear("不改了");
    expect(screen.getByRole("button", { name: "换成常见赛制" })).toBeEnabled();
    await rename("小组赛 B", " 组");
    // 改到一半不能直接退出，要先保存或放弃。
    expect(button("不改了")).toBeDisabled();

    const [match] = view.matches;
    send.mockImplementationOnce(() =>
      rejectedProtocol({
        code: "FORCE_REQUIRED",
        message: "会作废已经定下的赛程",
        details: { draws: [], matchIds: [match!.id] },
      })
    );
    await userEvent.click(screen.getByRole("button", { name: "保存赛制" }));
    const dialog = within(await screen.findByRole("dialog", { name: "强行改动赛制？" }));
    const listed = within(dialog.getByRole("list", { name: "会一起作废的" })).getAllByRole(
      "listitem"
    );
    expect(listed.map(({ textContent }) => textContent)).toEqual([
      expect.stringContaining(match!.title),
    ]);
    // 弹窗中的撤销快捷键不能偷偷更换正在确认的草稿。
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(screen.getByDisplayValue("小组赛 B 组")).toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "强行保存" }));
    const saves = sent("cee.tournament.stages") as {
      force?: true;
      stages: CEETournamentStage[];
    }[];
    expect(saves.map(({ force }) => force)).toEqual([undefined, true]);
    expect(saves[1]!.stages.map(({ name }) => name)).toContain("小组赛 B 组");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("等待作废清单时继续修改，旧清单不能确认新草稿，重新保存才展示新的清单", async () => {
    const view = await manage("groups", "format", undefined, asAdmin);
    await userEvent.click(button("强行修改"));
    await appear("不改了");
    await userEvent.click(screen.getByRole("button", { name: "新阶段" }));
    const name = await screen.findByDisplayValue("正赛");
    const save = screen.getByRole("button", { name: "保存赛制" });
    const first = deferred();
    send.mockReturnValueOnce(first.promise);
    await userEvent.click(save);
    expect(save).toBeDisabled();
    await userEvent.type(name, "第二版");
    await act(async () => {
      first.reject({
        code: "FORCE_REQUIRED",
        message: "赛制已经锁定",
        details: { draws: [], matchIds: [view.matches[0]!.id] },
      });
    });
    await waitFor(() => expect(save).toBeEnabled());
    expect(screen.queryByRole("dialog", { name: "强行改动赛制？" })).toBeNull();
    expect(name).toHaveValue("正赛第二版");
    send.mockImplementationOnce(() =>
      rejectedProtocol({
        code: "FORCE_REQUIRED",
        message: "赛制已经锁定",
        details: { draws: [], matchIds: [] },
      })
    );
    await userEvent.click(save);
    const dialog = within(await screen.findByRole("dialog", { name: "强行改动赛制？" }));
    expect(dialog.queryByRole("list")).toBeNull();
    await userEvent.click(dialog.getByRole("button", { name: "强行保存" }));
    const saves = sent("cee.tournament.stages");
    expect(saves.map(({ force }) => force)).toEqual([undefined, undefined, true]);
    expect(saves[2].stages).toEqual(saves[1].stages);
    expect(saves[2].stages.at(-1).name).toBe("正赛第二版");
  });

  it("没有别的要作废，也再问一次；不改就什么都没发", async () => {
    await manage("groups", "format", undefined, asAdmin);
    await userEvent.click(button("强行修改"));
    await appear("不改了");
    await rename("小组赛 B", " 组");
    send.mockImplementationOnce(() =>
      rejectedProtocol({
        code: "FORCE_REQUIRED",
        message: "赛制已经锁定",
        details: { draws: [], matchIds: [] },
      })
    );
    await userEvent.click(screen.getByRole("button", { name: "保存赛制" }));
    const dialog = within(await screen.findByRole("dialog", { name: "强行改动赛制？" }));
    expect(dialog.getByText(/不影响其他已经定下的对阵与对局/)).toBeInTheDocument();
    expect(dialog.queryByRole("list")).toBeNull();
    await userEvent.click(dialog.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent("cee.tournament.stages")).toHaveLength(1);
    // 改到一半的还在，可以接着改。
    expect(screen.getByDisplayValue("小组赛 B 组")).toBeInTheDocument();
  });
});
