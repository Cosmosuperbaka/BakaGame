import type { CEESettings, CEEPrivateState } from "@bakagame/shared";
import { ValueChip } from "./CEEFeedbackTable";
import { CEE_FIELD_LABEL } from "./CEEComparison";

const fields = [
  ["gender", "gender"],
  ["year", "latestAppearance"],
  ["rating", "rating"],
  ["popularity", "popularity"],
] as const;

/** 本局接收的比赛侧栏只包含服务端判定与公开角色名；不补全旧反馈或请求角色图片。 */
export function CEECompetitionFeedback({
  clues,
  guesses,
  showRound,
  emptyText = "暂无猜测",
}: {
  clues: NonNullable<CEESettings["competitionClues"]>;
  guesses: NonNullable<CEEPrivateState["competitionGuesses"]>;
  showRound: boolean;
  emptyText?: string;
}) {
  const columns = fields.filter(([key]) => clues[key]);
  return (
    <section aria-label="比赛猜测记录" className="min-w-0 space-y-2">
      {columns.length === 0 && (
        <p className="text-sm text-muted-foreground">本局已关闭全部比较线索。</p>
      )}
      {guesses.length === 0 ? (
        <p className="text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">比赛猜测记录</caption>
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                {showRound && (
                  <th scope="col" className="p-2 whitespace-nowrap">
                    轮次
                  </th>
                )}
                <th scope="col" className="p-2 whitespace-nowrap">
                  猜测
                </th>
                {columns.map(([, field]) => (
                  <th key={field} scope="col" className="p-2 whitespace-nowrap">
                    {CEE_FIELD_LABEL[field]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {guesses.map((guess) => (
                <tr key={guess.id} className="border-b">
                  {showRound && <td className="p-2">{guess.syncRound ?? "—"}</td>}
                  <th scope="row" className="p-2 font-normal">
                    {guess.character.nameCn || guess.character.name}
                    <span className="block text-xs text-muted-foreground">{guess.playerName}</span>
                    {guess.correct && <span className="block text-xs text-success">猜中</span>}
                  </th>
                  {columns.map(([, field]) => {
                    const data = guess.feedback[field];
                    return (
                      <td key={field} className="p-2">
                        {data ? <ValueChip field={field} data={data} /> : "未知"}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
