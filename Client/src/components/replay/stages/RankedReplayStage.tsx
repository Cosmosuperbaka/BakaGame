import { useId, useMemo } from "react";
import { CEEAnswerCard } from "@/components/cee/CEEAnswerCard";
import { CEEDataSourceContext } from "@/components/cee/CEEDataSource";
import { CEERankedGameRecap } from "@/components/cee/ranked/CEERankedGameRecap";
import { CEERankedScoreboard } from "@/components/cee/ranked/CEERankedScoreboard";
import { HeaderCounter } from "@/components/common/room/RoomHeader";
import { rankedReplayFrame, type RankedReplayPlan } from "@/lib/replay/RankedReplay";
import type { ReplayView } from "@/lib/replay/Timeline";
import { CEEGuessBoard } from "./CEEGuessBoard";
import { replayCEEDataSource } from "./ReplayCEEDataSource";
import { ReplayRoom } from "./ReplayRoom";
import { SealedSwap } from "./SealedCard";
import { SealedCharacter } from "./SealedCharacter";

/**
 * 排位的回放：顶上是对局里那块记分牌，下面双方的猜测表并排长出来。
 * 对局时对手只看得到线索，放映时双方都完整摆出。
 */
export function RankedReplayStage({
  view,
  plan,
  onLeave,
}: {
  view: ReplayView;
  plan: RankedReplayPlan;
  onLeave: () => void;
}) {
  const { index, step, revealed } = view;
  const markId = useId();
  const { scene, series, boards } = useMemo(
    () => rankedReplayFrame(plan, index, step),
    [plan, index, step]
  );
  const { summary } = plan.games[index];
  return (
    <CEEDataSourceContext value={replayCEEDataSource}>
      <ReplayRoom
        view={view}
        solo
        title="排位赛"
        onLeave={onLeave}
        center={<HeaderCounter>{view.chapter.label}</HeaderCounter>}
        stageKey={scene}
      >
        <div className="@container w-full">
          <div className="mx-auto max-w-5xl space-y-6">
            <CEERankedScoreboard series={series} />
            {scene === "result" ? (
              <CEERankedGameRecap game={summary} reveal />
            ) : (
              <>
                <div className="mx-auto max-w-2xl">
                  <SealedSwap
                    revealed={revealed}
                    sealed={<SealedCharacter note="双方猜的是同一位" />}
                    answer={<CEEAnswerCard answer={summary.answer} />}
                  />
                </div>
                <div className="grid gap-6 @4xl:grid-cols-2">
                  {boards.map((board) => (
                    <CEEGuessBoard
                      key={board.id}
                      board={board}
                      open={revealed}
                      maxAttempts={series.self.allowance}
                      markId={markId}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </ReplayRoom>
    </CEEDataSourceContext>
  );
}
