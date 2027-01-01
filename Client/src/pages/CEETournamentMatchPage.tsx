import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { FlaskConical, LogIn, Medal } from "lucide-react";
import { useParams, useSearchParams } from "react-router";
import { CEETournamentWriteContext } from "@/hooks/UseCEETournamentAction";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { CEEDataSourceContext, tournamentCEEDataSource } from "@/components/cee/CEEDataSource";
import { CEETournamentBroadcast } from "@/components/cee/tournament/match/CEETournamentBroadcast";
import { CEETournamentDesk } from "@/components/cee/tournament/match/CEETournamentDesk";
import { CEETournamentMatchChat } from "@/components/cee/tournament/match/CEETournamentMatchChat";
import { CEETournamentPlay } from "@/components/cee/tournament/match/CEETournamentPlay";
import { CEETournamentPracticePanel } from "@/components/cee/tournament/match/CEETournamentPracticePanel";
import {
  CEETournamentEmpty,
  CEETournamentShell,
} from "@/components/cee/tournament/CEETournamentShell";
import { CEETournamentSync } from "@/components/cee/tournament/CEETournamentSync";
import { useCEETournamentMatch } from "@/components/cee/tournament/UseCEETournamentSync";
import { useCEESecureScreen } from "@/components/cee/UseCEESecureScreen";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DotSeparated } from "@/components/ui/DotSeparated";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import { fadeSwap } from "@/lib/motion/NamedMoves";
import { parseDirectorGuessView, type DirectorGuessView } from "@/lib/tournament/CompactGuesses";
import { TOURNAMENT_DUTY_TEXT, tournamentMatchPath, tournamentPath } from "@/lib/tournament/Labels";
import { hasPlayerView, type LiveLoss } from "@/lib/tournament/Live";
import { matchNameText, matchViewName } from "@/lib/tournament/Locate";
import { practiceSourceName } from "@/lib/tournament/Practice";
import { formatMatchTime } from "@/lib/tournament/Time";
import { useAccountStore } from "@/stores/UseAccountStore";
import { useCEEStore } from "@/stores/UseCEEStore";

/** 同一场对局按身份给不同的正文：选手作答，裁判、导播与管理员在比分下面多一块操作台，其余人只看。 */
function MatchBody({
  match,
  loss,
  guessView,
  onGuessViewChange,
}: {
  match: CEETournamentMatchView;
  loss: LiveLoss | null;
  guessView: DirectorGuessView;
  onGuessViewChange: (next: DirectorGuessView) => void;
}) {
  const directorOnly =
    Boolean(match.practice?.actions.switchRole) &&
    !match.duties.includes("referee") &&
    match.duties.includes("director");
  const directing =
    match.seatId === null &&
    (directorOnly || match.duties.includes("director") || match.crew !== null);
  const body = hasPlayerView(match) ? (
    <CEETournamentPlay match={match} loss={loss} />
  ) : match.seatId !== null ? (
    <div className="space-y-4">
      <CEETournamentEmpty icon={Medal} className="min-h-0">
        你的名次已定，剩下几方正在加赛。
      </CEETournamentEmpty>
      <CEETournamentBroadcast match={match} loss={loss} />
    </div>
  ) : (
    <CEETournamentBroadcast
      match={match}
      loss={loss}
      guessView={directing ? guessView : "classic"}
      desk={
        match.duties.length || match.staffRole ? (
          <CEETournamentDesk
            match={match}
            directorOnly={directorOnly}
            guessView={directing ? guessView : undefined}
            onGuessViewChange={directing ? onGuessViewChange : undefined}
          />
        ) : undefined
      }
    />
  );
  const chat = <CEETournamentMatchChat match={match} />;
  if (!match.practice)
    return (
      <div className="space-y-4">
        {body}
        {chat}
      </div>
    );
  return (
    <div className="space-y-4">
      <CEETournamentPracticePanel match={match} />
      {body}
      {chat}
    </div>
  );
}

function MatchBadge({ match }: { match: CEETournamentMatchView | null }) {
  if (!match) return null;
  const directorOnly =
    Boolean(match.practice?.actions.switchRole) &&
    !match.duties.includes("referee") &&
    match.duties.includes("director");
  const dutyText =
    match.staffRole === "standby"
      ? "监看中"
      : directorOnly
        ? "仅导播"
        : match.duties.map((duty) => TOURNAMENT_DUTY_TEXT[duty]).join("、");
  const dutyBadge =
    match.duties.length || match.staffRole ? (
      <Badge variant="subtle" className="shrink-0 font-ui max-sm:hidden">
        <AnimatePresence initial={false} mode="wait">
          <motion.span
            key={dutyText}
            variants={fadeSwap}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            {dutyText}
          </motion.span>
        </AnimatePresence>
      </Badge>
    ) : null;
  if (!match.practice) return dutyBadge;
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      <Badge variant="restricted" className="shrink-0 font-ui">
        <FlaskConical aria-hidden="true" className="size-3" />
        训练房
      </Badge>
      {dutyBadge}
    </span>
  );
}

/** 没登录打开训练房或仅成员场次链接时提示先登录。 */
function LoginGate({
  explicit,
  back,
}: {
  /** 服务端明确返回 LOGIN_REQUIRED；否则是未登录访客遇到 MATCH_NOT_FOUND。 */
  explicit: boolean;
  back: { label: string; to: string };
}) {
  const navigate = usePageNavigate();
  return (
    <CEETournamentEmpty
      icon={LogIn}
      action={
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button onClick={() => useCEEStore.getState().promptLogin()}>登录</Button>
          <Button variant="outline" onClick={() => void navigate(back.to, { replace: true })}>
            {back.label}
          </Button>
        </div>
      }
    >
      {explicit
        ? "请先登录后再进入训练房。"
        : "找不到这场对局，或者需要先登录才能查看。如果是训练房链接，请先登录。"}
    </CEETournamentEmpty>
  );
}

function matchMetaItems(match: CEETournamentMatchView, title: string, practiceTag: string | null) {
  if (match.practice)
    return [
      "不计入赛事",
      match.tournamentTitle,
      ...(practiceTag
        ? [
            <Badge key="stage" variant="muted" size="xs">
              {practiceTag}
            </Badge>,
          ]
        : []),
      `由 ${match.practice.createdBy} 创建`,
    ];
  const stage = match.stageName && !title.includes(match.stageName) ? [match.stageName] : [];
  const exhibition = match.exhibition ? ["表演赛"] : [];
  return [match.tournamentTitle, ...stage, ...exhibition, formatMatchTime(match.startAt)];
}

/** 一场对局：选手、裁判、导播与管理员从这里进场。 */
export default function CEETournamentMatchPage() {
  const { tournamentId = "", matchId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const guessView = parseDirectorGuessView(params.get("view"));
  const setGuessView = (next: DirectorGuessView) => {
    setParams(
      (current) => {
        const updated = new URLSearchParams(current);
        if (next === "classic") updated.delete("view");
        else updated.set("view", next);
        return updated;
      },
      { replace: true }
    );
  };
  const accountStatus = useAccountStore((store) => store.status);
  const {
    view: match,
    loss,
    live,
    error,
    gone,
    retry,
  } = useCEETournamentMatch(tournamentId, matchId);
  const [knownPractice, setKnownPractice] = useState<string | null>(null);
  if (match?.practice && knownPractice !== match.id) setKnownPractice(match.id);
  // 一题已经开打才保护。暂停、恢复读秒、局间和断线保留的旧题都不是正在进行的作答；训练房不保护。
  useCEESecureScreen(
    Boolean(
      live &&
      match &&
      !match.practice &&
      hasPlayerView(match) &&
      !match.clientIssue &&
      !match.result &&
      (match.phase === "open" || match.phase === "draining") &&
      !match.pause &&
      !match.board.betweenGames &&
      match.board.phase !== "finished" &&
      match.question?.phase === "guessing"
    )
  );
  const wasPractice = knownPractice === matchId;
  const practiceName = match?.practice && practiceSourceName(match.practice.source, match.stages);
  const title = practiceName?.title ?? (match ? matchNameText(matchViewName(match)) : "对局");
  const back = { label: "返回赛事", to: tournamentPath(tournamentId, "bracket") };
  const needsLogin =
    error?.code === "LOGIN_REQUIRED" ||
    (gone && error?.code === "MATCH_NOT_FOUND" && accountStatus === "guest");
  const goneText = wasPractice ? "这间训练房已经关闭或过期。" : "这场对局已经被主办方撤掉。";
  const page = (
    <CEETournamentShell
      path={tournamentMatchPath(tournamentId, matchId)}
      title={title}
      badge={<MatchBadge match={match} />}
      back={back}
      meta={
        match ? (
          <span>
            <DotSeparated
              itemClassName="whitespace-nowrap"
              items={matchMetaItems(match, title, practiceName?.tag ?? null)}
            />
          </span>
        ) : null
      }
      stale={match !== null && !live}
      failure={error}
      onRetry={retry}
    >
      {match ? (
        <CEEDataSourceContext.Provider value={tournamentCEEDataSource}>
          <MatchBody
            match={match}
            loss={loss}
            guessView={guessView}
            onGuessViewChange={setGuessView}
          />
        </CEEDataSourceContext.Provider>
      ) : needsLogin ? (
        <LoginGate explicit={error?.code === "LOGIN_REQUIRED"} back={back} />
      ) : (
        <CEETournamentSync
          error={error}
          gone={gone}
          goneText={goneText}
          connectingText="正在进入对局"
          back={back}
          onRetry={retry}
        />
      )}
    </CEETournamentShell>
  );
  return (
    <CEETournamentWriteContext.Provider value={{ tournamentId, matchId }}>
      {page}
    </CEETournamentWriteContext.Provider>
  );
}
