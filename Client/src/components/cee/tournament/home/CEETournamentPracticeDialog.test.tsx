import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CEETournamentPracticeSetup } from "@bakagame/shared";
import { tournamentMatchPath } from "@/lib/tournament/Labels";
import { defaultPracticeSetup } from "@/lib/tournament/PracticeSetup";
import { stubMatchMedia } from "@/test/MatchMedia";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { CEETournamentPracticeDialog } from "./CEETournamentPracticeDialog";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send,
}));

beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({ matchId: "PRAC5001" });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function openCustomMode(view = tournamentScene("playoffs", "referee").view) {
  render(
    <MemoryRouter initialEntries={["/tournament"]}>
      <Routes>
        <Route
          path="/tournament"
          element={
            <CEETournamentPracticeDialog live view={view} open origin={null} onClose={() => {}} />
          }
        />
        <Route path={tournamentMatchPath(view.id, ":matchId")} element={<p>已进入训练房</p>} />
      </Routes>
    </MemoryRouter>
  );
  const dialog = within(screen.getByRole("dialog", { name: "创建训练房" }));
  const modeSwitch = within(dialog.getByRole("radiogroup", { name: "训练房创建方式" }));
  await userEvent.click(modeSwitch.getByRole("radio", { name: "自定义设置" }));
  await dialog.findByRole("button", { name: "读取并复制" });
  return { view, dialog };
}

describe("CEETournamentPracticeDialog", () => {
  it.each(["退场中", "重新打开", "离开页面"])("旧的开房回包不会在%s时关窗或跳转", async (when) => {
    const { view } = tournamentScene("playoffs", "referee");
    const pending = deferred<{ matchId: string }>();
    send.mockReturnValueOnce(pending.promise);
    const onClose = vi.fn();
    const page = (open: boolean, mounted = true) => (
      <MemoryRouter initialEntries={["/tournament"]}>
        <Routes>
          <Route
            path="/tournament"
            element={
              mounted ? (
                <CEETournamentPracticeDialog
                  live
                  view={view}
                  open={open}
                  origin={null}
                  onClose={onClose}
                />
              ) : (
                <p>已离开赛事</p>
              )
            }
          />
          <Route path={tournamentMatchPath(view.id, ":matchId")} element={<p>已进入训练房</p>} />
        </Routes>
      </MemoryRouter>
    );
    const { rerender } = render(page(true));
    await userEvent.click(screen.getByRole("button", { name: "创建训练房" }));
    expect(send).toHaveBeenCalledTimes(1);
    rerender(page(false, when !== "离开页面"));
    if (when === "重新打开") rerender(page(true));
    await act(async () => pending.resolve({ matchId: "OLD_ROOM" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByText("已进入训练房")).toBeNull();
    if (when === "重新打开") {
      await userEvent.click(screen.getByRole("button", { name: "创建训练房" }));
      expect(await screen.findByText("已进入训练房")).toBeInTheDocument();
      expect(onClose).toHaveBeenCalledTimes(1);
    }
  });

  it("支持搜索筛选并复制选中的对局创建训练房", async () => {
    const { view } = tournamentScene("playoffs", "referee");
    render(
      <MemoryRouter initialEntries={["/tournament"]}>
        <Routes>
          <Route
            path="/tournament"
            element={
              <CEETournamentPracticeDialog live view={view} open origin={null} onClose={() => {}} />
            }
          />
          <Route path={tournamentMatchPath(view.id, ":matchId")} element={<p>已进入训练房</p>} />
        </Routes>
      </MemoryRouter>
    );

    const dialog = within(screen.getByRole("dialog", { name: "创建训练房" }));
    const search = dialog.getByRole("textbox", { name: "搜索训练房来源" });
    await userEvent.type(search, "表演赛");
    const exhibition = view.matches.find((match) => match.exhibition)!;
    const option = dialog.getByRole("radio", { name: new RegExp(exhibition.title) });
    await userEvent.click(option);
    expect(dialog.getByText("得分与胜负")).toBeInTheDocument();

    await userEvent.click(dialog.getByRole("button", { name: "创建训练房" }));
    expect(send).toHaveBeenCalledWith(
      "cee.tournament.practiceCreate",
      { tournamentId: view.id, source: { matchId: exhibition.id } },
      undefined
    );
    await waitFor(() => expect(screen.getByText("已进入训练房")).toBeInTheDocument());
  });

  it("支持在自定义设置模式读取模板整套复制并创建训练房", async () => {
    const { view } = tournamentScene("playoffs", "referee");
    const template = {
      ...defaultPracticeSetup(view),
      title: "阶段模板",
      bestOf: 5 as const,
      rules: {
        ...view.rules,
        scoring: { ...view.rules.scoring, exactPoints: 7 },
        settings: { ...view.rules.settings, syncMode: true, nonstopMode: false },
      },
    };
    send.mockImplementation(async (type: string) => {
      if (type === "cee.tournament.practiceTemplate") return { setup: template };
      return { matchId: "PRAC5002" };
    });

    const { dialog } = await openCustomMode(view);
    await userEvent.click(dialog.getByRole("button", { name: "读取并复制" }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        "cee.tournament.practiceTemplate",
        { tournamentId: view.id, source: expect.any(Object) },
        undefined
      )
    );
    expect(await dialog.findByText(/已从「.*」复制「整套设置」/)).toBeInTheDocument();

    const titleInput = dialog.getByRole("textbox", { name: "训练房标题" });
    await userEvent.clear(titleInput);
    await userEvent.type(titleInput, "我的演练房");
    await userEvent.click(dialog.getByRole("button", { name: "创建训练房" }));

    await waitFor(() => expect(screen.getByText("已进入训练房")).toBeInTheDocument());
    const createCall = send.mock.calls.find(([type]) => type === "cee.tournament.practiceCreate");
    expect(createCall).toBeTruthy();
    expect(createCall![1]).toMatchObject({
      tournamentId: view.id,
      source: {
        custom: {
          title: "我的演练房",
          bestOf: 5,
          rules: {
            scoring: { exactPoints: 7 },
            settings: { syncMode: false, nonstopMode: false },
          },
        },
      },
    });
  });

  it("「题目」分组里能填人气区间，填反了不能创建", async () => {
    const { dialog } = await openCustomMode();
    const groups = within(dialog.getByRole("radiogroup", { name: "训练房规则分组" }));
    await userEvent.click(groups.getByRole("radio", { name: "题目" }));
    await userEvent.type(await dialog.findByRole("textbox", { name: "最低角色人气" }), "20");
    const max = dialog.getByRole("textbox", { name: "最高角色人气" });
    await userEvent.type(max, "1");
    const create = dialog.getByRole("button", { name: "创建训练房" });
    expect(create).toBeDisabled();
    await userEvent.type(max, "00");
    await userEvent.click(create);
    expect(await screen.findByText("已进入训练房")).toBeInTheDocument();
    const [, payload] = send.mock.calls.find(([type]) => type === "cee.tournament.practiceCreate")!;
    expect(payload.source.custom.rules.answerPopularity).toEqual({ min: 20, max: 100 });
  });

  it("读模板时不能先提交旧设置，读取失败后可以用原草稿创建", async () => {
    const pending = deferred<undefined>();
    send.mockReturnValueOnce(pending.promise);
    const { dialog } = await openCustomMode();
    const create = dialog.getByRole("button", { name: "创建训练房" });
    await userEvent.click(dialog.getByRole("button", { name: "读取并复制" }));
    await userEvent.click(create);
    expect(send.mock.calls.map(([type]) => type)).toEqual(["cee.tournament.practiceTemplate"]);
    expect(create).toBeDisabled();
    await act(async () => pending.resolve(undefined));
    expect(create).toBeEnabled();
    await userEvent.click(create);
    expect(await screen.findByText("已进入训练房")).toBeInTheDocument();
  });

  it("支持只复制单题限时，且慢请求回包不会覆盖等待期间编辑的标题", async () => {
    const { view } = tournamentScene("playoffs", "referee");
    const pending = deferred<{ setup: CEETournamentPracticeSetup }>();
    send.mockImplementation(async (type: string) => {
      if (type === "cee.tournament.practiceTemplate") return pending.promise;
      return { matchId: "PRAC5003" };
    });

    const { dialog } = await openCustomMode(view);
    await userEvent.click(dialog.getByRole("combobox", { name: "模板复制项" }));
    await userEvent.click(await screen.findByRole("option", { name: "单题限时" }));

    await userEvent.click(dialog.getByRole("button", { name: "读取并复制" }));
    const titleInput = dialog.getByRole("textbox", { name: "训练房标题" });
    await userEvent.clear(titleInput);
    await userEvent.type(titleInput, "等待中改的标题");
    expect(dialog.getByRole("button", { name: "创建训练房" })).toBeDisabled();

    pending.resolve({
      setup: {
        ...defaultPracticeSetup(view),
        bestOf: 7,
        rules: {
          ...view.rules,
          scoring: { ...view.rules.scoring, exactPoints: 12 },
          settings: { ...view.rules.settings, timeLimit: 42 },
        },
      },
    });

    expect(await dialog.findByText(/已从「.*」复制「单题限时」/)).toBeInTheDocument();
    expect(titleInput).toHaveValue("等待中改的标题");

    await userEvent.click(dialog.getByRole("button", { name: "创建训练房" }));
    await waitFor(() => expect(screen.getByText("已进入训练房")).toBeInTheDocument());
    const createCall = send.mock.calls.find(([type]) => type === "cee.tournament.practiceCreate");
    expect(createCall![1]).toMatchObject({
      source: {
        custom: {
          title: "等待中改的标题",
          bestOf: 3,
          rules: {
            scoring: { exactPoints: view.rules.scoring.exactPoints },
            settings: { timeLimit: 42, syncMode: false },
          },
        },
      },
    });
  });

  it("慢请求期间若玩家手动修改目标项本身，回包不覆盖并给出提示", async () => {
    const { view } = tournamentScene("playoffs", "referee");
    const pending = deferred<{ setup: CEETournamentPracticeSetup }>();
    send.mockImplementation(async (type: string) => {
      if (type === "cee.tournament.practiceTemplate") return pending.promise;
      return { matchId: "PRAC5004" };
    });

    const { dialog } = await openCustomMode(view);
    await userEvent.click(dialog.getByRole("combobox", { name: "模板复制项" }));
    await userEvent.click(await screen.findByRole("option", { name: "局数" }));

    await userEvent.click(dialog.getByRole("button", { name: "读取并复制" }));
    await userEvent.click(
      within(dialog.getByRole("radiogroup", { name: "训练房局数" })).getByRole("radio", {
        name: "BO7",
      })
    );

    pending.resolve({ setup: { ...defaultPracticeSetup(view), bestOf: 1 } });
    expect(
      await dialog.findByText(/读取期间你已手动修改「局数」，已保留当前输入/)
    ).toBeInTheDocument();
    expect(
      within(dialog.getByRole("radiogroup", { name: "训练房局数" })).getByRole("radio", {
        name: "BO7",
      })
    ).toBeChecked();
  });

  it("慢请求期间切换来源后，旧来源回包被丢弃不覆盖草稿", async () => {
    const { view } = tournamentScene("playoffs", "referee");
    const pending = deferred<{ setup: CEETournamentPracticeSetup }>();
    send.mockImplementation(async (type: string) => {
      if (type === "cee.tournament.practiceTemplate") return pending.promise;
      return { matchId: "PRAC5005" };
    });

    const { dialog } = await openCustomMode(view);
    await userEvent.click(dialog.getByRole("combobox", { name: "模板复制项" }));
    await userEvent.click(await screen.findByRole("option", { name: "局数" }));
    await userEvent.click(dialog.getByRole("button", { name: "读取并复制" }));

    await userEvent.click(dialog.getByRole("combobox", { name: "模板来源" }));
    await userEvent.click(await screen.findByRole("option", { name: "赛事 · 赛事通用规则" }));
    expect(dialog.getByRole("button", { name: "创建训练房" })).toBeEnabled();

    pending.resolve({ setup: { ...defaultPracticeSetup(view), bestOf: 7 } });
    await new Promise((resolve) => setTimeout(resolve, 40));

    expect(
      within(dialog.getByRole("radiogroup", { name: "训练房局数" })).getByRole("radio", {
        name: "BO3",
      })
    ).toBeChecked();
    expect(dialog.queryByText(/已从「.*」复制/)).toBeNull();
  });

  it("慢请求期间切换模板复制项后，旧回包被丢弃不覆盖草稿", async () => {
    const { view } = tournamentScene("playoffs", "referee");
    const pending = deferred<{ setup: CEETournamentPracticeSetup }>();
    send.mockImplementation(async (type: string) => {
      if (type === "cee.tournament.practiceTemplate") return pending.promise;
      return { matchId: "PRAC5006" };
    });

    const { dialog } = await openCustomMode(view);
    await userEvent.click(dialog.getByRole("combobox", { name: "模板复制项" }));
    await userEvent.click(await screen.findByRole("option", { name: "局数" }));
    await userEvent.click(dialog.getByRole("button", { name: "读取并复制" }));

    await userEvent.click(dialog.getByRole("combobox", { name: "模板复制项" }));
    await userEvent.click(await screen.findByRole("option", { name: "单题限时" }));

    pending.resolve({ setup: { ...defaultPracticeSetup(view), bestOf: 7 } });
    await new Promise((resolve) => setTimeout(resolve, 40));

    expect(
      within(dialog.getByRole("radiogroup", { name: "训练房局数" })).getByRole("radio", {
        name: "BO3",
      })
    ).toBeChecked();
    expect(dialog.queryByText(/已从「.*」复制/)).toBeNull();
  });

  it("慢请求期间切回复制对局卸载模板栏后，迟到回包不会污染自定义草稿", async () => {
    const { view } = tournamentScene("playoffs", "referee");
    const pending = deferred<{ setup: CEETournamentPracticeSetup }>();
    send.mockImplementation(async (type: string) => {
      if (type === "cee.tournament.practiceTemplate") return pending.promise;
      return { matchId: "PRAC5007" };
    });

    const { dialog } = await openCustomMode(view);
    await userEvent.click(dialog.getByRole("combobox", { name: "模板复制项" }));
    await userEvent.click(await screen.findByRole("option", { name: "局数" }));
    await userEvent.click(dialog.getByRole("button", { name: "读取并复制" }));

    const modeSwitch = within(dialog.getByRole("radiogroup", { name: "训练房创建方式" }));
    await userEvent.click(modeSwitch.getByRole("radio", { name: "复制对局" }));
    await waitFor(() => expect(dialog.queryByRole("combobox", { name: "模板复制项" })).toBeNull());
    expect(dialog.getByRole("button", { name: "创建训练房" })).toBeEnabled();

    pending.resolve({ setup: { ...defaultPracticeSetup(view), bestOf: 7 } });
    await new Promise((resolve) => setTimeout(resolve, 40));

    await userEvent.click(modeSwitch.getByRole("radio", { name: "自定义设置" }));
    await dialog.findByRole("combobox", { name: "模板复制项" });
    expect(
      within(dialog.getByRole("radiogroup", { name: "训练房局数" })).getByRole("radio", {
        name: "BO3",
      })
    ).toBeChecked();
  });

  it("减弱动效下可正常切换模式、单项复制并创建训练房", async () => {
    stubMatchMedia(true);
    try {
      const { view } = tournamentScene("playoffs", "referee");
      send.mockImplementation(async (type: string) => {
        if (type === "cee.tournament.practiceTemplate") {
          return {
            setup: {
              ...defaultPracticeSetup(view),
              rules: {
                ...view.rules,
                scoring: { ...view.rules.scoring, exactPoints: 11 },
                settings: { ...view.rules.settings, nonstopMode: false, syncMode: true },
              },
            },
          };
        }
        return { matchId: "PRAC5008" };
      });

      const { dialog } = await openCustomMode(view);
      await userEvent.click(dialog.getByRole("combobox", { name: "模板复制项" }));
      await userEvent.click(await screen.findByRole("option", { name: "血战模式" }));
      await userEvent.click(dialog.getByRole("button", { name: "读取并复制" }));
      expect(await dialog.findByText(/已从「.*」复制「血战模式」/)).toBeInTheDocument();

      await userEvent.click(dialog.getByRole("button", { name: "创建训练房" }));
      await waitFor(() => expect(screen.getByText("已进入训练房")).toBeInTheDocument());
      const createCall = send.mock.calls.find(([type]) => type === "cee.tournament.practiceCreate");
      expect(createCall![1]).toMatchObject({
        source: {
          custom: {
            rules: {
              scoring: { exactPoints: view.rules.scoring.exactPoints },
              settings: { nonstopMode: false, syncMode: false },
            },
          },
        },
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("支持关闭后重新打开按最新赛事状态重置表单", async () => {
    const { view } = tournamentScene("playoffs", "referee");
    const { rerender } = render(
      <MemoryRouter>
        <CEETournamentPracticeDialog live view={view} open origin={null} onClose={() => {}} />
      </MemoryRouter>
    );

    const dialog = within(screen.getByRole("dialog", { name: "创建训练房" }));
    await userEvent.click(
      within(dialog.getByRole("radiogroup", { name: "训练房创建方式" })).getByRole("radio", {
        name: "自定义设置",
      })
    );
    const titleInput = await dialog.findByRole("textbox", { name: "训练房标题" });
    await userEvent.clear(titleInput);
    await userEvent.type(titleInput, "临时旧标题");

    rerender(
      <MemoryRouter>
        <CEETournamentPracticeDialog
          live
          view={view}
          open={false}
          origin={null}
          onClose={() => {}}
        />
      </MemoryRouter>
    );
    rerender(
      <MemoryRouter>
        <CEETournamentPracticeDialog
          live
          view={{ ...view, stages: [], matches: [] }}
          open
          origin={null}
          onClose={() => {}}
        />
      </MemoryRouter>
    );

    const reopened = within(await screen.findByRole("dialog", { name: "创建训练房" }));
    expect(reopened.getByRole("textbox", { name: "训练房标题" })).toHaveValue("自定义训练房");
  });

  it("没有赛程或对局时默认进入自定义设置，切到复制对局则禁用创建按钮", async () => {
    const { view } = tournamentScene("signup", "referee");
    render(
      <MemoryRouter>
        <CEETournamentPracticeDialog
          live
          view={{ ...view, stages: [], matches: [] }}
          open
          origin={null}
          onClose={() => {}}
        />
      </MemoryRouter>
    );
    const dialog = within(screen.getByRole("dialog", { name: "创建训练房" }));
    expect(dialog.getByRole("textbox", { name: "训练房标题" })).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "创建训练房" })).toBeEnabled();

    const modeSwitch = within(dialog.getByRole("radiogroup", { name: "训练房创建方式" }));
    await userEvent.click(modeSwitch.getByRole("radio", { name: "复制对局" }));
    expect(await dialog.findByText(/赛程尚未安排可复制的对局或场次/)).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "创建训练房" })).toBeDisabled();
  });
});
