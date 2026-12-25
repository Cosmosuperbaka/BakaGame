import { useState } from "react";
import { Trophy, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { PhaseHeader } from "@/components/common/PhaseHeader";
import { SettlementActions } from "@/components/common/room/SettlementActions";
import { SettledReplay } from "@/components/replay/SettledReplay";
import { useWhoIsFakerStore } from "@/stores/UseWhoIsFakerStore";
import { FakerRoundResult } from "./FakerRoundResult";
import { useFakerPhaseAction } from "./UseFakerPhaseAction";

export function FakerGameOverPhase() {
  const snapshot = useWhoIsFakerStore((s) => s.snapshot)!;
  const privateState = useWhoIsFakerStore((s) => s.privateState);
  const summary = snapshot.summary;
  const { exec, busy } = useFakerPhaseAction();
  // 成功后保持加载态直到快照切回等待阶段（本组件随之卸载），避免应答与快照之间的空档里再点一次
  const [returned, setReturned] = useState(false);
  const returning = busy || returned;
  const isHost = snapshot.hostPlayerId === privateState?.playerId;

  // 出题人不在参局名单里，记录也不对他开放。
  const me = snapshot.players.find(({ id }) => id === privateState?.playerId);
  const played = summary?.revealedRoles.some(({ playerId }) => playerId === me?.id);

  const handleReturnToWaiting = () =>
    void exec("game.advancePhase", undefined, {
      onSuccess: () => setReturned(true),
      fallback: "返回房间失败",
    });

  if (!summary) {
    return (
      <div className="mx-auto max-w-2xl space-y-5 py-8">
        <PhaseHeader icon={Trophy} title="游戏结束" />
        <p className="rounded-md bg-muted p-4 text-sm text-muted-foreground">结算数据同步中…</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <FakerRoundResult summary={summary} players={snapshot.players} />

      {/* 房主可让全房回到等待阶段。 */}
      <div className="pt-2">
        <SettlementActions
          note={isHost ? undefined : "等待房主返回房间"}
          replay={
            summary.record && played && me?.account ? (
              <SettledReplay
                game="faker"
                record={summary.record}
                notify={useWhoIsFakerStore.getState().showToast}
              />
            ) : null
          }
        >
          <Button
            size="lg"
            onClick={handleReturnToWaiting}
            loading={returning}
            data-agent-control="faker.advance"
          >
            {returning ? null : <RotateCcw className="h-4 w-4" />}
            返回房间等待
          </Button>
        </SettlementActions>
      </div>
    </div>
  );
}
