import type { CEETournamentStageView } from "@bakagame/shared";
import { isCEETournamentBracket } from "@bakagame/shared/values";
import { CEETournamentBracket } from "./CEETournamentBracket";
import { CEETournamentGroups } from "./CEETournamentGroups";
import {
  CEETournamentElimination,
  CEETournamentLeagueRounds,
  CEETournamentSwiss,
} from "./CEETournamentRounds";
import { CEETournamentTable } from "./CEETournamentTable";

/** 一个阶段的对阵：能整张画出来的是树，其余一轮一列；瑞士轮与循环赛另有积分榜。 */
export function CEETournamentStageBoard({ stage }: { stage: CEETournamentStageView }) {
  if (isCEETournamentBracket(stage)) return <CEETournamentBracket stage={stage} />;
  switch (stage.format.kind) {
    case "split":
      return <CEETournamentGroups stage={stage} />;
    case "swiss":
      return (
        <div className="space-y-8">
          <CEETournamentSwiss stage={stage} />
          {stage.table.length ? <CEETournamentTable stage={stage} /> : null}
        </div>
      );
    case "league":
      return (
        <div className="cee-league grid items-start gap-8">
          {stage.table.length ? <CEETournamentTable stage={stage} /> : null}
          <CEETournamentLeagueRounds stage={stage} />
        </div>
      );
    default:
      return <CEETournamentElimination stage={stage} />;
  }
}
