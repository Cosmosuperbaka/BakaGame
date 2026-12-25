import type { CEEScoreDetail } from "@bakagame/shared";
import { ScoreTable, type ScoreTableColumn } from "@/components/common/room/ScoreTable";

/** 旧的对局记录只有得分，没有拆解与名次。 */
export type CEEScoreLine = Pick<CEEScoreDetail, "playerId" | "playerName" | "score"> &
  Partial<CEEScoreDetail>;

const CEE_SCORE_COLUMNS: ScoreTableColumn[] = [
  { key: "rank", header: "名次" },
  { key: "score", header: "得分", signed: true, tone: "strong" },
];

/** 猜中者按名次在前；同名次、没有名次的（未猜中、作品命中、出题人）保持服务端给的顺序。 */
const byRank = (score: CEEScoreLine) => score.rank ?? Number.MAX_SAFE_INTEGER;

/** 结算得分表：按名次排列、自末行往上揭示；得分明细作名字下方的次行，窄屏不逐字换行。 */
export function CEEScoreTable({
  scores,
  solvers,
}: {
  scores: readonly CEEScoreLine[];
  /** 本局猜中的人；命中作品只拿 partial 分，不算猜中，因此由猜测得出而不看得分明细。 */
  solvers: ReadonlySet<string>;
}) {
  return (
    <ScoreTable
      title="本局得分"
      columns={CEE_SCORE_COLUMNS}
      ranked
      rows={[...scores]
        .sort((left, right) => byRank(left) - byRank(right))
        .map((score) => ({
          key: score.playerId,
          name: score.playerName,
          detail:
            score.base === undefined
              ? undefined
              : [
                  ...(score.reason ? [score.reason] : []),
                  `基础 ${score.base}`,
                  `首猜 ${score.firstGuess}`,
                  `快速 ${score.quickGuess}`,
                  `作品 ${score.partial}`,
                  `出题 ${score.setter}`,
                ],
          cells: { rank: score.rank ?? "—", score: score.score },
          rollFrom: { score: 0 },
          contributor: solvers.has(score.playerId),
        }))}
    />
  );
}
