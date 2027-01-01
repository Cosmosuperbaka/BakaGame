import { useEffect, useRef, useState } from "react";
import type { CEETournamentEntrantView, CEETournamentMatchView } from "@bakagame/shared";
import { ClientRequiredHint } from "@/components/ClientRequiredHint";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { useCEETournamentAction } from "@/hooks/UseCEETournamentAction";
import { useFinePointer } from "@/hooks/UseFinePointer";
import { isBakaClient } from "@/lib/BakaChannel";
import { ceeWsClient } from "@/lib/CEEWs";
import { renewChannelProof, reportChannelFailure } from "@/lib/ChannelProof";
import { noGuessText, ownSideId, type LiveLoss } from "@/lib/tournament/Live";
import { useCEETournamentStore } from "@/stores/UseCEETournamentStore";
import { CEESearch } from "@/components/cee/CEESearch";
import { CEETournamentAnswer } from "./CEETournamentAnswer";
import { CEETournamentArrival } from "./CEETournamentArrival";
import { CEETournamentGuesses, CEETournamentGuessTable } from "./CEETournamentGuesses";
import { CEETournamentBans, CEETournamentMatchNotes } from "./CEETournamentMatchNotes";
import { CEETournamentScoreboard } from "./CEETournamentScoreboard";
import { CEETournamentTurn } from "./CEETournamentTurn";
import { useCEETournamentGuessFocus } from "./UseCEETournamentGuessFocus";
import "../CEETournamentLive.css";

const CLIENT_ISSUE = {
  required: {
    title: "这一场要在 BakaGame 客户端里打",
    text: "网页上不能作答，也不算到场。用客户端登录同一个账号再进来。",
  },
  outdated: {
    title: "客户端要先更新",
    text: "版本太低，不能作答，也不算到场。更新后重新进来。",
  },
} as const;

/**
 * 已经在客户端里，只是这条连接建得比壳签票早、没带上证明：自动换一次连接，
 * 换不成再让人重试，不能叫人去下载正开着的客户端。
 */
function ProofRenewal({ matchId }: { matchId: string }) {
  const { view, live } = useCEETournamentStore((state) => state.match);
  const [attempt, setAttempt] = useState(0);
  const reported = useRef(-1);
  const renewal = useRef<ReturnType<typeof renewChannelProof> | null>(null);
  const [settled, setSettled] = useState<{ proved: boolean; seen: typeof view } | null>(null);
  useEffect(() => {
    let active = true;
    renewal.current ??= renewChannelProof(ceeWsClient);
    void renewal.current.then((failure) => {
      if (!active) return;
      if (failure) reportChannelFailure(failure, "cee.tournament.matchOpen");
      setSettled({ proved: !failure, seen: useCEETournamentStore.getState().match.view });
    });
    return () => {
      active = false;
    };
  }, [attempt]);
  // 只认换好后这场对局的新推送。等待重开、旧画面或需要升级都不是服务端拒绝这张证明。
  const refused = Boolean(
    settled?.proved &&
    live &&
    view !== settled.seen &&
    view?.id === matchId &&
    view.clientIssue === "required"
  );
  useEffect(() => {
    if (!refused || reported.current === attempt) return;
    reported.current = attempt;
    reportChannelFailure("refused_after_retry", "cee.tournament.matchOpen");
  }, [attempt, refused]);
  const failed = settled !== null && (!settled.proved || refused);
  return (
    <section
      aria-label="确认客户端"
      className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-card px-4 py-4"
    >
      <div role="status" className="min-w-0 space-y-1">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          {failed ? null : <Spinner className="size-4" />}
          {failed ? "还没认出这个客户端" : "正在确认客户端"}
        </h2>
        <p className="text-sm text-muted-foreground">
          {failed ? "可能是网络断了一下，再试一次。" : "确认好就算到场，也能作答。"}
        </p>
      </div>
      {failed ? (
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            renewal.current = null;
            setSettled(null);
            setAttempt((count) => count + 1);
          }}
        >
          再试一次
        </Button>
      ) : null}
    </section>
  );
}

/** 选手没用客户端，或客户端版本太低：说清楚为什么不能作答、接下来怎么做。 */
function ClientIssue({
  issue,
  opening,
}: {
  issue: keyof typeof CLIENT_ISSUE;
  /** 第一题还没开：先说还没到场，再说为什么。 */
  opening: boolean;
}) {
  const { title, text } = CLIENT_ISSUE[issue];
  return (
    <section
      aria-label="要用客户端作答"
      className="space-y-2 rounded-md border border-warning/40 bg-warning/10 px-4 py-4"
    >
      <h2 className="text-base font-semibold">
        {opening ? "你还没到场：" : ""}
        {title}
      </h2>
      <ClientRequiredHint>{text}</ClientRequiredHint>
    </section>
  );
}

/** 这一题还在打、自己却不能猜：说清在等什么。暂停由比分板说明，这里不重复。 */
function waitText(
  { actions, pause, rules }: CEETournamentMatchView,
  { status }: CEETournamentEntrantView,
  lost: boolean
) {
  if (lost && status === "playing")
    return rules.flow.pauseOnDisconnect
      ? "断线久了比赛会停下来等你，回来后由裁判继续。"
      : "时间还在走，连上就能接着猜。";
  if (actions.guess || pause) return null;
  if (status === "solved") return "猜中了，等其他人答完";
  if (status === "missed" || status === "done") return "机会用完了，等其他人答完";
  return "这一轮猜过了，等其他人猜完";
}

/** 搜索作答与自己一方的线索。 */
function PlayArea({
  match,
  own,
  lost,
}: {
  match: CEETournamentMatchView;
  own: CEETournamentEntrantView;
  lost: boolean;
}) {
  const { run } = useCEETournamentAction();
  const inputRef = useRef<HTMLInputElement>(null);
  const mouse = useFinePointer();
  const { question, actions, rules } = match;
  useCEETournamentGuessFocus(inputRef, { ready: actions.guess, number: question?.number ?? 0 });
  if (!question) return null;
  const { number } = question;
  const guessed = question.guesses.filter((guess) => guess.entrantId === own.id);
  const locks = rules.scoring.bans !== null;
  return (
    <div className={locks ? "cee-play" : undefined}>
      <div className="min-w-0 space-y-3">
        {question.phase === "guessing" ? (
          <section aria-label="作答" className="space-y-2">
            <CEESearch
              key={number}
              allowSubjects={rules.settings.subjectSearch}
              disabled={!actions.guess}
              lead={<CEETournamentTurn own={own} maxAttempts={rules.settings.maxAttempts} />}
              // 桌面上往下展开，不盖住比分板；手机上键盘占掉下半屏，放不下时要能翻上去。
              below={mouse}
              inputRef={inputRef}
              // 同一方已经猜过的角色再猜一次不会算数，直接标出来。
              bannedIds={guessed.flatMap((guess) => guess.character?.id ?? [])}
              // 没收下时搜索结果留着，可以换一个再猜。
              onSelect={async ({ id }) =>
                (await run("cee.tournament.guess", { number, characterId: id })) !== undefined
              }
            />
            {/* 没话说时也占着这一行，说明出现时下面的线索表不跳。 */}
            <p role="status" className="text-sm text-muted-foreground">
              {waitText(match, own, lost) ?? "\u00a0"}
            </p>
          </section>
        ) : null}
        <section aria-label="我方的猜测">
          <CEETournamentGuessTable
            match={match}
            entrantId={own.id}
            emptyText="猜一个角色，线索会显示在这里"
          />
        </section>
        {question.phase === "guessing" ? null : (
          <p className="text-sm text-muted-foreground">{noGuessText(match)}。</p>
        )}
      </div>
      {locks ? (
        <section aria-label="我方已锁的系列" className="space-y-2">
          <h3 className="text-sm font-semibold">我方已锁的系列</h3>
          <CEETournamentBans bans={own.bans} />
          {rules.scoring.bans?.every === 1 || own.bans?.length ? (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {rules.scoring.bans?.every === 1 && "本题猜错的系列立即锁定，下一题清空。"}
              再猜已锁系列仍扣次数，不给线索和同系列分。猜中答案仍计分。
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

/** 选手的对局页：比分、搜索作答与自己一方的线索。对手的作答到整场结束才看得到。 */
export function CEETournamentPlay({
  match,
  loss = null,
}: {
  match: CEETournamentMatchView;
  loss?: LiveLoss | null;
}) {
  const { result, entrants, question, phase } = match;
  // 练习房允许网页作答，不弹出正式比赛的客户端拦截。
  const clientIssue = match.practice ? null : match.clientIssue;
  const own = entrants.find(({ id }) => id === ownSideId(match))!;
  const lost = loss !== null;
  const opening = !question && !result && phase !== "closed";
  const notes = <CEETournamentMatchNotes match={match} playing={!result && !clientIssue} />;
  return (
    <div className="space-y-2">
      <CEETournamentScoreboard match={match} size="compact" loss={loss} />
      {clientIssue ? (
        clientIssue === "required" && isBakaClient() ? (
          <ProofRenewal key={match.id} matchId={match.id} />
        ) : (
          <ClientIssue issue={clientIssue} opening={opening} />
        )
      ) : opening ? (
        <CEETournamentArrival match={match} lost={lost} />
      ) : null}
      {/* 打完了先看各人的数据与回放；还在打时让搜索与线索排在前面。 */}
      {result ? notes : null}
      {clientIssue ? null : (
        <div className="pt-2">
          <CEETournamentAnswer match={match} />
          {result ? (
            <CEETournamentGuesses match={match} />
          ) : (
            <PlayArea match={match} own={own} lost={lost} />
          )}
        </div>
      )}
      {result ? null : notes}
    </div>
  );
}
