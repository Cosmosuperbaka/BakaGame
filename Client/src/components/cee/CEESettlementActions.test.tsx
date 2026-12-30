import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CEEPlayer, CEERoomSnapshot } from "@bakagame/shared";
import { ceeWsClient } from "@/lib/CEEWs";
import { useCEEStore } from "@/stores/UseCEEStore";
import { ceePlayer, ceePrivateState, ceeSettledRoom } from "@/stories/fixtures/CEE";
import { CEESettlementActions } from "./CEESettlementActions";

const HOST = { id: "host", name: "房主" };
const LATE = { id: "late", name: "刚转正" };
const WATCHER = { id: "watcher", name: "路人" };

const settled = (
  players: CEEPlayer[],
  changes: Partial<CEERoomSnapshot> = {}
): CEERoomSnapshot => ({
  ...ceeSettledRoom().snapshot,
  source: "original",
  hostPlayerId: HOST.id,
  players: [ceePlayer(HOST), ...players],
  ...changes,
});

const manual = (snapshot: CEERoomSnapshot): CEERoomSnapshot => ({
  ...snapshot,
  settings: { ...snapshot.settings, answerMode: "manual" },
});

const show = (snapshot: CEERoomSnapshot, playerId: string, canStart = false) =>
  render(
    <CEESettlementActions
      snapshot={snapshot}
      privateState={ceePrivateState({ playerId, canStart })}
    />
  );

afterEach(() => {
  useCEEStore.getState().resetRoom();
  vi.restoreAllMocks();
});

describe("原版房结算后接着开下一局", () => {
  it.each([
    ["局中加入、刚转成玩家的人", ceePlayer(LATE, { ready: false })],
    ["一直旁观的人", ceePlayer(LATE, { ready: false, membership: "spectator" })],
  ])("%s还没准备会挡住开局，结算页就给他准备按钮", async (_, player) => {
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    useCEEStore.setState({ source: "original", roomId: "1234", sessionToken: "token" });
    show(settled([player]), LATE.id);
    await userEvent.click(screen.getByRole("button", { name: "准备" }));
    expect(send).toHaveBeenCalledWith("cee.player.ready", { ready: true }, expect.any(Object));
    expect(screen.getByText("全员准备后，由房主开始下一局")).toBeInTheDocument();
  });

  it("房主在有人没准备时开不了局，看得到差几个人、差的是谁", () => {
    const players = [ceePlayer(LATE, { ready: false }), ceePlayer(WATCHER, { ready: true })];
    const { unmount } = show(settled(players), HOST.id);
    expect(screen.getByRole("button", { name: "等待玩家准备 (1/2)" })).toBeDisabled();
    expect(screen.getByText("还没准备：刚转正")).toBeInTheDocument();
    unmount();

    show(settled(players.map((player) => ({ ...player, ready: true }))), HOST.id, true);
    expect(screen.getByRole("button", { name: "开始下一局" })).toBeEnabled();
    expect(screen.queryByText(/还没准备/)).not.toBeInTheDocument();
  });

  it("原版房结算后只剩房主一人时禁止开始下一局，不显示 0/0", () => {
    show(settled([]), HOST.id, true);
    expect(screen.getByRole("button", { name: "等待玩家加入" })).toBeDisabled();
    expect(screen.getByText("原版兼容房不能单人开局，等待其他玩家加入")).toBeInTheDocument();
  });

  it("没准备的人很多时只点前三个名字", () => {
    const players = ["甲", "乙", "丙", "丁"].map((name) =>
      ceePlayer({ id: name, name }, { ready: false })
    );
    show(settled(players), HOST.id);
    expect(screen.getByText("还没准备：甲、乙、丙 等 4 人")).toBeInTheDocument();
  });

  it("手动出题不看准备：没有准备按钮，房主直接去指定出题人", () => {
    const snapshot = manual(settled([ceePlayer(LATE, { ready: false })]));
    const { unmount } = show(snapshot, LATE.id);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("等待房主指定下一局出题人")).toBeInTheDocument();
    unmount();

    show(snapshot, HOST.id, true);
    expect(screen.getByRole("button", { name: "指定下一局出题人" })).toBeEnabled();
    expect(screen.queryByText(/还没准备/)).not.toBeInTheDocument();
  });
});

it("增强房由房主决定下一步，其他人没有准备按钮", () => {
  show(settled([ceePlayer(LATE, { ready: false })], { source: "native" }), LATE.id);
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  expect(screen.getByText("等待房主开始下一轮")).toBeInTheDocument();
});

it("旧服仍下发回放引用时，增强房已登录参与者结算画面不提供回放入口", () => {
  const { snapshot: base } = ceeSettledRoom();
  // 取实际得分的非房主席位；中途加入但没参赛的人在旧版也没有入口。
  const summary = base.roundSummary!;
  const participant = summary.scores.find((score) => score.playerId !== base.hostPlayerId)!;
  const legacy = { record: { id: "legacy-cee", round: base.roundNumber } };
  const snapshot: CEERoomSnapshot = {
    ...base,
    source: "native",
    players: base.players.map((player) =>
      player.id === participant.playerId
        ? { ...player, account: { userId: "u-player", image: null } }
        : player
    ),
    roundSummary: { ...summary, ...legacy },
  };
  const me = snapshot.players.find((player) => player.id === participant.playerId);
  expect(me?.account?.userId).toBe("u-player");
  expect(snapshot.roundSummary?.scores.some(({ playerId }) => playerId === me?.id)).toBe(true);
  expect(snapshot.roundSummary).toMatchObject(legacy);
  show(snapshot, participant.playerId);
  expect(screen.getByText("等待房主开始下一轮")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /回放/ })).not.toBeInTheDocument();
});
