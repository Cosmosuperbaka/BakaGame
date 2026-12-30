import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMMAND_POLL_INTERVAL_MS, DEFAULT_REQUEST_TIMEOUT_MS } from "@/config/Constants";
import { ceeWsClient } from "@/lib/CEEWs";
import * as Sentry from "@/lib/Sentry";
import { ceeClueGuessingRoom, ceeClueSettledRoom } from "@/stories/fixtures/CEE";
import { useCEEStore } from "@/stores/UseCEEStore";
import { deferred } from "@/test/Deferred";
import { useCEEGuess } from "./UseCEEGuess";

const original = useCEEStore.getState();

function setup() {
  const { snapshot, privateState } = ceeClueGuessingRoom();
  const previous = privateState.guesses[0];
  const guess = {
    ...previous,
    id: "new-entry",
    playerId: privateState.playerId,
    syncRound: snapshot.syncRound,
  };
  const props = { snapshot, privateState };
  useCEEStore.setState({
    ...props,
    roomId: snapshot.roomId,
    source: snapshot.source,
    sessionToken: "fixture",
    connected: true,
    seatSyncPending: false,
  });
  const response = deferred<Record<string, unknown>>();
  const send = vi
    .spyOn(ceeWsClient, "send")
    .mockImplementation((type: string) =>
      type === "cee.game.guess" ? response.promise : Promise.resolve({})
    );
  const feedback = vi.spyOn(Sentry, "recordClientMetric").mockImplementation(() => {});
  const report = vi.spyOn(useCEEStore.getState(), "reportError").mockImplementation(() => {});
  const view = renderHook(({ snapshot, privateState }) => useCEEGuess(snapshot, privateState), {
    initialProps: props,
  });
  let pending!: Promise<boolean>;
  act(() => {
    pending = view.result.current(guess.character);
  });
  const show = () =>
    view.rerender({
      snapshot,
      privateState: { ...privateState, guesses: [...privateState.guesses, guess] },
    });
  return { view, send, feedback, report, show, pending, response, guess, snapshot, privateState };
}

describe("CEE 点选至服务端反馈", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.restoreAllMocks();
    useCEEStore.setState(original);
    vi.useRealTimers();
  });

  it("本人新增的反馈先于回执时立即解除等待，迟到的错误不再误报或重发", async () => {
    const { pending, show, response, report, send, feedback } = setup();
    await act(async () => {
      show();
    });
    await expect(pending).resolves.toBe(true);
    await act(async () => {
      response.reject({ code: "TIMEOUT" });
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(report).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
    expect(feedback).toHaveBeenCalledWith("bakagame.cee.guess.feedback", expect.any(Number), {
      acknowledged: false,
      status: "shown",
      route: "unknown",
      source: "native",
      resync: false,
      hidden: false,
    });
  });
  it("保留命令锁，历史记录、队友同角色或本人不同角色都不能提前结束等待", async () => {
    const { snapshot, privateState, guess, view, send, response, report, pending, feedback } =
      setup();
    const other = { ...guess, character: { ...guess.character, id: guess.character.id + 1 } };
    view.rerender({
      snapshot,
      privateState: {
        ...privateState,
        guesses: [...privateState.guesses, other, { ...guess, playerId: "other" }],
      },
    });
    await act(async () => expect(await view.result.current(guess.character)).toBe(false));
    expect(send).toHaveBeenCalledTimes(1);
    expect(feedback).not.toHaveBeenCalled();
    await act(async () => {
      response.reject({ code: "ROUND_CANCELLED" });
    });
    await expect(pending).resolves.toBe(false);
    expect(report).toHaveBeenCalledOnce();
    expect(feedback).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Number),
      expect.objectContaining({ status: "error" })
    );
  });
  it("先收到 ACK 但反馈缺失，只补读一次房间，不重发猜测", async () => {
    const { response, pending, show, send, feedback } = setup();
    await act(async () => {
      response.resolve({});
    });
    await expect(pending).resolves.toBe(true);
    expect(feedback).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(COMMAND_POLL_INTERVAL_MS * 2));
    expect(send.mock.calls.map(([command]) => command)).toEqual([
      "cee.game.guess",
      "cee.room.requestSync",
    ]);
    show();
    expect(feedback).toHaveBeenCalledWith(
      "bakagame.cee.guess.feedback",
      COMMAND_POLL_INTERVAL_MS * 2,
      expect.objectContaining({ status: "shown", acknowledged: true, resync: true })
    );
  });
  it("猜中直接进入结算，使用本局结算表确认", async () => {
    const { view, snapshot, privateState, guess, pending, response, feedback } = setup();
    const summary = ceeClueSettledRoom().snapshot.roundSummary!;
    await act(async () =>
      view.rerender({
        snapshot: { ...snapshot, phase: "settled", roundSummary: { ...summary, guesses: [guess] } },
        privateState,
      })
    );
    await expect(pending).resolves.toBe(true);
    response.resolve({});
    expect(feedback).toHaveBeenCalledTimes(1);
  });
  it("下一局与上一局用同一角色也不串账，退出后不再补读", async () => {
    const { view, snapshot, privateState, guess, response, send, feedback } = setup();
    view.rerender({
      snapshot: { ...snapshot, roundNumber: snapshot.roundNumber + 1 },
      privateState: { ...privateState, guesses: [guess] },
    });
    await act(async () => {
      response.resolve({});
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(feedback).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Number),
      expect.objectContaining({ status: "left" })
    );
  });
  it("回座期间不额外发同步，没有反馈也会结束计时", async () => {
    const { response, send, feedback } = setup();
    useCEEStore.setState({ seatSyncPending: true });
    await act(async () => {
      response.resolve({});
      await vi.advanceTimersByTimeAsync(DEFAULT_REQUEST_TIMEOUT_MS + COMMAND_POLL_INTERVAL_MS);
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(feedback).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Number),
      expect.objectContaining({ status: "missing", acknowledged: true })
    );
  });
});
