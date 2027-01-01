import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { FlaskConical, LogIn, X } from "lucide-react";
import { Navigate, useParams, useSearchParams } from "react-router";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { CEEDataSourceContext, tournamentCEEDataSource } from "@/components/cee/CEEDataSource";
import {
  CEETournamentAnswerStrip,
  CEETournamentXrayOff,
} from "@/components/cee/tournament/match/CEETournamentAnswer";
import { CEETournamentCompactGuesses } from "@/components/cee/tournament/match/CEETournamentCompactGuesses";
import { CEETournamentGuessTable } from "@/components/cee/tournament/match/CEETournamentGuesses";
import { CEETournamentMatchRules } from "@/components/cee/tournament/match/CEETournamentMatchNotes";
import { CEETournamentScoreboard } from "@/components/cee/tournament/match/CEETournamentScoreboard";
import { CEETournamentStandby } from "@/components/cee/tournament/match/CEETournamentStandby";
import { CEETournamentEmpty } from "@/components/cee/tournament/CEETournamentShell";
import { CEETournamentStaleNotice } from "@/components/cee/tournament/CEETournamentStaleNotice";
import { CEETournamentSync } from "@/components/cee/tournament/CEETournamentSync";
import { useCEETournamentMatch } from "@/components/cee/tournament/UseCEETournamentSync";
import { Seo } from "@/components/common/Seo";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Switch } from "@/components/ui/Switch";
import { CEETournamentWriteContext, useCEETournamentAction } from "@/hooks/UseCEETournamentAction";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import { useScrollFade } from "@/hooks/UseScrollFade";
import { fadeSwap } from "@/lib/motion/NamedMoves";
import {
  DIRECTOR_GUESS_VIEW_OPTIONS,
  nextDirectorGuessView,
  parseDirectorGuessView,
  type DirectorGuessView,
} from "@/lib/tournament/CompactGuesses";
import { tournamentMatchPath, tournamentPath, tournamentScreenPath } from "@/lib/tournament/Labels";
import { hasPlayerView, type LiveLoss } from "@/lib/tournament/Live";
import { matchNameText } from "@/lib/tournament/Locate";
import { practiceSourceName } from "@/lib/tournament/Practice";
import { useAccountStore } from "@/stores/UseAccountStore";
import { useCEEStore } from "@/stores/UseCEEStore";
import "@/components/cee/tournament/CEETournamentLive.css";

/** 鼠标停下这么久就把操作收起来：投出去的画面里不留按钮。 */
const IDLE_MS = 2500;

function usePointerIdle(): boolean {
  const [idle, setIdle] = useState(true);
  useEffect(() => {
    let timer: number | undefined;
    const wake = () => {
      setIdle(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setIdle(true), IDLE_MS);
    };
    window.addEventListener("pointermove", wake);
    window.addEventListener("pointerdown", wake);
    return () => {
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("pointerdown", wake);
      window.clearTimeout(timer);
    };
  }, []);
  return idle;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || /^(TEXTAREA|SELECT)$/.test(target.tagName)) return true;
  if (target instanceof HTMLInputElement) return !/^(radio|checkbox|button)$/.test(target.type);
  return false;
}

/** 移动鼠标或轻触画面唤醒操作。按 X 键开关 X 光，按 V 键切换视角。 */
function Controls({
  match,
  live,
  viewMode,
  onViewModeChange,
  onExit,
}: {
  match: CEETournamentMatchView | null;
  live: boolean;
  viewMode: DirectorGuessView;
  onViewModeChange: (next: DirectorGuessView) => void;
  onExit: () => void;
}) {
  const { run, busy } = useCEETournamentAction();
  const idle = usePointerIdle();
  const xray = match?.xray ?? false;
  const able = match?.actions.xray ?? false;
  const canToggle = able && live && !busy;
  const canSwitchView = match !== null;
  const toggle = () => {
    if (canToggle) void run("cee.tournament.xray", { on: !xray });
  };
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (isTypingTarget(event.target)) return;
    const key = event.key.toLowerCase();
    if (key === "x") toggle();
    else if (key === "v" && canSwitchView) onViewModeChange(nextDirectorGuessView(viewMode));
  });
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div data-idle={idle || undefined} className="cee-screen-controls flex-wrap">
      {canSwitchView ? (
        <SegmentedControl
          aria-label="猜测视角"
          value={viewMode}
          options={DIRECTOR_GUESS_VIEW_OPTIONS}
          onValueChange={onViewModeChange}
        />
      ) : null}
      {able ? (
        <label className="flex cursor-pointer items-center gap-2 px-2 text-sm">
          <Switch checked={xray} disabled={!canToggle} onCheckedChange={toggle} />X 光（按 X 键）
        </label>
      ) : null}
      <Button variant="ghost" size="sm" onClick={onExit}>
        <X aria-hidden="true" />
        退出直播画面
      </Button>
    </div>
  );
}

/** 一栏占满剩下的高度，最新的在最上面；放不下的在底边淡出，整屏不滚动。 */
function Column({ label, children }: { label: string; children: ReactNode }) {
  const [, ref] = useScrollFade<HTMLDivElement>("y");
  return (
    <section aria-label={label} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div ref={ref} className="scrollbar-hidden scroll-fade-y min-h-0 flex-1 overflow-y-auto">
        {children}
      </div>
    </section>
  );
}

/** 一对一左右各一张表，表头写着是谁的；混战混在一张表里。 */
function GuessColumns({ match: { entrants }, match }: { match: CEETournamentMatchView }) {
  return (
    <>
      {entrants.length === 2 ? (
        entrants.map(({ id, name }) => (
          <Column key={id} label={`${name}的作答`}>
            <CEETournamentGuessTable match={match} entrantId={id} screen emptyText="还没有猜" />
          </Column>
        ))
      ) : (
        <Column label="各方的作答">
          <CEETournamentGuessTable match={match} screen />
        </Column>
      )}
    </>
  );
}

/** 还没有作答可看时放大题号与各方的时间、次数，有人猜了再换成作答表或竖排精简列。 */
function Guesses({
  match,
  viewMode,
}: {
  match: CEETournamentMatchView;
  viewMode: DirectorGuessView;
}) {
  const { question } = match;
  if (!question) return null;
  const { hidden, phase, guesses } = question;
  const standby = hidden || (phase === "guessing" && !guesses.length);
  return (
    <AnimatePresence initial={false} mode="wait">
      <motion.div
        key={standby ? "standby" : viewMode}
        variants={fadeSwap}
        initial="initial"
        animate="animate"
        exit="exit"
        className="cee-screen-guesses flex min-h-0 flex-1 gap-5"
      >
        {standby ? (
          <CEETournamentStandby match={match} note={hidden ? "这一题结束后公开作答" : undefined} />
        ) : viewMode === "classic" ? (
          <GuessColumns match={match} />
        ) : (
          <CEETournamentCompactGuesses match={match} mode={viewMode} screen />
        )}
      </motion.div>
    </AnimatePresence>
  );
}

function Screen({
  match,
  loss,
  viewMode,
}: {
  match: CEETournamentMatchView;
  loss: LiveLoss | null;
  viewMode: DirectorGuessView;
}) {
  const { question, entrants, result } = match;
  const board = <CEETournamentScoreboard match={match} size="screen" loss={loss} />;
  const opening = !question && !result;
  // 第一题之前没有作答可看，写这场怎么打。
  const play = opening ? (
    <div className="cee-screen-rules">
      <CEETournamentMatchRules match={match} />
    </div>
  ) : (
    <>
      {question?.answer ? (
        <CEETournamentAnswerStrip
          key={`${question.number}-${question.phase}`}
          answer={question.answer}
          number={question.number}
          scanning={question.phase === "guessing"}
          screen
        />
      ) : question?.phase === "guessing" && !match.xray && !result ? (
        <CEETournamentXrayOff screen />
      ) : null}
      <Guesses match={match} viewMode={viewMode} />
    </>
  );
  if (entrants.length > 2)
    return (
      <div className="cee-screen-brawl min-h-0 flex-1 gap-8">
        <Column label="名次">{board}</Column>
        <div className="flex min-h-0 min-w-0 flex-col gap-4">{play}</div>
      </div>
    );
  return opening ? (
    <div className="flex flex-1 flex-col justify-center gap-8">
      {board}
      {play}
    </div>
  ) : (
    <>
      {board}
      {play}
    </>
  );
}

/**
 * 直播画面：一整屏的比分、答案与作答，投出去的就是这一页，字号随画面等比缩放。
 * 断线时留着最后一幅并在角上说明，不黑屏；连上后自动接着更新。
 */
export default function CEETournamentScreenPage() {
  const { tournamentId = "", matchId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const viewMode = parseDirectorGuessView(params.get("view"));
  const setViewMode = (next: DirectorGuessView) => {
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
  const navigate = usePageNavigate();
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
  const wasPractice = knownPractice === matchId;
  const tournamentBack = { label: "返回赛事", to: tournamentPath(tournamentId, "bracket") };
  const back =
    wasPractice && gone
      ? tournamentBack
      : { label: "退出直播画面", to: tournamentMatchPath(tournamentId, matchId) };
  // 直播页没有窗口保护。选手在比赛结束前拿到的是我方反馈，不能渲染进投屏画面。
  if (match && !match.result && hasPlayerView(match)) return <Navigate to={back.to} replace />;
  const needsLogin =
    error?.code === "LOGIN_REQUIRED" ||
    (gone && error?.code === "MATCH_NOT_FOUND" && accountStatus === "guest");
  const subtitle = match?.practice
    ? matchNameText(practiceSourceName(match.practice.source, match.stages))
    : [match?.stageName, match?.title].filter(Boolean).join(" · ");
  const page = (
    <main className="cee-screen relative flex h-full min-h-0 flex-col gap-4 overflow-hidden px-8 py-6">
      <Seo
        path={tournamentScreenPath(tournamentId, matchId)}
        title={`${match?.title ?? "对局"} - 那个游戏 - BakaGame`}
        description="那个游戏锦标赛的直播画面。"
        indexable={false}
      />
      <Controls
        match={match}
        live={live}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        onExit={() => void navigate(back.to)}
      />
      {match ? (
        <CEEDataSourceContext.Provider value={tournamentCEEDataSource}>
          <header className="flex items-baseline gap-5">
            <h1 className="min-w-0 truncate font-serif text-3xl font-semibold">
              {match.tournamentTitle}
            </h1>
            <p className="shrink-0 font-serif text-xl text-muted-foreground">{subtitle}</p>
            {match.practice ? (
              <Badge variant="restricted" className="shrink-0 font-ui">
                <FlaskConical aria-hidden="true" className="size-3.5" />
                训练房 · 不计入赛事
              </Badge>
            ) : null}
            <div className="ml-auto flex shrink-0 items-center">
              <CEETournamentStaleNotice stale={!live} failure={error} onRetry={retry} />
            </div>
          </header>
          <Screen match={match} loss={loss} viewMode={viewMode} />
        </CEEDataSourceContext.Provider>
      ) : needsLogin ? (
        <CEETournamentEmpty
          icon={LogIn}
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button onClick={() => useCEEStore.getState().promptLogin()}>登录</Button>
              <Button
                variant="outline"
                onClick={() => void navigate(tournamentBack.to, { replace: true })}
              >
                {tournamentBack.label}
              </Button>
            </div>
          }
        >
          {error?.code === "LOGIN_REQUIRED"
            ? "请先登录后再打开训练房直播画面。"
            : "找不到这场对局，或者需要先登录才能查看。如果是训练房链接，请先登录。"}
        </CEETournamentEmpty>
      ) : (
        <CEETournamentSync
          error={error}
          gone={gone}
          goneText={wasPractice ? "这间训练房已经关闭或过期。" : "这场对局已经被主办方撤掉。"}
          connectingText="正在打开直播画面"
          back={back}
          onRetry={retry}
        />
      )}
    </main>
  );
  return (
    <CEETournamentWriteContext.Provider value={{ tournamentId, matchId }}>
      {page}
    </CEETournamentWriteContext.Provider>
  );
}
