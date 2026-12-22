import { useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import {
  useCEEPrivateMatchPlayer,
  type PrivateMatchPlayerView,
} from "@/hooks/UseCEEPrivateMatchPlayer";
import type { CEEPrivateQualifierView } from "@/lib/CEEPrivateQualifierView";
import { CEEPrivateMatchPause } from "./CEEPrivateMatchPause";
import { CEE_COMPARISON } from "./CEEComparison";
import { CEEPrivateDuelScoreboard } from "./CEEPrivateDuelScoreboard";
import { CEEPrivateQualifierScoreboard } from "./CEEPrivateQualifierScoreboard";

const PHASE = { before: "等待开赛", open: "比赛进行中", draining: "比赛收尾中", archive: "已归档" };
const CLUES = [
  ["gender", "性别"],
  ["year", "年份"],
  ["rating", "评分"],
  ["popularity", "热度"],
] as const;

function qualifierReadOnly(qualifier?: CEEPrivateQualifierView): string | null {
  if (!qualifier) return null;
  if (qualifier.ownStatus === "eliminated") return "已淘汰，仅可查看赛事进度。";
  if (qualifier.phase === "finished") return "比赛已结束。";
  if (qualifier.ownStatus === "waiting") return "已晋级，等待加赛结束。";
  if (qualifier.ownStatus !== "competing") return "当前无法作答。";
  return null;
}

function OfficialMatchScore({ view }: { view: PrivateMatchPlayerView | null }) {
  if (view?.qualifier) return <CEEPrivateQualifierScoreboard qualifier={view.qualifier} />;
  return view?.duel ? <CEEPrivateDuelScoreboard duel={view.duel} /> : null;
}

function mayOfficiate(view: PrivateMatchPlayerView | null): boolean {
  return Boolean(
    view &&
    view.role !== "player" &&
    view.qualifier?.phase !== "finished" &&
    view.duel?.phase !== "finished" &&
    view.matchPhase === "open" &&
    view.phase !== "guessing" &&
    !view.pause
  );
}

function ConnectionState({
  status,
  reconnect,
}: {
  status: ReturnType<typeof useCEEPrivateMatchPlayer>["status"];
  reconnect: () => void;
}) {
  return (
    <>
      {status === "connecting" && <p role="status">正在连接比赛…</p>}
      {status === "offline" && (
        <div className="space-y-2">
          <p role="status">连接已断开。重新连接后会恢复原席位和本题进度。</p>
          <Button type="button" onClick={reconnect}>
            重新连接
          </Button>
        </div>
      )}
    </>
  );
}

function GuessHistory({ history }: { history: PrivateMatchPlayerView["history"] }) {
  return (
    <>
      {history?.length ? (
        <ol aria-label="我的猜测" className="divide-y">
          {history.map(({ label, correct, feedback }, index) => (
            <li key={index} className="py-2">
              <strong>{label}</strong>
              {correct ? <span> · 正确</span> : null}
              {!correct && (
                <div className="flex flex-wrap gap-2 text-sm">
                  {CLUES.map(([key, field]) => {
                    const value = feedback[key];
                    return value && Object.hasOwn(CEE_COMPARISON, value) ? (
                      <span key={key}>
                        {field}：{value}
                      </span>
                    ) : null;
                  })}
                </div>
              )}
            </li>
          ))}
        </ol>
      ) : null}
    </>
  );
}

function MatchHeading({ view }: { view: PrivateMatchPlayerView | null }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <h2 className="font-serif text-xl font-semibold">比赛房间</h2>
      {view && <Badge variant="subtle">{PHASE[view.matchPhase]}</Badge>}
      {view?.roundNumber ? <span>第 {view.roundNumber} 题</span> : null}
    </div>
  );
}

/** Explicitly embedded by a fixed match host; no links into public CEE rooms. */
export function CEEPrivateMatchPlayer({ matchId }: { matchId: string }) {
  return <PrivateMatchPlayerConnection key={matchId} matchId={matchId} />;
}

function PrivateMatchPlayerConnection({ matchId }: { matchId: string }) {
  const { view, results, status, pending, notice, send, reconnect } =
    useCEEPrivateMatchPlayer(matchId);
  const [keyword, setKeyword] = useState("");
  const readOnly = qualifierReadOnly(view?.qualifier);
  const canGuess = Boolean(view?.canGuess && view.roundId && !readOnly && !view.pause);
  const open = () => send({ operation: "open" });
  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (canGuess && keyword.trim()) send({ operation: "search", keyword: keyword.trim() });
  };
  return (
    <Card className="space-y-4 p-5" aria-label="猜猜呗比赛房间">
      <MatchHeading view={view} />
      <ConnectionState status={status} reconnect={reconnect} />
      <OfficialMatchScore view={view} />
      {view?.pause ? <CEEPrivateMatchPause pause={view.pause} /> : null}
      {view?.role === "player" && readOnly ? <p role="status">{readOnly}</p> : null}
      {view?.role === "player" && !readOnly ? (
        <>
          <div className="flex flex-wrap gap-3 text-sm">
            {view.teamId && <span>队伍：{view.teamId}</span>}
            {view.seatId && <span>席位：{view.seatId}</span>}
            <span>已猜 {view.attempts ?? 0} 次</span>
          </div>
          {canGuess ? (
            <>
              <form onSubmit={search} className="flex flex-wrap gap-2">
                <input
                  aria-label="搜索角色"
                  placeholder="输入角色名"
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  maxLength={80}
                  className="min-w-0 flex-1 rounded-md border bg-transparent px-3 py-2"
                />
                <Button type="submit" disabled={pending || !keyword.trim()}>
                  搜角色
                </Button>
              </form>
              {results.length > 0 && (
                <ul aria-label="角色搜索结果" className="space-y-2">
                  {results.map(({ id, label }) => (
                    <li key={id} className="flex items-center justify-between gap-2">
                      <span>{label}</span>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={pending}
                        aria-label={`提交 ${label}`}
                        onClick={() => {
                          if (view.roundId)
                            send({ operation: "guess", roundId: view.roundId, characterId: id });
                        }}
                      >
                        提交
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : !view.pause ? (
            <p>
              {view.phase === "guessing" ? "本席位当前不能提交，等待其他选手。" : "等待下一题。"}
            </p>
          ) : null}
          <GuessHistory history={view.history} />
        </>
      ) : mayOfficiate(view) ? (
        <Button type="button" disabled={pending} onClick={open}>
          {view?.roundNumber ? "下一题" : "开题"}
        </Button>
      ) : null}
      {notice && <p role="status">{notice}</p>}
    </Card>
  );
}
