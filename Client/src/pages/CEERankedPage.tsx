import { useEffect } from "react";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import { AnimatePresence, motion } from "framer-motion";
import type { CEERankedState } from "@bakagame/shared";
import { CEE_RANKED_PLACEMENT_SERIES } from "@bakagame/shared/values";
import { Seo } from "@/components/common/Seo";
import { ConnectionIssue } from "@/components/common/room/ConnectionIssue";
import { SyncSlot } from "@/components/common/SyncSlot";
import { SettingsEntry } from "@/components/settings/SettingsEntry";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { BackToHomeButton } from "@/components/common/BackToHomeButton";
import { PresenceBoundary } from "@/components/ui/PresenceBoundary";
import { CEERankedGameRecap } from "@/components/cee/ranked/CEERankedGameRecap";
import { CEERankedGate } from "@/components/cee/ranked/CEERankedGate";
import { CEERankedHome } from "@/components/cee/ranked/CEERankedHome";
import { CEERankedMatch } from "@/components/cee/ranked/CEERankedMatch";
import { useCEESecureScreen } from "@/components/cee/UseCEESecureScreen";
import { CEERankedResultCard } from "@/components/cee/ranked/CEERankedResultCard";
import { CEERankedScoreboard } from "@/components/cee/ranked/CEERankedScoreboard";
import { CEEDataSourceContext, rankedCEEDataSource } from "@/components/cee/CEEDataSource";
import { RankedReplayButton } from "@/components/replay/RankedReplayButton";
import { rankedReplayOf } from "@/lib/replay/RankedReplay";
import { isBakaClient } from "@/lib/BakaChannel";
import { CONNECTION_LOST_TEXT } from "@/lib/ConnectionCopy";
import { dropIn, seriesStart } from "@/lib/motion/NamedMoves";
import { phaseSwap } from "@/lib/motion/Choreography";
import { useAccountStore, type AccountStatus } from "@/stores/UseAccountStore";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEERankedStore } from "@/stores/UseCEERankedStore";

/** 排位系列赛的主体：顶栏比分常驻，下面按阶段换成对局、局间复盘或结算。 */
function RankedSeriesStage() {
  const state = useCEERankedStore((store) => store.state);
  const pending = useCEERankedStore((store) => store.pending);
  const series = state?.status === "series" ? state.series : null;
  if (!series) return null;
  const store = useCEERankedStore.getState();
  const last = series.games.at(-1);
  const stage =
    series.phase === "settled" ? "settled" : series.phase === "intermission" ? "recap" : "play";
  // 数据源包住整个系列赛：对局里的搜索、局间复盘与结算页的答案图都得走排位命令，
  // 漏包的组件会落回多人房那套，向不存在的房间取图。
  return (
    <CEEDataSourceContext.Provider value={rankedCEEDataSource}>
      <div className="space-y-4">
        <motion.div {...seriesStart.board}>
          <CEERankedScoreboard series={series} />
        </motion.div>
        <motion.div {...seriesStart.stage}>
          <AnimatePresence initial={false} mode="popLayout">
            <motion.div
              key={
                stage === "play"
                  ? `play-${series.game?.number ?? 0}`
                  : `${stage}-${series.games.length}`
              }
              variants={phaseSwap}
              initial="initial"
              animate="animate"
              exit="exit"
              className="space-y-6"
            >
              {stage === "settled" ? (
                <>
                  <CEERankedResultCard
                    series={series}
                    placementTotal={CEE_RANKED_PLACEMENT_SERIES}
                    requeueing={Boolean(pending.queue)}
                    leaving={Boolean(pending.leave)}
                    onRequeue={() => void store.queue()}
                    onLeave={() => void store.leave()}
                  >
                    {series.games.length ? (
                      <RankedReplayButton
                        read={() => Promise.resolve(rankedReplayOf(series))}
                        variant="outline"
                      >
                        看整场回放
                      </RankedReplayButton>
                    ) : null}
                  </CEERankedResultCard>
                  {[...series.games].reverse().map((game) => (
                    <CEERankedGameRecap key={game.number} game={game} />
                  ))}
                </>
              ) : stage === "recap" && last ? (
                <CEERankedGameRecap game={last} reveal />
              ) : (
                <CEERankedMatch
                  series={series}
                  pending={pending}
                  onGuess={(characterId) => store.guess(characterId)}
                  onSurrender={() => void store.surrender()}
                  onExit={() => void store.exit()}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </motion.div>
      </div>
    </CEEDataSourceContext.Provider>
  );
}

/**
 * 网页端没有排位连接，也就没有服务端推来的排位状态：首页按空闲态展示，
 * 开始按钮由 `clientRequired` 置灰，排队与系列赛都只在客户端里出现。
 */
const VIEW_ONLY_STATE: Extract<CEERankedState, { status: "idle" }> = { status: "idle" };

/**
 * 排位首页：分数、匹配、全部战绩与排行榜；首页与系列赛之间由服务端推来的状态切换。
 * 网页端（`viewOnly`）只读查看自己的战绩与排行榜，开始按钮置灰并给下载入口。
 */
function RankedHomeStage({ viewOnly }: { viewOnly: boolean }) {
  const state = useCEERankedStore((store) => store.state);
  const profile = useCEERankedStore((store) => store.profile);
  const profileFailed = useCEERankedStore((store) => store.profileFailed);
  const profileLoading = useCEERankedStore((store) => store.profileLoading);
  const pending = useCEERankedStore((store) => store.pending);
  const historyLoading = useCEERankedStore((store) => store.historyLoading);
  const leaderboard = useCEERankedStore((store) => store.leaderboard);
  useEffect(() => {
    const store = useCEERankedStore.getState();
    void store.loadProfile();
    // 分数区挂全服名次，进首页就取一次；切到排行榜标签再现取。
    void store.loadLeaderboard();
  }, []);
  const home = viewOnly ? VIEW_ONLY_STATE : state;
  if (!home || home.status === "series") return null;
  const store = useCEERankedStore.getState();
  return (
    <CEERankedHome
      profile={profile}
      profileRetry={
        !profile && profileFailed
          ? { loading: profileLoading, retry: () => void store.loadProfile() }
          : undefined
      }
      state={home}
      placementTotal={CEE_RANKED_PLACEMENT_SERIES}
      pending={pending}
      historyLoading={historyLoading}
      leaderboard={leaderboard}
      onQueue={() => void store.queue()}
      onCancel={() => void store.cancel()}
      onPlayBot={() => void store.playBot()}
      onLoadMoreHistory={() => void store.loadMoreHistory()}
      onOpenLeaderboard={() => void store.loadLeaderboard()}
      clientRequired={viewOnly}
    />
  );
}

/**
 * 排位赛页。未登录引导登录；网页端登录后只读查看自己的战绩与排行榜，开始按钮置灰并给下载入口；
 * 客户端由服务端推送的排位状态驱动（空闲 / 排队 / 系列赛），页面不自行推断准入。
 */
export default function CEERankedPage() {
  const navigate = usePageNavigate();
  const accountStatus = useAccountStore((state) => state.status);
  const connected = useCEEStore((state) => state.connected);
  const ready = useCEERankedStore((state) => state.ready);
  const stale = useCEERankedStore((state) => state.syncStale);
  const series = useCEERankedStore(({ state }) =>
    state?.status === "series" ? state.series : null
  );
  const inSeries = series !== null;
  // 赛季徽章跟着资料走：服务端说没有进行中的赛季就不挂，页面不自行按本地时间推断。
  const season = useCEERankedStore((state) => state.profile?.season ?? null);
  const client = isBakaClient();
  const signedIn = accountStatus === "signedIn";
  const readOnly = !connected || (client && stale);
  // 以当前连接上的实际局面为准，不等旧画面的退场动画结束才解除窗口保护。
  useCEESecureScreen(
    Boolean(
      client &&
      signedIn &&
      ready &&
      !readOnly &&
      series &&
      !series.result &&
      (series.phase === "playing" || series.phase === "overtime") &&
      series.game?.phase === series.phase
    )
  );
  // 挂着就一直挂着：断线不释放，上一份状态留着只读展示，重连由 store 自动重取全量。
  // 网页端只读查看：不发状态请求（它要过客户端准入），只取资料、战绩与排行榜。
  useEffect(() => {
    if (!signedIn) return;
    return useCEERankedStore.getState().attach(client ? "play" : "view");
  }, [signedIn, client]);

  return (
    <div className="scrollbar-hidden flex h-full min-h-0 flex-col overflow-x-hidden overflow-y-auto">
      <Seo
        path="/cee/ranked"
        title="那个游戏 - BakaGame"
        description="那个游戏排位赛：三局两胜同题竞速，按分数匹配对手与题库难度。"
        indexable={false}
      />
      <header className="border-b border-border">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-3 px-6 pb-4 pt-6 md:px-10 md:pt-8">
          <BackToHomeButton disabled={inSeries} onClick={() => void navigate("/")} />
          <div className="h-4 w-px shrink-0 bg-border" />
          <h1 className="flex min-w-0 items-center gap-2 text-lg font-bold sm:text-2xl">
            <span className="min-w-0 truncate">排位赛</span>
            {season ? (
              <Badge variant="active" className="shrink-0">
                {season.id} 赛季
              </Badge>
            ) : null}
            <span className="hidden shrink-0 self-end pb-0.5 text-xs font-medium text-muted-foreground sm:inline sm:pb-1 sm:text-sm">
              那个游戏
            </span>
          </h1>
          <div className="ml-auto flex shrink-0 items-center">
            {/* 还没就绪时正文的连接中占位已经说明了，断线提示只陪着保留下来的那份状态出现。 */}
            {signedIn && ready ? (
              <RankedConnection connected={connected} stale={client && stale} />
            ) : null}
            <SettingsEntry />
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-10 pt-6 sm:px-6 md:px-10">
        <RankedBody
          client={client}
          accountStatus={accountStatus}
          ready={ready}
          inSeries={inSeries}
          readOnly={readOnly}
        />
      </main>
    </div>
  );
}

/** 旧画面仍能看，说明与重试按钮放在不可操作的正文之外。 */
function RankedConnection({ connected, stale }: { connected: boolean; stale: boolean }) {
  const failed = useCEERankedStore((store) => store.syncFailed);
  const retrying = useCEERankedStore((store) => store.syncRetrying);
  const retry = connected && stale && (failed || retrying);
  return (
    <>
      <ConnectionIssue
        text={
          !connected
            ? CONNECTION_LOST_TEXT
            : stale
              ? retry
                ? "排位同步失败"
                : "正在同步排位…"
              : null
        }
      />
      {retry ? (
        <Button
          variant="outline"
          size="sm"
          className="mr-1"
          loading={retrying}
          onClick={() => void useCEERankedStore.getState().retryStatus()}
        >
          重试
        </Button>
      ) : null}
    </>
  );
}

/**
 * 排位状态就绪之前的占位。重试发出即撤下失败标记；在途期间仍停在失败态，让入口自己转圈，不来回闪成骨架。
 * 失败的具体原因已由提示条说过，这里只说结论和能做什么。
 */
function RankedSyncSlot() {
  const failed = useCEERankedStore((store) => store.syncFailed);
  const retrying = useCEERankedStore((store) => store.syncRetrying);
  return (
    <SyncSlot
      failure={failed || retrying ? "暂时读不到排位状态" : null}
      retrying={retrying}
      connectingText="正在连接排位…"
      onRetry={() => void useCEERankedStore.getState().retryStatus()}
    />
  );
}

/** 正文按登录与连接状态分支：登录引导、连接中或失败占位、首页或系列赛。 */
function RankedBody({
  client,
  accountStatus,
  ready,
  inSeries,
  readOnly,
}: {
  client: boolean;
  accountStatus: AccountStatus;
  ready: boolean;
  inSeries: boolean;
  readOnly: boolean;
}) {
  const promptLogin = () => useCEEStore.getState().promptLogin();
  if (accountStatus === "loading") return null;
  if (accountStatus !== "signedIn") return <CEERankedGate client={client} onLogin={promptLogin} />;
  if (!ready) return <RankedSyncSlot />;
  return (
    <AnimatePresence initial={false} mode="popLayout">
      <motion.div
        key={inSeries ? "series" : "home"}
        variants={dropIn}
        initial="initial"
        animate="animate"
        exit="exit"
        // 断线时这是上一份状态的只读展示：看得见、点不动，顶栏说明原因；连上并取回全量后恢复。
        inert={readOnly}
      >
        {/* 刷新或重连后直接落在系列赛里时整块是首屏那一项：边界让之后换上的局分标记照常入场 */}
        <PresenceBoundary>
          {inSeries ? <RankedSeriesStage /> : <RankedHomeStage viewOnly={!client} />}
        </PresenceBoundary>
      </motion.div>
    </AnimatePresence>
  );
}
