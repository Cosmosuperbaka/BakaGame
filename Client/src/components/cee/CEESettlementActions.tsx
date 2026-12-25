import type { CEEPrivateState, CEERoomSnapshot } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { SettledReplay } from "@/components/replay/SettledReplay";
import { SettlementActions } from "@/components/common/room/SettlementActions";
import { useCEEAction } from "@/hooks/UseCEEAction";
import { ceeStartWaitsFor } from "@/lib/CEESession";
import { useCEEStore } from "@/stores/UseCEEStore";
import { CEEReadyButton } from "./CEEReadyButton";

type Props = { snapshot: CEERoomSnapshot; privateState: CEEPrivateState };

/** 增强房的房主：回到等待阶段（可改设置、重新准备），或直接再来一轮。 */
function NativeHostActions({ canStart }: { canStart: boolean }) {
  const { run, pending } = useCEEAction();
  const advancing = pending.has("cee.game.next");
  const starting = pending.has("cee.game.start");
  return (
    <>
      <Button
        variant="outline"
        size="lg"
        disabled={advancing || starting}
        loading={advancing}
        onClick={() => void run("cee.game.next", {})}
        data-agent-control="cee.next"
      >
        返回等待房间
      </Button>
      <Button
        size="lg"
        disabled={!canStart || advancing || starting}
        loading={starting}
        onClick={() => void run("cee.game.start", {})}
        data-agent-control="cee.start"
      >
        再来一轮
      </Button>
    </>
  );
}

/** 原版房的房主：按上游行为直接开下一局，手动出题时先去指定出题人；还有人没准备时说明卡在哪儿。 */
function OriginalHostAction({ label, canStart }: { label: string; canStart: boolean }) {
  const { run, pending } = useCEEAction();
  const advancing = pending.has("cee.game.next");
  return (
    <Button
      size="lg"
      disabled={!canStart || advancing}
      loading={advancing}
      onClick={() => void run("cee.game.next", {})}
      data-agent-control="cee.next"
    >
      {label}
    </Button>
  );
}

/** 名单最多列三个名字，其余只写人数。 */
const nameList = (players: Array<{ name: string }>) =>
  players.length > 3
    ? `${players
        .slice(0, 3)
        .map(({ name }) => name)
        .join("、")} 等 ${players.length} 人`
    : players.map(({ name }) => name).join("、");

/**
 * 结算后的去向。增强房由房主决定，其他人只需等待；原版房直接接着开下一局，随机出题时要等所有人准备好，
 * 包括刚从中途加入转正的人和旁观者，所以这里也给准备按钮。
 */
export function CEESettlementActions({ snapshot, privateState }: Props) {
  const { roundSummary: summary, players } = snapshot;
  const native = snapshot.source === "native";
  const manual = snapshot.settings.answerMode === "manual";
  const isHost = snapshot.hostPlayerId === privateState.playerId;
  const me = players.find(({ id }) => id === privateState.playerId);
  const played = summary?.scores.some(({ playerId }) => playerId === me?.id);
  const replay =
    summary?.record && played && me?.account ? (
      <SettledReplay game="cee" record={summary.record} notify={useCEEStore.getState().showToast} />
    ) : null;
  if (native)
    return isHost ? (
      <SettlementActions replay={replay}>
        <NativeHostActions canStart={privateState.canStart} />
      </SettlementActions>
    ) : (
      <SettlementActions replay={replay} note="等待房主开始下一轮" />
    );

  const waits = manual ? [] : ceeStartWaitsFor(snapshot);
  const unready = waits.filter(({ ready }) => !ready);
  if (!isHost) {
    const mine = waits.find(({ id }) => id === me?.id);
    return (
      <SettlementActions
        replay={replay}
        note={manual ? "等待房主指定下一局出题人" : "全员准备后，由房主开始下一局"}
      >
        {mine ? <CEEReadyButton ready={mine.ready} /> : null}
      </SettlementActions>
    );
  }
  const waiting = manual
    ? "等待玩家加入"
    : `等待玩家准备 (${waits.length - unready.length}/${waits.length})`;
  return (
    <SettlementActions
      replay={replay}
      note={unready.length ? `还没准备：${nameList(unready)}` : undefined}
    >
      <OriginalHostAction
        label={privateState.canStart ? (manual ? "指定下一局出题人" : "开始下一局") : waiting}
        canStart={privateState.canStart}
      />
    </SettlementActions>
  );
}
