import type { CEEPrivateMatchBroadcastView } from "@/hooks/UseCEEPrivateMatchBroadcast";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { useCEEPrivateMatchBroadcast } from "@/hooks/UseCEEPrivateMatchBroadcast";

import { CEE_COMPARISON } from "./CEEComparison";

const PUBLIC_CLUES = [
  ["gender", "性别"],
  ["year", "年份"],
  ["rating", "评分"],
  ["popularity", "热度"],
] as const;

const PHASE = { before: "等待开赛", open: "比赛进行中", draining: "收尾中", archive: "已归档" };

/** Only accepts the audience projection; the isolated session supplies its current server cursor. */
export function CEEPrivateMatchBroadcast({
  cursor,
  snapshot,
}: {
  cursor: Pick<CEEPrivateMatchBroadcastView, "matchId" | "revision"> | null;
  snapshot: CEEPrivateMatchBroadcastView | null;
}) {
  if (
    !cursor ||
    !snapshot ||
    snapshot.matchId !== cursor.matchId ||
    snapshot.revision !== cursor.revision
  ) {
    return null;
  }

  return (
    <Card className="w-full space-y-3 px-6 py-4" role="region" aria-label="赛事直播">
      {snapshot.pause ? (
        <aside aria-label="比赛暂停状态" className="space-y-1 rounded-md border bg-muted px-4 py-3">
          <Badge variant="secondary">
            {snapshot.pause.state === "resuming" ? "即将恢复" : "比赛暂停"}
          </Badge>
          {snapshot.pause.missingCount > 0 ? (
            <p className="text-sm">
              {snapshot.pause.missingLabels?.join("、") || `${snapshot.pause.missingCount} 个连接`}
              掉线，等待重连。
            </p>
          ) : null}
          {snapshot.pause.remainingMs !== null ? (
            <p className="text-sm tabular-nums">
              本题剩余 {Math.ceil(snapshot.pause.remainingMs / 1000)} 秒，计时已冻结。
            </p>
          ) : null}
        </aside>
      ) : (
        <Badge variant="subtle">{PHASE[snapshot.phase]}</Badge>
      )}
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-4 text-center">
        {snapshot.scores.map(({ label, score, matchPoint }, index) => (
          <li key={index}>
            <div className="truncate font-serif font-semibold">{label}</div>
            <div className="text-4xl font-semibold tabular-nums">{score}</div>
            {matchPoint ? <Badge variant="secondary">赛点</Badge> : null}
          </li>
        ))}
      </ul>
      {snapshot.liveGuesses?.length ? (
        <section aria-label="公开作答" className="border-t pt-3">
          <h2 className="mb-2 font-serif text-lg font-semibold">公开作答</h2>
          <ol className="divide-y">
            {snapshot.liveGuesses.map((guess, index) => (
              <li
                key={index}
                className="grid grid-cols-[minmax(7rem,1fr)_3fr] items-start gap-3 py-2"
              >
                <span className="font-semibold">{guess.entrantLabel}</span>
                {guess.kind === "complete" ? (
                  <span className="text-muted-foreground">已完成作答</span>
                ) : (
                  <div className="space-y-1">
                    <p>{guess.characterLabel}</p>
                    <div className="flex flex-wrap gap-1">
                      {PUBLIC_CLUES.map(([key, title]) => {
                        const value = guess.feedback?.[key];
                        return value ? (
                          <Badge key={key} variant="subtle">
                            {title}：{CEE_COMPARISON[value].label}
                          </Badge>
                        ) : null;
                      })}
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
      {snapshot.releasedQuestion && !snapshot.pause ? (
        <p className="text-center text-sm text-muted-foreground">
          第 {snapshot.releasedQuestion.number} 题答案：{snapshot.releasedQuestion.answerLabel}
        </p>
      ) : null}
    </Card>
  );
}

/** Opt-in OBS source; no shared game UI or admin fallbacks on a denied readout. */
export function CEEPrivateMatchBroadcastSource({
  matchId,
  access = "owner",
}: {
  matchId: string | null;
  access?: "owner" | "capture";
}) {
  const snapshot = useCEEPrivateMatchBroadcast(matchId, undefined, access);
  return <CEEPrivateMatchBroadcast cursor={snapshot} snapshot={snapshot} />;
}
