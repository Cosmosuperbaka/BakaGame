import { useScreenIdle } from "@/hooks/UseCEETournamentScreenIdle";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useParams, useSearchParams } from "react-router";
import { MonitorPlay, X } from "lucide-react";
import { Group as SelectGroup } from "@radix-ui/react-select";
import type {
  CEETournamentDrawView,
  CEETournamentSelfView,
  CEETournamentView,
} from "@bakagame/shared";
import { CEEDataSourceContext, tournamentCEEDataSource } from "@/components/cee/CEEDataSource";
import { CEETournamentDrawScreen } from "@/components/cee/tournament/broadcast/CEETournamentDrawScreen";
import { CEETournamentIntervalScreen } from "@/components/cee/tournament/broadcast/CEETournamentIntervalScreen";
import { CEETournamentLiveDot } from "@/components/cee/tournament/CEETournamentMatchCard";
import { CEETournamentSync } from "@/components/cee/tournament/CEETournamentSync";
import { CEETournamentStaleNotice } from "@/components/cee/tournament/CEETournamentStaleNotice";
import {
  useCEETournament,
  useCEETournamentMatch,
} from "@/components/cee/tournament/UseCEETournamentSync";
import { Seo } from "@/components/common/Seo";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import { CEETournamentWriteContext, useCEETournamentAction } from "@/hooks/UseCEETournamentAction";
import { serverNow } from "@/stores/UseServerClock";
import { ownEntrantIds } from "@/lib/tournament/Entrants";
import { ownMatches } from "@/lib/tournament/OwnMatches";
import {
  drawTitle,
  TOURNAMENT_MATCH_STATUS_TEXT,
  tournamentPath,
  tournamentStudioPath,
} from "@/lib/tournament/Labels";
import { locateMatch } from "@/lib/tournament/Locate";
import { hasPlayerView } from "@/lib/tournament/Live";
import {
  parseDirectorGuessView,
  DIRECTOR_GUESS_VIEW_OPTIONS,
  type DirectorGuessView,
} from "@/lib/tournament/CompactGuesses";
import { CEETournamentMatchFeed } from "./CEETournamentScreenPage";
import "@/components/cee/tournament/CEETournamentLive.css";
import "./CEETournamentStudioPage.css";

type Source = { view: CEETournamentView; self: CEETournamentSelfView | null };

function broadcastSources({ view, self }: Source) {
  const mine = new Set(
    ownMatches(view.matches, self, ownEntrantIds(self))
      .filter((m) => m.playing)
      .map((m) => m.match.id)
  );
  const matches = view.matches.filter((m) => !mine.has(m.id));
  const draws = view.stages
    .flatMap((stage) =>
      stage.draws.map((draw) => ({ stage, draw, key: "draw/" + stage.id + "/" + draw.round }))
    )
    .filter(({ draw }) => draw.reveal !== "instant")
    .sort((a, b) => (a.draw.at ?? 0) - (b.draw.at ?? 0));
  return { view, matches, draws };
}

const DRAW_STATUS_TEXT: Record<CEETournamentDrawView["status"], string> = {
  scheduled: "待抽签",
  drawing: "正在抽签",
  done: "抽签完成",
};
const INTERVAL_LABEL = "场间画面";

/** 一个能播的画面：叫什么，走到哪了。 */
interface SourceOption {
  value: string;
  label: string;
  status: string;
  /** 此刻正在进行。 */
  live: boolean;
}
function sourceGroups({ view, matches, draws }: ReturnType<typeof broadcastSources>) {
  const groups: { label: string; options: SourceOption[] }[] = [
    {
      label: "抽签",
      options: draws.map(({ stage, draw, key }) => {
        const title = drawTitle(draw.round, stage);
        return {
          value: key,
          label: stage.name === title ? title : `${stage.name} · ${title}`,
          status: DRAW_STATUS_TEXT[draw.status],
          live: draw.status === "drawing",
        };
      }),
    },
    {
      label: "对局",
      options: matches.map(({ id, title, nodeId, status }) => ({
        value: "match/" + id,
        label: locateMatch(view, { nodeId, matchId: id })?.full ?? title,
        status: TOURNAMENT_MATCH_STATUS_TEXT[status],
        live: status === "live",
      })),
    },
  ];
  return groups.filter(({ options }) => options.length > 0);
}

/** 选哪一路画面。自动跟随时把此刻跟到的那一路写在后面，不用展开就知道在播什么。 */
function SourceSelect({
  value,
  current,
  groups,
  onValueChange,
  onOpenChange,
}: {
  value: string;
  /** 正在播的是哪一路。 */
  current: string;
  groups: ReturnType<typeof sourceGroups>;
  onValueChange: (next: string) => void;
  onOpenChange: (open: boolean) => void;
}) {
  // 鼠标选完时 Radix 主动归还的焦点也可能命中 :focus-visible，让控件一直留在直播里。
  const pointerChoice = useRef(false);
  const markPointer = () => {
    pointerChoice.current = true;
  };
  return (
    <Select value={value} onValueChange={onValueChange} onOpenChange={onOpenChange}>
      <SelectTrigger aria-label="播出画面" className="cee-studio-source">
        <MonitorPlay aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <SelectValue>
          {value === "auto" ? (
            <>
              自动跟随<span className="text-muted-foreground"> · {current}</span>
            </>
          ) : (
            current
          )}
        </SelectValue>
      </SelectTrigger>
      <SelectContent
        side="top"
        align="start"
        className="cee-studio-menu font-ui"
        onPointerDownCapture={markPointer}
        onPointerDownOutside={markPointer}
        onKeyDownCapture={() => {
          pointerChoice.current = false;
        }}
        onCloseAutoFocus={(event) => {
          if (pointerChoice.current) event.preventDefault();
          pointerChoice.current = false;
        }}
      >
        <SelectItem value="auto">自动跟随</SelectItem>
        <SelectItem value="interval">{INTERVAL_LABEL}</SelectItem>
        {groups.map(({ label, options }) => (
          <SelectGroup key={label}>
            <SelectLabel>{label}</SelectLabel>
            {options.map((option) => (
              <SelectItem
                key={option.value}
                value={option.value}
                hint={
                  option.live ? (
                    <span className="flex items-center gap-1.5 text-primary">
                      <CEETournamentLiveDot />
                      {option.status}
                    </span>
                  ) : (
                    option.status
                  )
                }
              >
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}

/** 键盘用完按 Esc 离开导播台，画面里随即不留控件。下拉开着时，这一下先用来收起下拉。 */
function leaveOnEscape(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  if (event.target instanceof HTMLElement) event.target.blur();
}

function LiveFeed({
  tournamentId,
  matchId,
  mode,
  duty,
}: {
  tournamentId: string;
  matchId: string;
  mode: DirectorGuessView;
  /** 导播台上留给「以导播身份转播」的位置。 */
  duty: HTMLElement | null;
}) {
  const {
    view: match,
    live,
    loss,
    error,
    gone,
    retry,
  } = useCEETournamentMatch(tournamentId, matchId);
  const { run, busy } = useCEETournamentAction();
  if (!match)
    return (
      <div className="cee-studio-note">
        <CEETournamentSync
          error={error}
          gone={gone}
          goneText="该场对局已撤下"
          connectingText="正在同步本场比赛"
          onRetry={retry}
        />
      </div>
    );
  if (hasPlayerView(match) && !match.result)
    return (
      <p className="cee-studio-note text-center text-sm text-muted-foreground">
        本场选手不能转播自己的作答。
      </p>
    );
  return (
    <CEEDataSourceContext.Provider value={tournamentCEEDataSource}>
      <div className="flex h-full min-h-0 flex-col gap-3 px-8 py-6">
        <header className="flex items-baseline gap-5">
          <h1 className="min-w-0 truncate font-serif text-3xl font-semibold">
            {match.tournamentTitle}
          </h1>
          <p className="truncate font-serif text-xl text-muted-foreground">
            {[match.stageName, match.title].filter(Boolean).join(" · ")}
          </p>
          <CEETournamentStaleNotice stale={!live} failure={error} onRetry={retry} />
        </header>
        <CEETournamentMatchFeed match={match} loss={loss} viewMode={mode} />
        {match.staffRole === "standby" && !match.result && duty
          ? createPortal(
              <Button
                disabled={!live || busy}
                onClick={() => void run("cee.tournament.matchRole", { matchId, role: "director" })}
              >
                以导播身份转播
              </Button>,
              duty
            )
          : null}
      </div>
    </CEEDataSourceContext.Provider>
  );
}

function Studio({ view, self, notice }: Source & { notice: ReactNode }) {
  const [params, setParams] = useSearchParams();
  const navigate = usePageNavigate();
  const idle = useScreenIdle();
  const [choosing, setChoosing] = useState(false);
  const [duty, setDuty] = useState<HTMLDivElement | null>(null);
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(serverNow()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const sources = useMemo(() => broadcastSources({ view, self }), [view, self]);
  const { matches, draws } = sources;
  const source = params.get("source") ?? "auto";
  const mode = parseDirectorGuessView(params.get("view") ?? "team");
  const patch = (key: string, value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set(key, value);
        return next;
      },
      { replace: true }
    );
  const automatic = source === "auto";
  const match = automatic
    ? matches.find((m) => m.status === "live")
    : matches.find((m) => source === "match/" + m.id);
  const drawing = automatic
    ? (draws.find(({ draw }) => draw.status === "drawing") ??
      draws.find(
        ({ draw }) => draw.status === "scheduled" && draw.at !== null && draw.at - now <= 60000
      ))
    : draws.find((d) => d.key === source);
  const valid = automatic || source === "interval" || !!drawing || !!match;
  const exit = () => void navigate(tournamentPath(view.id, "watch"));
  const groups = useMemo(() => sourceGroups(sources), [sources]);
  const playing = match ? "match/" + match.id : drawing?.key;
  const current =
    groups.flatMap(({ options }) => options).find(({ value }) => value === playing)?.label ??
    INTERVAL_LABEL;
  // 下拉挂在导播台外面，展开时焦点不在台上；正挑着画面就不收。
  const resting = (idle && !choosing) || undefined;
  return (
    <div
      className="cee-screen cee-studio relative h-full min-h-0 overflow-hidden"
      data-idle={resting}
    >
      {/* 排在画面前面：从地址栏按一下 Tab 就到导播台，不用先走完画面里的内容。 */}
      <div className="cee-studio-deck font-ui">
        {notice ? <div className="cee-studio-notice floating-surface">{notice}</div> : null}
        <nav
          aria-label="导播切换"
          className="cee-studio-dock floating-surface shadow-md"
          data-idle={resting}
          onKeyDown={leaveOnEscape}
        >
          <SourceSelect
            value={valid ? source : "interval"}
            current={current}
            groups={groups}
            onValueChange={(next) => void patch("source", next)}
            onOpenChange={setChoosing}
          />
          {match && (
            <SegmentedControl
              aria-label="猜测视角"
              value={mode}
              options={DIRECTOR_GUESS_VIEW_OPTIONS}
              onValueChange={(next) => void patch("view", next)}
            />
          )}
          <div ref={setDuty} className="cee-studio-duty" />
          <Button variant="ghost" className="cee-studio-exit" onClick={exit}>
            <X aria-hidden="true" />
            退出
          </Button>
        </nav>
      </div>
      {match ? (
        <CEETournamentWriteContext.Provider value={{ tournamentId: view.id, matchId: match.id }}>
          <LiveFeed
            key={match.id}
            tournamentId={view.id}
            matchId={match.id}
            mode={mode}
            duty={duty}
          />
        </CEETournamentWriteContext.Provider>
      ) : drawing ? (
        <CEETournamentDrawScreen
          key={drawing.key}
          view={view}
          stage={drawing.stage}
          draw={drawing.draw}
          now={now}
        />
      ) : (
        <CEETournamentIntervalScreen view={view} now={now} />
      )}
    </div>
  );
}

export default function CEETournamentStudioPage() {
  const { tournamentId = "" } = useParams();
  const { view, self, error, gone, retry, live } = useCEETournament(tournamentId);
  return (
    <main className="relative h-full min-h-0 overflow-hidden">
      <Seo
        path={tournamentStudioPath(tournamentId)}
        title={(view?.info.title ?? "赛事") + " · 全局导播"}
        description="赛事场间、对局与抽签直播画面。"
        indexable={false}
      />
      {view ? (
        <Studio
          key={view.id}
          view={view}
          self={self}
          notice={live ? null : <CEETournamentStaleNotice stale failure={error} onRetry={retry} />}
        />
      ) : (
        <div className="cee-studio-note">
          <CEETournamentSync
            error={error}
            gone={gone}
            goneText="这届赛事暂时无法观看"
            connectingText="正在同步赛事"
            back={{ label: "返回赛事", to: tournamentPath(tournamentId) }}
            onRetry={retry}
          />
        </div>
      )}
    </main>
  );
}
