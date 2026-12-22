import { CEEPrivateCorrectMark } from "./CEEPrivateCorrectMark";
import { CEEPrivateDuelBroadcastBoard } from "./CEEPrivateDuelBroadcastBoard";
import { CEEPrivateDuelSeriesScore } from "./CEEPrivateDuelSeriesScore";
import { CEEPrivateGuessClues } from "./CEEPrivateGuessClues";
import type { CEEPrivateMatchBroadcastView } from "@/hooks/UseCEEPrivateMatchBroadcast";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { useCEEPrivateMatchBroadcast } from "@/hooks/UseCEEPrivateMatchBroadcast";

import { Radio } from "lucide-react";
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
    <Card
      className="mx-auto my-4 w-[calc(100%-2rem)] max-w-5xl space-y-6 p-5 md:my-10 md:p-9"
      role="region"
      aria-label="赛事直播"
    >
      <header className="flex items-center justify-between gap-3 border-b pb-4">
        <div>
          <p className="text-xs font-medium tracking-widest text-muted-foreground">
            那个游戏 · 锦标赛
          </p>
          <h1 className="mt-1 font-serif text-2xl font-semibold">赛事实况</h1>
        </div>
        <Radio aria-hidden="true" className="size-5 text-muted-foreground" />
      </header>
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
      {snapshot.duelBoard ? (
        <CEEPrivateDuelBroadcastBoard
          key={snapshot.matchId}
          snapshot={snapshot}
          board={snapshot.duelBoard}
        />
      ) : (
        <>
          <CEEPrivateDuelSeriesScore
            series={snapshot.duelSeries}
            teams={snapshot.scores.map((side) => side.label)}
          />
          <ul className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-2 rounded-md border bg-muted/40 p-4 text-center">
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
                    <div role="group" aria-label="参赛者" className="min-w-0">
                      <strong className="block break-words">
                        {guess.teamLabel ?? guess.entrantLabel}
                      </strong>
                      {guess.teamLabel ? (
                        <span className="block break-words text-sm text-muted-foreground">
                          {guess.entrantLabel}
                        </span>
                      ) : null}
                    </div>
                    {guess.kind === "complete" ? (
                      <CEEPrivateCorrectMark />
                    ) : (
                      <div className="flex min-w-0 flex-wrap items-center gap-3">
                        <strong className="min-w-20 text-sm">{guess.characterLabel}</strong>
                        <CEEPrivateGuessClues row={guess} />
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
        </>
      )}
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
