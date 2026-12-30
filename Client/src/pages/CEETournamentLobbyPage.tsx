import { useEffect, useState, type ReactNode } from "react";
import { CircleAlert, Plus, Trophy } from "lucide-react";
import { AnimatePresence } from "framer-motion";
import { useSearchParams } from "react-router";
import type { CEETournamentListEntry, CEETournamentLobbyView } from "@bakagame/shared";
import { CEETournamentCreateDialog } from "@/components/cee/tournament/lobby/CEETournamentCreateDialog";
import { CEETournamentEntryCard } from "@/components/cee/tournament/lobby/CEETournamentEntryCard";
import { CEETournamentPastList } from "@/components/cee/tournament/lobby/CEETournamentPastList";
import { CEETournamentPermitDialog } from "@/components/cee/tournament/lobby/CEETournamentPermitDialog";
import { CEETournamentShowcase } from "@/components/cee/tournament/lobby/CEETournamentShowcase";
import {
  CEETournamentEmpty,
  CEETournamentSection,
  CEETournamentShell,
} from "@/components/cee/tournament/CEETournamentShell";
import { CEETournamentSync } from "@/components/cee/tournament/CEETournamentSync";
import { CEETournamentWriteContext } from "@/hooks/UseCEETournamentAction";
import { CEETournamentTabList } from "@/components/cee/tournament/CEETournamentTabList";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tabs, TabsContent } from "@/components/ui/Tabs";
import { useOriginTracker } from "@/hooks/UseOriginTracker";
import { usePageTransitionEnds } from "@/hooks/UsePageTransition";
import { TOURNAMENT_LOBBY_PATH } from "@/lib/tournament/Labels";
import {
  LOBBY_TAB_TEXT,
  LOBBY_TABS,
  rememberTournamentLobby,
  sortLobby,
  type LobbyTab,
} from "@/lib/tournament/Lobby";
import {
  useCEETournamentStore,
  type CEETournamentArchiveKind,
} from "@/stores/UseCEETournamentStore";

/** 锦标赛的入口在主页上，与多人房并列。 */
const BACK = { label: "返回主页", to: "/" };
const TAB_PARAM = "tab";

/** 没结束的赛事。换了次序时卡片移到新位置，散场的退出去。 */
function Entries({
  entries,
  arriving,
}: {
  entries: readonly CEETournamentListEntry[];
  arriving: boolean;
}) {
  return (
    <ul className="cee-entries grid gap-4">
      <AnimatePresence initial={!arriving} mode="popLayout">
        {entries.map((entry) => (
          <CEETournamentEntryCard key={entry.id} entry={entry} arriving={arriving} />
        ))}
      </AnimatePresence>
    </ul>
  );
}

/** 赛事还没取到时的占位，排法和取到以后一样。 */
const EntrySkeletons = () => (
  <div className="cee-entries grid gap-4">
    <Skeleton className="h-44" />
    <Skeleton className="h-44" />
  </div>
);

/** 往届赛事，翻到底为止。`empty` 是一个都没有时的说明，`children` 决定怎么摆。 */
function Archive({
  kind,
  empty,
  children,
}: {
  kind: CEETournamentArchiveKind;
  empty: ReactNode;
  children: (entries: readonly CEETournamentListEntry[]) => ReactNode;
}) {
  const { tournaments, next, status } = useCEETournamentStore((store) => store.archive[kind]);
  const load = useCEETournamentStore((store) => store.loadArchive);
  useEffect(() => {
    if (status === "idle") void load(kind);
  }, [status, load, kind]);
  if (!tournaments.length) {
    if (status === "failed")
      return (
        <CEETournamentEmpty
          icon={CircleAlert}
          action={
            <Button variant="outline" onClick={() => void load(kind)}>
              重试
            </Button>
          }
        >
          往届赛事没能取到。
        </CEETournamentEmpty>
      );
    return status === "ready" ? empty : <Skeleton className="h-48" />;
  }
  return (
    <div className="space-y-6">
      {children(tournaments)}
      {next ? (
        <div className="flex justify-center">
          <Button
            variant="outline"
            loading={status === "loading"}
            onClick={() => void load(kind, true)}
          >
            {status === "failed" ? "没能取到，重试" : "更早的赛事"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Content({ view, arriving }: { view: CEETournamentLobbyView; arriving: boolean }) {
  const { current } = sortLobby(view.tournaments);
  const official = current.filter((entry) => entry.official);
  const mine = sortLobby(view.tournaments.filter(({ duties }) => duties.length));
  const content: Record<LobbyTab, ReactNode> = {
    running: current.length ? (
      <Entries entries={current} arriving={arriving} />
    ) : (
      <CEETournamentEmpty icon={Trophy}>
        {view.canCreate ? "现在没有赛事，新建一个吧。" : "现在没有赛事。"}
      </CEETournamentEmpty>
    ),
    official: official.length ? (
      <>
        <Entries entries={official} arriving={arriving} />
        <CEETournamentSection title="往届">
          <Archive
            kind="official"
            empty={<CEETournamentEmpty icon={Trophy}>还没有办完的官方赛事。</CEETournamentEmpty>}
          >
            {(entries) => <CEETournamentShowcase entries={entries} arriving={arriving} />}
          </Archive>
        </CEETournamentSection>
      </>
    ) : (
      <Archive
        kind="official"
        empty={<CEETournamentEmpty icon={Trophy}>还没有办过官方赛事。</CEETournamentEmpty>}
      >
        {(entries) => <CEETournamentShowcase entries={entries} arriving={arriving} />}
      </Archive>
    ),
    finished: (
      <Archive
        kind="all"
        empty={<CEETournamentEmpty icon={Trophy}>还没有打完的赛事。</CEETournamentEmpty>}
      >
        {(entries) => <CEETournamentPastList entries={entries} arriving={arriving} />}
      </Archive>
    ),
    mine: (
      <>
        {mine.current.length ? <Entries entries={mine.current} arriving={arriving} /> : null}
        {mine.finished.length ? (
          <CEETournamentPastList entries={mine.finished} arriving={arriving} />
        ) : null}
      </>
    ),
  };
  return LOBBY_TABS.map((tab) => (
    <TabsContent key={tab} value={tab} className="space-y-10">
      {content[tab]}
    </TabsContent>
  ));
}

/** 锦标赛大厅：进行中、官方与往届的赛事，有变化时由服务端推过来。 */
export default function CEETournamentLobbyPage() {
  const { view, live, error, gone } = useCEETournamentStore((store) => store.lobby);
  const watch = useCEETournamentStore((store) => store.watchLobby);
  const retry = useCEETournamentStore((store) => store.retryLobby);
  useEffect(() => watch(), [watch]);
  // 页签写在地址里，刷新与分享都停在原处。
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const { origin, capture } = useOriginTracker();

  const arriving = usePageTransitionEnds() !== null;
  const mine = view?.tournaments.filter(({ duties }) => duties.length).length ?? 0;
  const tabs = LOBBY_TABS.filter((tab) => tab !== "mine" || mine > 0);
  const active = tabs.find((tab) => tab === params.get(TAB_PARAM)) ?? "running";
  useEffect(() => {
    rememberTournamentLobby(active);
  }, [active]);
  const playing = view?.tournaments.filter((entry) => entry.live > 0).length ?? 0;
  const canCreate = view?.canCreate ?? false;
  const page = (
    <Tabs
      value={active}
      onValueChange={(next) =>
        setParams(next === LOBBY_TABS[0] ? {} : { [TAB_PARAM]: next }, { replace: true })
      }
      className="cee-page h-full min-h-0"
    >
      <CEETournamentShell
        path={TOURNAMENT_LOBBY_PATH}
        title="锦标赛"
        back={BACK}
        actions={
          // 没有办赛权限的人也看得到入口：点开告诉他去哪里申请。
          view ? (
            <Button
              size="sm"
              variant={canCreate ? "default" : "outline"}
              disabled={canCreate && !live}
              onClick={(event) => {
                capture(event);
                setCreating(true);
              }}
            >
              <Plus aria-hidden="true" />
              新建赛事
            </Button>
          ) : null
        }
        nav={
          gone ? null : (
            <CEETournamentTabList
              label="锦标赛大厅"
              active={active}
              tabs={tabs.map((tab) => ({
                value: tab,
                text: LOBBY_TAB_TEXT[tab],
                count:
                  tab === "running"
                    ? { value: playing, label: "个赛事正在打", live: true }
                    : undefined,
              }))}
            />
          )
        }
        stale={view !== null && !live}
        failure={error}
        onRetry={retry}
      >
        {view ? (
          <Content view={view} arriving={arriving} />
        ) : (
          <CEETournamentSync
            error={error}
            gone={gone}
            goneText="锦标赛暂时没有开放。"
            connectingText="正在取赛事"
            placeholder={<EntrySkeletons />}
            back={BACK}
            onRetry={retry}
          />
        )}
      </CEETournamentShell>
      <CEETournamentCreateDialog
        open={creating && canCreate}
        origin={origin}
        onClose={() => setCreating(false)}
      />
      <CEETournamentPermitDialog
        open={creating && !canCreate}
        origin={origin}
        onClose={() => setCreating(false)}
      />
    </Tabs>
  );
  return (
    <CEETournamentWriteContext.Provider value="lobby">{page}</CEETournamentWriteContext.Provider>
  );
}
