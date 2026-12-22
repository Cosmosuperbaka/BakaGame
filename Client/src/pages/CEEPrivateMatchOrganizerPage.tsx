import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router";

import {
  CEEPrivateMatchBroadcastOperator,
  getCEEPrivateMatchBroadcastPreviewPath,
} from "@/components/cee/CEEPrivateMatchBroadcastOperator";
import { CEEPrivateDuelRulesPanel } from "@/components/cee/CEEPrivateDuelRulesPanel";
import { CEEPrivateDuelScoreboard } from "@/components/cee/CEEPrivateDuelScoreboard";
import { CEEPrivateCompetitionModePanel } from "@/components/cee/CEEPrivateCompetitionModePanel";
import { CEEPrivateQualifierScoreboard } from "@/components/cee/CEEPrivateQualifierScoreboard";
import { CEEPrivateCaptureConfigPanel } from "@/components/cee/CEEPrivateCaptureConfigPanel";
import { CEEPrivateMatchAdjudicationPanel } from "@/components/cee/CEEPrivateMatchAdjudicationPanel";
import { CEEPrivateMatchSeriesPreflightCard } from "@/components/cee/CEEPrivateMatchSeriesPreflightCard";
import { CEEPrivateMatchPause } from "@/components/cee/CEEPrivateMatchPause";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { useCEEPrivateMatchBroadcast } from "@/hooks/UseCEEPrivateMatchBroadcast";
import { useCEEPrivateMatchOrganizer } from "@/hooks/UseCEEPrivateMatchOrganizer";

const statusLabel = { waiting: "等待开题", guessing: "作答中", settled: "本题已结算" };
const scheduleLabel = {
  before: "等待开赛",
  open: "赛事进行中",
  draining: "赛程收尾",
  archive: "已归档",
};

function PublishAnswer({
  matchId,
  settled,
  roundNumber,
}: {
  matchId: string;
  settled: boolean;
  roundNumber: number;
}) {
  const snapshot = useCEEPrivateMatchBroadcast(matchId);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const request = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      request.current?.abort();
    };
  }, []);
  const revision = snapshot?.revision;
  const canRelease =
    settled &&
    snapshot?.phase === "open" &&
    snapshot.revealableQuestionNumber === roundNumber &&
    !snapshot.releasedQuestion &&
    Number.isSafeInteger(revision) &&
    (revision ?? 0) > 0;

  const publish = async () => {
    if (!canRelease || revision === undefined || request.current) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    request.current = controller;
    setPending(true);
    setMessage("");
    try {
      const response = await fetch(
        `/api/cee/private-matches/${encodeURIComponent(matchId)}/broadcast-release`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ expectedRevision: revision }),
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        }
      );
      if (!controller.signal.aborted) {
        setMessage(
          response.status === 204
            ? "本题答案已发布到转播画面。"
            : "未能发布，请等待状态更新后重试。"
        );
      }
    } catch {
      if (mounted.current) setMessage("未能发布，请稍后重试。");
    } finally {
      clearTimeout(timeout);
      if (mounted.current) setPending(false);
      request.current = null;
    }
  };

  return (
    <section aria-label="答案发布" className="space-y-2">
      <Button
        variant="outline"
        disabled={!canRelease}
        loading={pending}
        onClick={() => void publish()}
      >
        发布本题答案
      </Button>
      {settled && snapshot?.releasedQuestion?.number === roundNumber ? (
        <p>本题答案已发布。</p>
      ) : null}
      {message ? (
        <p role="status" className="text-sm text-muted-foreground">
          {message}
        </p>
      ) : null}
    </section>
  );
}

function OrganizerView({ matchId }: { matchId: string }) {
  const [attempt, setAttempt] = useState(0);
  return (
    <OrganizerConnection
      key={attempt}
      matchId={matchId}
      retry={() => setAttempt((value) => value + 1)}
    />
  );
}

function OrganizerConnection({ matchId, retry }: { matchId: string; retry: () => void }) {
  const { view, open, resume } = useCEEPrivateMatchOrganizer(matchId, 0);
  const [rulesBlockStart, setRulesBlockStart] = useState(false);
  const [modeBlocksStart, setModeBlocksStart] = useState(false);
  const [adjudicationBlocksStart, setAdjudicationBlocksStart] = useState(false);
  if (view.kind !== "ready") {
    return (
      <main className="mx-auto w-full max-w-3xl p-6">
        <p role="status">
          {view.kind === "loading"
            ? "正在连接比赛房间…"
            : view.unknownOutcome
              ? "上一次操作结果未能确认，请重新连接查看服务器记录。"
              : "无法打开此比赛房间。"}
        </p>
        {view.kind === "unavailable" ? (
          <Button variant="outline" onClick={retry}>
            重新连接
          </Button>
        ) : null}
      </main>
    );
  }
  const { room, opening, denied, resuming, resumeDenied } = view;
  const canOpen =
    room.matchPhase === "open" &&
    room.phase !== "guessing" &&
    !room.pause &&
    room.duel?.phase !== "finished" &&
    room.qualifier?.phase !== "finished" &&
    !modeBlocksStart &&
    !adjudicationBlocksStart &&
    !rulesBlockStart;
  const previewPath = getCEEPrivateMatchBroadcastPreviewPath(matchId);

  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 p-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle as="h1">赛事控制台</CardTitle>
            <Badge variant="subtle">{scheduleLabel[room.matchPhase]}</Badge>
          </div>
          <CardDescription>主办方专用。开始本题后，答案由服务器选择。</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <p role="status">
            {room.roundNumber > 0 ? `第 ${room.roundNumber} 题 · ` : ""}
            {statusLabel[room.phase]}
          </p>
          {room.pause ? (
            <CEEPrivateMatchPause
              pause={room.pause}
              resume={resume}
              pending={resuming}
              denied={resumeDenied}
            />
          ) : null}
          <Button disabled={!canOpen} loading={opening} onClick={open}>
            开始本题
          </Button>
          {denied ? <p role="status">未能开始本题，请等待状态更新后重试。</p> : null}
          <CEEPrivateMatchAdjudicationPanel
            matchId={matchId}
            roundId={room.roundId}
            roundNumber={room.roundNumber}
            settled={room.phase === "settled" && room.matchPhase === "open" && !room.pause}
            opening={opening}
            onBlocked={setAdjudicationBlocksStart}
            legacyPublish={
              <PublishAnswer
                key={room.roundNumber}
                matchId={matchId}
                settled={room.phase === "settled" && room.matchPhase === "open"}
                roundNumber={room.roundNumber}
              />
            }
          />
        </CardContent>
      </Card>
      <CEEPrivateMatchSeriesPreflightCard matchId={matchId} />

      <CEEPrivateCaptureConfigPanel
        matchId={matchId}
        locked={
          opening ||
          room.phase === "guessing" ||
          room.matchPhase === "archive" ||
          Boolean(room.pause)
        }
      />
      <CEEPrivateCompetitionModePanel
        matchId={matchId}
        locked={room.roundNumber > 0 || room.matchPhase === "archive"}
        starting={opening}
        onBlocked={setModeBlocksStart}
      />
      {room.qualifier ? <CEEPrivateQualifierScoreboard qualifier={room.qualifier} /> : null}
      {!room.qualifier && room.duel ? <CEEPrivateDuelScoreboard duel={room.duel} /> : null}
      {!room.qualifier && room.duel ? (
        <CEEPrivateDuelRulesPanel
          matchId={matchId}
          locked={room.roundNumber > 0 || room.matchPhase === "archive"}
          starting={opening}
          onBlocked={setRulesBlockStart}
        />
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle as="h2">私密转播预览</CardTitle>
          <CardDescription>预览只显示允许公开的线索和已发布的答案。</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {previewPath ? (
            <Button asChild variant="outline">
              <a href={previewPath} target="_blank" rel="noopener noreferrer">
                打开转播预览
              </a>
            </Button>
          ) : null}
          <CEEPrivateMatchBroadcastOperator enabled matchId={matchId} />
        </CardContent>
      </Card>
    </main>
  );
}

export default function CEEPrivateMatchOrganizerPage() {
  const { matchId } = useParams();
  if (!matchId || !getCEEPrivateMatchBroadcastPreviewPath(matchId)) {
    return <p role="status">无法打开此比赛房间。</p>;
  }
  return <OrganizerView key={matchId} matchId={matchId} />;
}
