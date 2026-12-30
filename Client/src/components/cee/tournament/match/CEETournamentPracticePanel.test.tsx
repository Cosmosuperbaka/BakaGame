import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { rejectedProtocol } from "@/lib/ProtocolFailure";
import { tournamentPath } from "@/lib/tournament/Labels";
import { matchScene, practiceMatchScene } from "@/stories/fixtures/CEETournament";
import { presetCEE } from "@/stories/StorePresets";
import { CEETournamentPracticePanel } from "./CEETournamentPracticePanel";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send,
}));

const sent = () => send.mock.calls.map(([type, payload]) => [type, payload] as const);

beforeEach(() => {
  send.mockReset().mockResolvedValue({});
  presetCEE({ connected: true });
});
afterEach(() => {
  delete window.__BAKA_CHANNEL__;
});

function show(match: CEETournamentMatchView) {
  return render(
    <MemoryRouter initialEntries={["/match"]}>
      <Routes>
        <Route path="/match" element={<CEETournamentPracticePanel match={match} />} />
        <Route path={tournamentPath(match.tournamentId, "home")} element={<p>回到赛事主页</p>} />
      </Routes>
    </MemoryRouter>
  );
}

describe("席位与房间操作", () => {
  it("按参赛方分组显示模拟对象、在线/离线真人、模拟选手与空位，各按钮发对命令", async () => {
    const base = matchScene("beforeReferee");
    const [s0, s1, s2, s3] = base.seats;
    const match = practiceMatchScene("beforeReferee", {
      manage: true,
      sit: true,
      leave: false,
      occupants: [
        { seatId: s0!.id, kind: "empty" },
        { seatId: s1!.id, kind: "account", label: "阿绫" },
        { seatId: s2!.id, kind: "bot" },
        { seatId: s3!.id, kind: "account", label: "松果" },
      ],
      patch: {
        seats: [
          { ...s0!, online: false },
          { ...s1!, online: true },
          { ...s2!, online: true },
          { ...s3!, online: false },
        ],
      },
    });
    show(match);
    const firstTeam = within(screen.getByRole("region", { name: match.entrants[0]!.name }));
    const secondTeam = within(screen.getByRole("region", { name: match.entrants[1]!.name }));
    expect(firstTeam.getByText(s0!.label)).toBeInTheDocument();
    expect(firstTeam.getByText("空位")).toBeInTheDocument();
    expect(firstTeam.getByText("阿绫")).toBeInTheDocument();
    expect(firstTeam.getByText("在线")).toBeInTheDocument();
    expect(secondTeam.getByText("模拟选手")).toBeInTheDocument();
    expect(secondTeam.getByText("松果")).toBeInTheDocument();
    expect(secondTeam.getByText("离线")).toBeInTheDocument();

    await userEvent.click(firstTeam.getByRole("button", { name: "坐下" }));
    await userEvent.click(firstTeam.getByRole("button", { name: "放模拟选手" }));
    await userEvent.click(secondTeam.getAllByRole("button", { name: "腾空" })[0]!);
    expect(sent()).toEqual([
      ["cee.tournament.practiceSeat", { matchId: match.id, seatId: s0!.id, action: "sit" }],
      ["cee.tournament.practiceSeat", { matchId: match.id, seatId: s0!.id, action: "bot" }],
      ["cee.tournament.practiceSeat", { matchId: match.id, seatId: s2!.id, action: "clear" }],
    ]);
  });

  it("本人所在席位显示离席并发 leave；非管理者不出现放模拟选手、腾空、一键填满、重开与关房", async () => {
    const base = matchScene("beforeReferee");
    const [s0, s1, s2, s3] = base.seats;
    const match = practiceMatchScene("beforeReferee", {
      manage: false,
      sit: false,
      leave: true,
      occupants: [
        { seatId: s0!.id, kind: "account", label: "我自己" },
        { seatId: s1!.id, kind: "empty" },
        { seatId: s2!.id, kind: "bot" },
        { seatId: s3!.id, kind: "empty" },
      ],
      patch: { seatId: s0!.id },
    });
    show(match);
    expect(screen.getByText("本人")).toBeInTheDocument();
    expect(screen.getByText(match.practice!.clientNotice)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "放模拟选手" })).toBeNull();
    expect(screen.queryByRole("button", { name: "腾空" })).toBeNull();
    expect(screen.queryByRole("button", { name: "空位填满模拟选手" })).toBeNull();
    expect(screen.queryByRole("button", { name: "从头再来" })).toBeNull();
    expect(screen.queryByRole("button", { name: "关闭训练房" })).toBeNull();
    expect(screen.getByRole("button", { name: "复制链接" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "离席" }));
    expect(sent()).toEqual([
      ["cee.tournament.practiceSeat", { matchId: match.id, seatId: s0!.id, action: "leave" }],
    ]);
  });

  it("多人队空位保留席位名最小宽度以免窄屏被按钮挤成省略号，个人混战单席保持紧凑", () => {
    const team = practiceMatchScene("beforeReferee", { manage: true });
    const { unmount } = show(team);
    const teamSeatLabel = screen.getByText(team.seats[0]!.label);
    expect(teamSeatLabel.parentElement).toHaveClass("min-w-36");
    unmount();

    const brawlBase = matchScene("brawl");
    const brawl = practiceMatchScene("brawl", {
      manage: true,
      occupants: brawlBase.seats.map(({ id }) => ({ seatId: id, kind: "empty" as const })),
      patch: { question: null, result: null },
    });
    show(brawl);
    const soloCard = within(screen.getByRole("region", { name: brawl.entrants[0]!.name }));
    expect(soloCard.getByText("空位").parentElement).toHaveClass("min-w-0");
    expect(soloCard.getByText("空位").parentElement).not.toHaveClass("min-w-36");
  });

  it("原生客户端入座时不显示网页提示", () => {
    window.__BAKA_CHANNEL__ = {
      clientType: "desktop",
      platform: "windows",
      clientVersion: "2.0.0",
    };
    const base = matchScene("beforeReferee");
    const match = practiceMatchScene("beforeReferee", {
      patch: { seatId: base.seats[0]!.id },
    });
    show(match);
    expect(screen.queryByText(match.practice!.clientNotice)).toBeNull();
  });

  it("一键填满模拟选手逐席发送 bot，中途某席被抢占时跳过并继续填完其余空位", async () => {
    const base = matchScene("beforeReferee");
    const [s0, s1, s2, s3] = base.seats;
    const match = practiceMatchScene("beforeReferee", {
      manage: true,
      occupants: [
        { seatId: s0!.id, kind: "account", label: "阿绫" },
        { seatId: s1!.id, kind: "empty" },
        { seatId: s2!.id, kind: "empty" },
        { seatId: s3!.id, kind: "empty" },
      ],
    });
    send
      .mockResolvedValueOnce({})
      .mockImplementationOnce(() =>
        rejectedProtocol({ code: "SEAT_OCCUPIED", message: "这个席位已经有人了" })
      )
      .mockResolvedValueOnce({});
    show(match);
    await userEvent.click(screen.getByRole("button", { name: "空位填满模拟选手" }));
    expect(sent()).toEqual([
      ["cee.tournament.practiceSeat", { matchId: match.id, seatId: s1!.id, action: "bot" }],
      ["cee.tournament.practiceSeat", { matchId: match.id, seatId: s2!.id, action: "bot" }],
      ["cee.tournament.practiceSeat", { matchId: match.id, seatId: s3!.id, action: "bot" }],
    ]);
  });

  it("从头再来与关闭训练房都需要先确认，确认后发对应命令", async () => {
    const match = practiceMatchScene("referee", { manage: true });
    show(match);
    // 开打后席位默认收起，点一下可展开换人。
    const toggle = screen.getByRole("button", { name: /^席位/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(screen.getByRole("button", { name: "从头再来" }));
    const restartDialog = within(await screen.findByRole("dialog", { name: "从头再来？" }));
    expect(sent()).toEqual([]);
    await userEvent.click(restartDialog.getByRole("button", { name: "从头再来" }));
    expect(sent()).toEqual([
      ["cee.tournament.practiceRestart", { tournamentId: match.tournamentId, matchId: match.id }],
    ]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await userEvent.click(screen.getByRole("button", { name: "关闭训练房" }));
    const closeDialog = within(await screen.findByRole("dialog", { name: "关闭训练房？" }));
    await userEvent.click(closeDialog.getByRole("button", { name: "关闭训练房" }));
    expect(sent().at(-1)).toEqual([
      "cee.tournament.practiceClose",
      { tournamentId: match.tournamentId, matchId: match.id },
    ]);
    await waitFor(() => expect(screen.getByText("回到赛事主页")).toBeInTheDocument());
  });

  it("有 switchRole 权限时显示仅当导播开关并发出 practiceRole 命令", async () => {
    const base = practiceMatchScene("referee", { manage: true });
    const match = {
      ...base,
      duties: ["referee" as const, "director" as const],
      practice: {
        ...base.practice!,
        actions: { ...base.practice!.actions, switchRole: true },
      },
    };
    show(match);
    const toggle = screen.getByRole("switch", { name: "仅当导播" });
    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    expect(sent()).toEqual([
      ["cee.tournament.practiceRole", { matchId: match.id, role: "director" }],
    ]);
  });

  it("关闭训练房失败时保留在当前页并在确认弹窗展示错误原因", async () => {
    send.mockImplementationOnce(() =>
      rejectedProtocol({ code: "INTERNAL_ERROR", message: "关房失败，请稍后重试" })
    );
    const match = practiceMatchScene("referee", { manage: true });
    show(match);

    await userEvent.click(screen.getByRole("button", { name: "关闭训练房" }));
    const closeDialog = within(await screen.findByRole("dialog", { name: "关闭训练房？" }));
    await userEvent.click(closeDialog.getByRole("button", { name: "关闭训练房" }));

    expect(await closeDialog.findByText("关房失败，请稍后重试")).toBeInTheDocument();
    expect(screen.queryByText("回到赛事主页")).toBeNull();
  });
});
