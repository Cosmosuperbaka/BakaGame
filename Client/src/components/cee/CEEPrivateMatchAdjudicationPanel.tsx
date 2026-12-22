import { useEffect, type ReactNode } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  useCEEPrivateMatchAdjudication,
  type CEEPrivateAdjudicationKind,
} from "@/hooks/UseCEEPrivateMatchAdjudication";

interface Props {
  readonly matchId: string;
  readonly roundId: string | null;
  readonly roundNumber: number;
  readonly settled: boolean;
  readonly opening: boolean;
  readonly legacyPublish: ReactNode;
  readonly onBlocked: (blocked: boolean) => void;
}

const deniedNotice = "未能裁决。请等待服务器状态更新后重试。";
const unknownNotice = "操作结果尚未确认。请核对并重试原操作，不要新建操作。";

function actionStatus(
  outcome: ReturnType<typeof useCEEPrivateMatchAdjudication>["outcome"],
  matchingRound: boolean,
  kind: CEEPrivateAdjudicationKind | undefined
): string | undefined {
  if (outcome === "unknown") return unknownNotice;
  if (!matchingRound) return undefined;
  if (outcome === "denied") return deniedNotice;
  if (outcome === "success") {
    if (kind === "bp-reset") return "作品 BP 已重置。";
    if (kind === "answer-publish") return "本题答案已发布到转播画面。";
    return "本题裁决已确认。";
  }
  return undefined;
}

/** Owner-only UI mounted by the authorized fixed room. The server controls every mutation. */
export function CEEPrivateMatchAdjudicationPanel({
  matchId,
  roundId,
  roundNumber,
  settled,
  opening,
  legacyPublish,
  onBlocked,
}: Props) {
  const {
    status,
    cursor,
    pending,
    busy,
    outcome,
    outcomeKind,
    outcomeRoundId,
    submit,
    retry,
    refresh,
  } = useCEEPrivateMatchAdjudication(matchId);
  const blocked = busy || pending !== null;
  useEffect(() => {
    onBlocked(blocked);
    return () => onBlocked(false);
  }, [blocked, onBlocked]);

  const matchingRound = settled && roundId !== null && cursor?.roundId === roundId;
  const enabled = status === "ready" && matchingRound && !blocked && !opening;
  const notice = actionStatus(outcome, matchingRound && outcomeRoundId === roundId, outcomeKind);
  if (status === "unsupported" && !pending) return legacyPublish;

  return (
    <section aria-label="赛事裁决" className="space-y-2 rounded-md border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-serif font-semibold">赛事裁决</h2>
        {matchingRound && cursor ? (
          <Badge variant="subtle">
            第 {roundNumber} 题 · 作品 BP 版本 {cursor.bpResetEpoch}
          </Badge>
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground">
        {status === "loading"
          ? "正在读取官方裁决状态…"
          : matchingRound
            ? "此处只操作已结算的当前题。发布后，答案才会出现在转播画面。"
            : "等待当前题全场结算并同步。"}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={!enabled || cursor?.canReset !== true}
          loading={busy && pending?.kind === "bp-reset"}
          onClick={() => void submit("bp-reset")}
        >
          重置作品 BP
        </Button>
        <Button
          variant="outline"
          disabled={!enabled || cursor?.canReveal !== true}
          loading={busy && pending?.kind === "answer-publish"}
          onClick={() => void submit("answer-publish")}
        >
          发布本题答案
        </Button>
      </div>
      {notice ? (
        <p role="status" className="text-sm">
          {notice}
        </p>
      ) : null}
      {pending && !busy ? (
        <Button variant="secondary" size="sm" onClick={() => void retry()}>
          核对并重试原操作
        </Button>
      ) : null}
      {status === "unavailable" && !pending ? (
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void refresh()}>
          重新读取裁决状态
        </Button>
      ) : null}
    </section>
  );
}
