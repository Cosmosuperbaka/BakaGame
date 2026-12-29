import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tournamentMatchPath } from "@/lib/tournament/Labels";
import { defaultPracticeSetup } from "@/lib/tournament/PracticeSetup";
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

describe("CEETournamentPracticeDialog", () => {
  it("支持搜索筛选并复制选中的对局创建训练房", async () => {
    const { view } = tournamentScene("playoffs", "referee");
    render(
      <MemoryRouter initialEntries={["/tournament"]}>
        <Routes>
          <Route
            path="/tournament"
            element={
              <CEETournamentPracticeDialog view={view} open origin={null} onClose={() => {}} />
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

  it("支持在自定义设置模式读取模板单项或整套复制并创建训练房", async () => {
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

    render(
      <MemoryRouter initialEntries={["/tournament"]}>
        <Routes>
          <Route
            path="/tournament"
            element={
              <CEETournamentPracticeDialog view={view} open origin={null} onClose={() => {}} />
            }
          />
          <Route path={tournamentMatchPath(view.id, ":matchId")} element={<p>已进入训练房</p>} />
        </Routes>
      </MemoryRouter>
    );

    const dialog = within(screen.getByRole("dialog", { name: "创建训练房" }));
    const modeSwitch = within(dialog.getByRole("radiogroup", { name: "训练房创建方式" }));
    await userEvent.click(modeSwitch.getByRole("radio", { name: "自定义设置" }));

    await userEvent.click(await dialog.findByRole("button", { name: "读取并复制" }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        "cee.tournament.practiceTemplate",
        { tournamentId: view.id, source: expect.any(Object) },
        undefined
      )
    );
    expect(await dialog.findByRole("button", { name: "已复制" })).toBeInTheDocument();
    expect(dialog.getByText(/已从「.*」复制「整套设置」/)).toBeInTheDocument();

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

  it("支持关闭后重新打开按最新赛事状态重置表单", async () => {
    const { view } = tournamentScene("playoffs", "referee");
    const { rerender } = render(
      <MemoryRouter>
        <CEETournamentPracticeDialog view={view} open origin={null} onClose={() => {}} />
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
        <CEETournamentPracticeDialog view={view} open={false} origin={null} onClose={() => {}} />
      </MemoryRouter>
    );
    rerender(
      <MemoryRouter>
        <CEETournamentPracticeDialog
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
