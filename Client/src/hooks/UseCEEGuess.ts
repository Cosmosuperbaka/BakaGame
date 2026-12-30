import { useLayoutEffect, useRef } from "react";
import type { CEECharacterSummary, CEEPrivateState, CEERoomSnapshot } from "@bakagame/shared";
import { COMMAND_POLL_INTERVAL_MS, DEFAULT_REQUEST_TIMEOUT_MS } from "@/config/Constants";
import { CEE_COMMAND_POLICY, ceeWsClient, type CEECommandMap } from "@/lib/CEEWs";
import { recordClientMetric } from "@/lib/Sentry";
import { requestCEEStateSync, useCEEStore } from "@/stores/UseCEEStore";
import { useCommandRunner } from "./UseCommandRunner";

interface Observer {
  view: (snapshot: CEERoomSnapshot, privateState: CEEPrivateState) => void;
  leave: () => void;
}

/** 组件只需要确认是否受理，不把状态推送冒充协议 ACK。 */
type GuessAction = {
  "cee.game.guess": { payload: CEECommandMap["cee.game.guess"]["payload"]; ack: boolean };
};

/** ACK 和房间推送独立到达。只用本座位、本局、点选角色新增的服务端记录提前结束等待。 */
function submit(
  observers: Set<Observer>,
  snapshot: CEERoomSnapshot,
  privateState: CEEPrivateState,
  characterId: number
): Promise<boolean> {
  const started = performance.now();
  const route = ceeWsClient.connectedRoute ?? "unknown";
  const { playerId, guesses } = privateState;
  const { roomId, source, roundNumber, syncRound } = snapshot;
  const prior = new Set(guesses.map((guess) => guess.id));
  const sameRound = (next: CEERoomSnapshot, state: CEEPrivateState) =>
    next.roomId === roomId &&
    next.source === source &&
    next.roundNumber === roundNumber &&
    state.playerId === playerId;
  const game = useCEEStore.getState();
  const request = game.sendCommand("cee.game.guess", { characterId });
  let acknowledged = false;
  let resync = false;
  let confirm!: (accepted: boolean) => void;
  const receipt = new Promise<boolean>((resolve) => {
    confirm = resolve;
  });
  const finish = (status: "shown" | "missing" | "error" | "left") => {
    if (!observers.delete(observer)) return;
    clearTimeout(recover);
    clearTimeout(expire);
    if (status === "shown" || status === "left") confirm(status === "shown");
    recordClientMetric("bakagame.cee.guess.feedback", performance.now() - started, {
      source,
      route,
      status,
      acknowledged,
      resync,
      hidden: document.hidden,
    });
  };
  const observer: Observer = {
    view: (next, state) => {
      if (!sameRound(next, state)) return finish("left");
      const entries =
        next.phase === "settled" && next.roundSummary ? next.roundSummary.guesses : state.guesses;
      if (
        !entries.some(
          (guess) =>
            guess.playerId === playerId &&
            guess.character.id === characterId &&
            !prior.has(guess.id) &&
            (!snapshot.settings.syncMode || guess.syncRound === syncRound)
        )
      )
        return;
      finish("shown");
    },
    leave: () => finish("left"),
  };
  observers.add(observer);
  // 只补读一次全量。按原有同步通道合并请求，绝不再发一遍猜测。
  const recover = setTimeout(() => {
    const now = useCEEStore.getState();
    if (
      !now.connected ||
      now.seatSyncPending ||
      !now.sessionToken ||
      now.sessionToken !== game.sessionToken ||
      !now.snapshot ||
      !now.privateState ||
      !sameRound(now.snapshot, now.privateState)
    )
      return;
    resync = true;
    requestCEEStateSync();
  }, COMMAND_POLL_INTERVAL_MS);
  const expire = setTimeout(
    () => finish("missing"),
    DEFAULT_REQUEST_TIMEOUT_MS + COMMAND_POLL_INTERVAL_MS
  );
  // ACK 正常时照常释放选择框，仍单独等界面真正提交反馈。推送先到时吸收迟到的同一条错误。
  return Promise.race([
    request.then(
      () => {
        acknowledged = true;
        return true;
      },
      (error: unknown) => {
        finish("error");
        throw error;
      }
    ),
    receipt,
  ]);
}

/** 在阶段舞台外观察一次点选，猜中后直接切到结算也能计到反馈。 */
export function useCEEGuess(snapshot: CEERoomSnapshot, privateState: CEEPrivateState) {
  const observers = useRef(new Set<Observer>());
  useLayoutEffect(() => {
    const active = observers.current;
    return () => {
      for (const observer of active) observer.leave();
    };
  }, []);
  useLayoutEffect(() => {
    for (const observer of observers.current) observer.view(snapshot, privateState);
  }, [snapshot, privateState]);

  const { run } = useCommandRunner<GuessAction>({
    send: (_type, payload) => {
      if (!payload) throw new Error("请先选择角色");
      return submit(observers.current, snapshot, privateState, payload.characterId);
    },
    policy: CEE_COMMAND_POLICY,
    onError: (error) => useCEEStore.getState().reportError(error),
    lock: "key",
  });
  return async (character: CEECharacterSummary) =>
    Boolean(
      await run(
        "cee.game.guess",
        { characterId: character.id },
        {
          key: [snapshot.source, snapshot.roomId, snapshot.roundNumber, privateState.playerId].join(
            "/"
          ),
        }
      )
    );
}
