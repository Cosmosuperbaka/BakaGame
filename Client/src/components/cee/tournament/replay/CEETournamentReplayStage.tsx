import { useMemo } from "react";
import type { CEETournamentMatchLog } from "@bakagame/shared";
import { CEEDataSourceContext, tournamentCEEDataSource } from "@/components/cee/CEEDataSource";
import { HeaderCounter } from "@/components/common/room/RoomHeader";
import type { ReplayLoad } from "@/components/replay/ReplayOpening";
import { ReplayRoom } from "@/components/replay/stages/ReplayRoom";
import { tournamentReplayPath } from "@/lib/tournament/Labels";
import { matchNameText, matchViewName } from "@/lib/tournament/Locate";
import type { ReplayView } from "@/lib/replay/Timeline";
import {
  tournamentReplayFrame,
  type TournamentReplayQuestion,
} from "@/lib/replay/TournamentReplay";
import { CEETournamentCopyLink } from "../CEETournamentCopyLink";
import { CEETournamentBroadcast } from "../match/CEETournamentBroadcast";
import "../CEETournament.css";

/** 锦标赛的回放：比分板与各方的作答就是现场那一套，按步骤重新走一遍。 */
export function CEETournamentReplayStage({
  view,
  log,
  number,
  question,
  load,
  onLeave,
}: {
  view: ReplayView;
  log: CEETournamentMatchLog;
  /** 正在看第几题。 */
  number: number;
  /** 这一题的经过；还没取到时为 `null`。 */
  question: TournamentReplayQuestion | null;
  load?: ReplayLoad;
  onLeave: () => void;
}) {
  const { chapter, step, revealed } = view;
  const match = useMemo(
    () => (question ? tournamentReplayFrame(log, question, step, revealed) : null),
    [log, question, step, revealed]
  );
  // 附注写着这一题打完后的比分，开场时先不给。
  const sealed = revealed ? view : { ...view, chapter: { ...chapter, note: undefined } };
  const baseTitle = matchNameText(matchViewName(log.match));
  return (
    <CEEDataSourceContext value={tournamentCEEDataSource}>
      <ReplayRoom
        view={sealed}
        load={load}
        solo
        page
        title={log.match.practice ? `练习房 · ${baseTitle}` : baseTitle}
        actions={
          <CEETournamentCopyLink
            path={tournamentReplayPath(log.match.tournamentId, log.match.id, number)}
            label="复制这一题的链接"
          />
        }
        onLeave={onLeave}
        center={
          <HeaderCounter>
            第 {number} / {log.questions.length} 题
          </HeaderCounter>
        }
        // 揭晓不换屏：比分在原位跳，作答留在原处。
        stageKey="question"
      >
        {match ? (
          <div className="cee-frame mx-auto w-full">
            <CEETournamentBroadcast match={match} replay />
          </div>
        ) : null}
      </ReplayRoom>
    </CEEDataSourceContext>
  );
}
