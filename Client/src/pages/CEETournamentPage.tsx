import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Eye, FlaskConical } from "lucide-react";
import { Navigate, useNavigate, useParams } from "react-router";
import type { CEETournamentSelfView, CEETournamentView } from "@bakagame/shared";
import { CEEDataSourceContext, tournamentCEEDataSource } from "@/components/cee/CEEDataSource";
import { CEETournamentBracketTab } from "@/components/cee/tournament/bracket/CEETournamentBracketTab";
import { CEETournamentChronicleDialog } from "@/components/cee/tournament/chronicle/CEETournamentChronicleDialog";
import { CEETournamentChronicleHome } from "@/components/cee/tournament/chronicle/CEETournamentChronicleHome";
import { CEETournamentChronicleStage } from "@/components/cee/tournament/chronicle/CEETournamentChronicleStage";
import { CEETournamentChronicleStandings } from "@/components/cee/tournament/chronicle/CEETournamentChronicleStandings";
import { CEETournamentCopyLink } from "@/components/cee/tournament/CEETournamentCopyLink";
import { CEETournamentHomeTab } from "@/components/cee/tournament/home/CEETournamentHomeTab";
import { CEETournamentPracticeDialog } from "@/components/cee/tournament/home/CEETournamentPracticeDialog";
import { CEETournamentLiveDot } from "@/components/cee/tournament/CEETournamentMatchCard";
import { CEETournamentMatchDialog } from "@/components/cee/tournament/matchDialog/CEETournamentMatchDialog";
import { CEETournamentOfficialMark } from "@/components/cee/tournament/CEETournamentOfficialMark";
import { CEETournamentPredictionsTab } from "@/components/cee/tournament/predictions/CEETournamentPredictionsTab";
import {
  CEETournamentScopeContext,
  useCEETournamentScopeValue,
  type TournamentMatchTarget,
  type TournamentScope,
} from "@/components/cee/tournament/CEETournamentScope";
import { CEETournamentShell } from "@/components/cee/tournament/CEETournamentShell";
import { CEETournamentSpan } from "@/components/cee/tournament/CEETournamentSpan";
import { CEETournamentStandingsTab } from "@/components/cee/tournament/stats/CEETournamentStandingsTab";
import { CEETournamentStatsTab } from "@/components/cee/tournament/stats/CEETournamentStatsTab";
import { CEETournamentSync } from "@/components/cee/tournament/CEETournamentSync";
import { CEETournamentTabs } from "@/components/cee/tournament/CEETournamentTabs";
import { CEETournamentWatchTab } from "@/components/cee/tournament/match/CEETournamentWatchTab";
import { useCEETournament } from "@/components/cee/tournament/UseCEETournamentSync";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tabs, TabsContent, TabsKeepAlive } from "@/components/ui/Tabs";
import { useCEETournamentDraftNotice } from "@/hooks/UseCEETournamentDraft";
import { originOfEvent } from "@/hooks/UseOriginTracker";
import { useAddressMemory } from "@/hooks/UseAddressMemory";
import { useMinWidth } from "@/hooks/UseMinWidth";
import { useSecondsLeft } from "@/hooks/UseSecondsLeft";
import { fadeSwap } from "@/lib/motion/NamedMoves";
import type { OriginPoint } from "@/lib/motion/Origin";
import { chronicleDate, chronicleStages } from "@/lib/tournament/Chronicle";
import {
  TOURNAMENT_LOBBY_PATH,
  TOURNAMENT_PHASE_TEXT,
  tournamentPath,
  tournamentTabs,
  type TournamentTab,
} from "@/lib/tournament/Labels";
import { lastTournamentLobbyPath } from "@/lib/tournament/Lobby";
import { formatTournamentWait, tournamentTimeZone } from "@/lib/tournament/Time";
import { useAccountStore } from "@/stores/UseAccountStore";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentDraftStore } from "@/stores/UseCEETournamentDraftStore";
import { useCEETournamentStore } from "@/stores/UseCEETournamentStore";
import { CEETournamentWriteContext } from "@/hooks/UseCEETournamentAction";

/** 只有能管理的人用得到，看比赛的人不必跟着下载。 */
const ManageTab = lazy(() => import("@/components/cee/tournament/manage/CEETournamentManageTab"));

/** 多久以后开始，自己走表。 */
function StartsIn({ startAt }: { startAt: number }) {
  const seconds = useSecondsLeft(startAt);
  return seconds ? `${formatTournamentWait(seconds * 1000)}后开始` : TOURNAMENT_PHASE_TEXT.upcoming;
}

/** 标题下面：打到哪了、什么时候、多少人。窄屏放不进一行，时间另起一行。 */
function Meta({ view, action }: { view: CEETournamentView; action?: ReactNode }) {
  const { phase, info, teams, players, online, official, chronicle } = view;
  const { offset } = tournamentTimeZone(info.startAt);
  return (
    <>
      <span className="flex items-center gap-1.5 text-foreground">
        {phase === "running" ? <CEETournamentLiveDot /> : null}
        {phase === "upcoming" ? <StartsIn startAt={info.startAt} /> : TOURNAMENT_PHASE_TEXT[phase]}
      </span>
      {official ? (
        <span className="md:hidden">
          <CEETournamentOfficialMark />
        </span>
      ) : null}
      <span className="cee-when">
        {chronicle ? (
          chronicleDate(info, chronicle)
        ) : (
          <>
            <CEETournamentSpan startAt={info.startAt} endAt={info.endAt} />
            <span className="ml-1.5 text-xs">{offset}</span>
          </>
        )}
      </span>
      {players.length && !chronicle?.rosterNote ? (
        <span className="whitespace-nowrap">
          {teams.length ? <span className="max-sm:hidden">{teams.length} 支队伍 · </span> : null}
          {players.length} 名选手
        </span>
      ) : null}
      <span className="flex items-center gap-1">
        <Eye aria-hidden="true" className="size-3.5" />
        {online}
        <span className="sr-only">人正在看</span>
      </span>
      {action ? <span className="ml-auto flex shrink-0 items-center">{action}</span> : null}
    </>
  );
}

/** 各页签的正文与点开的那场对局。往届赛事只有抄来的记录，看得到的几页另有一套。 */
function TournamentContent({
  view,
  self,
}: {
  view: CEETournamentView;
  self: CEETournamentSelfView | null;
}) {
  const [detail, setDetail] = useState<{
    open: boolean;
    target: TournamentMatchTarget | null;
    origin: OriginPoint | null;
  }>({ open: false, target: null, origin: null });
  const openMatch = useCallback<TournamentScope["openMatch"]>(
    (target, event) => setDetail({ open: true, target, origin: originOfEvent(event) }),
    []
  );
  const close = () => setDetail((current) => ({ ...current, open: false }));
  const scope = useCEETournamentScopeValue(view, self, openMatch);
  useCEETournamentDraftNotice(view.id);
  const { chronicle } = view;
  const stages = useMemo(() => (chronicle ? chronicleStages(chronicle) : []), [chronicle]);
  const content: Partial<Record<TournamentTab, ReactNode>> = chronicle
    ? {
        home: <CEETournamentChronicleHome chronicle={chronicle} />,
        bracket: (
          <div className="space-y-12">
            {stages.map((stage) => (
              <CEETournamentChronicleStage key={stage.key} stage={stage} />
            ))}
          </div>
        ),
        standings: <CEETournamentChronicleStandings chronicle={chronicle} />,
      }
    : {
        home: <CEETournamentHomeTab />,
        bracket: <CEETournamentBracketTab />,
        watch: <CEETournamentWatchTab />,
        stats: <CEETournamentStatsTab />,
        standings: <CEETournamentStandingsTab />,
      };
  return (
    <CEETournamentScopeContext.Provider value={scope}>
      <CEEDataSourceContext.Provider value={tournamentCEEDataSource}>
        {Object.entries(content).map(([tab, children]) => (
          <TabsContent key={tab} value={tab}>
            {children}
          </TabsContent>
        ))}
        {/* 这两页一直留着：去别的页签看一眼再回来，没保存的都还在。 */}
        {chronicle ? null : (
          <TabsKeepAlive value={"predictions" satisfies TournamentTab}>
            <CEETournamentPredictionsTab />
          </TabsKeepAlive>
        )}
        {self?.manage ? (
          <TabsKeepAlive value={"manage" satisfies TournamentTab}>
            <Suspense fallback={<Skeleton className="h-96" />}>
              <ManageTab />
            </Suspense>
          </TabsKeepAlive>
        ) : null}
        {chronicle ? (
          <CEETournamentChronicleDialog
            open={detail.open}
            origin={detail.origin}
            stages={stages}
            heatId={detail.target?.nodeId ?? null}
            onClose={close}
          />
        ) : (
          <CEETournamentMatchDialog {...detail} onClose={close} />
        )}
      </CEEDataSourceContext.Provider>
    </CEETournamentScopeContext.Provider>
  );
}

/** 打不开的页签回主页。管理页要说一声为什么，免得以为链接坏了。 */
function BackHome({ tournamentId, denied }: { tournamentId: string; denied: boolean }) {
  const signedIn = useAccountStore((store) => store.status === "signedIn");
  useEffect(() => {
    if (!denied) return;
    const reason = "只有主办方和管理员能打开管理页";
    useCEEStore.getState().showToast(signedIn ? reason : `${reason}，先登录试试`, "info");
  }, [denied, signedIn]);
  return <Navigate to={tournamentPath(tournamentId)} replace />;
}

/** 训练房入口：权限晚到时平滑淡入；宽屏放在顶栏操作区，窄屏移到元信息区避免挤换行。 */
function PracticeTrigger({
  visible,
  live,
  wide,
  onOpen,
}: {
  visible: boolean;
  live: boolean;
  wide: boolean;
  onOpen: (origin: OriginPoint | null) => void;
}) {
  return (
    <AnimatePresence initial={false}>
      {visible ? (
        <motion.span
          key="practice"
          variants={fadeSwap}
          initial="initial"
          animate="animate"
          exit="exit"
          className="inline-flex shrink-0"
        >
          <Button
            size={wide ? "sm" : "xs"}
            variant="outline"
            disabled={!live}
            onClick={(event) => onOpen(originOfEvent(event))}
          >
            <FlaskConical aria-hidden="true" />
            训练房
          </Button>
        </motion.span>
      ) : null}
    </AnimatePresence>
  );
}

/** 一个赛事：主页、对阵图、观战、数据、立刻捡钱与成绩排名，能管理的人另有管理页。 */
export default function CEETournamentPage() {
  const { tournamentId = "", tab = "home" } = useParams();
  const navigate = useNavigate();
  const { view, self, live, error, gone, retry } = useCEETournament(tournamentId);
  useEffect(() => {
    if (gone) useCEETournamentDraftStore.getState().forget(tournamentId);
  }, [gone, tournamentId]);
  // 从大厅或往届页签点进来时名字已经知道了，不必等打开完才写上去。
  const listed = useCEETournamentStore(
    (store) =>
      store.lobby.view?.tournaments.find((entry) => entry.id === tournamentId)?.title ??
      store.archive.all.tournaments.find((entry) => entry.id === tournamentId)?.title ??
      store.archive.official.tournaments.find((entry) => entry.id === tournamentId)?.title
  );
  const tabs = view ? tournamentTabs(view, self) : null;
  const active = tabs?.find((entry) => entry === tab);
  const place = (next: string) => `${tournamentId} ${next}`;
  const lastAddress = useAddressMemory(active ? place(active) : null);
  const [practiceDialog, setPracticeDialog] = useState<{
    open: boolean;
    origin: OriginPoint | null;
  }>({ open: false, origin: null });
  const wide = useMinWidth("sm");
  const back = useMemo(() => ({ label: "返回锦标赛", to: lastTournamentLobbyPath() }), []);
  const canCreatePractice = Boolean(view && !view.chronicle && self?.canCreatePractice);
  const practiceButton = (
    <PracticeTrigger
      visible={canCreatePractice}
      live={live}
      wide={wide}
      onOpen={(origin) => setPracticeDialog({ open: true, origin })}
    />
  );
  const showCopyLink = !gone && Boolean(view || listed);
  // 身份比赛事页晚到一步：地址写着管理页时先等一等，确认不能管理再回主页。
  if (tabs && !active && (tab !== "manage" || self))
    return <BackHome tournamentId={tournamentId} denied={tab === "manage"} />;
  const page = (
    <Tabs
      value={tab}
      // 页签写在地址里，刷新与分享都停在原处；切换不留历史，返回即回大厅。
      onValueChange={(next) =>
        void navigate(
          lastAddress(place(next)) ?? tournamentPath(tournamentId, next as TournamentTab),
          { replace: true }
        )
      }
      className="cee-page h-full min-h-0"
    >
      <CEETournamentShell
        path={tournamentPath(tournamentId, active)}
        title={view?.info.title ?? listed ?? "锦标赛"}
        sharedWith={TOURNAMENT_LOBBY_PATH}
        badge={
          view?.official ? (
            // 窄屏标题旁放不下，写在下面那一行里。
            <span className="font-ui text-sm font-normal max-md:hidden">
              <CEETournamentOfficialMark />
            </span>
          ) : null
        }
        back={back}
        actions={
          showCopyLink ? (
            <>
              {wide ? practiceButton : null}
              <CEETournamentCopyLink
                path={tournamentPath(view?.id ?? tournamentId)}
                label="复制链接"
              />
            </>
          ) : null
        }
        meta={view ? <Meta view={view} action={!wide ? practiceButton : undefined} /> : null}
        nav={
          view && tabs && tabs.length > 1 ? (
            <CEETournamentTabs view={view} tabs={tabs} active={active ?? "home"} />
          ) : null
        }
        stale={view !== null && !live}
        failure={error}
        onRetry={retry}
      >
        {view ? (
          <TournamentContent view={view} self={self} />
        ) : (
          <CEETournamentSync
            error={error}
            gone={gone}
            goneText="这个赛事已经被删除。"
            connectingText="正在打开赛事"
            back={back}
            onRetry={retry}
          />
        )}
      </CEETournamentShell>
      {view && canCreatePractice ? (
        <CEETournamentPracticeDialog
          key={view.id}
          view={view}
          live={live}
          failure={error}
          onRetry={retry}
          open={practiceDialog.open}
          origin={practiceDialog.origin}
          onClose={() => setPracticeDialog((current) => ({ ...current, open: false }))}
        />
      ) : null}
    </Tabs>
  );
  return (
    <CEETournamentWriteContext.Provider value={{ tournamentId }}>
      {page}
    </CEETournamentWriteContext.Provider>
  );
}
