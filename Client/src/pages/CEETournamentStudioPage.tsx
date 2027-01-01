import { useScreenIdle } from "@/hooks/UseCEETournamentScreenIdle";
import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { X } from "lucide-react";
import type { CEETournamentView, CEETournamentSelfView } from "@bakagame/shared";
import { CEEDataSourceContext, tournamentCEEDataSource } from "@/components/cee/CEEDataSource";
import { CEETournamentDrawScreen } from "@/components/cee/tournament/broadcast/CEETournamentDrawScreen";
import { CEETournamentIntervalScreen } from "@/components/cee/tournament/broadcast/CEETournamentIntervalScreen";
import { CEETournamentSync } from "@/components/cee/tournament/CEETournamentSync";
import { CEETournamentStaleNotice } from "@/components/cee/tournament/CEETournamentStaleNotice";
import {
  useCEETournament,
  useCEETournamentMatch,
} from "@/components/cee/tournament/UseCEETournamentSync";
import { Seo } from "@/components/common/Seo";
import { Button } from "@/components/ui/Button";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import { CEETournamentWriteContext, useCEETournamentAction } from "@/hooks/UseCEETournamentAction";
import { serverNow } from "@/stores/UseServerClock";
import { ownEntrantIds } from "@/lib/tournament/Entrants";
import { ownMatches } from "@/lib/tournament/OwnMatches";
import { drawTitle, tournamentPath, tournamentStudioPath } from "@/lib/tournament/Labels";
import { hasPlayerView } from "@/lib/tournament/Live";
import {
  parseDirectorGuessView,
  DIRECTOR_GUESS_VIEW_OPTIONS,
  type DirectorGuessView,
} from "@/lib/tournament/CompactGuesses";
import { CEETournamentMatchFeed } from "./CEETournamentScreenPage";
import "@/components/cee/tournament/CEETournamentLive.css";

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
  return { matches, draws };
}

function LiveFeed({
  tournamentId,
  matchId,
  mode,
}: {
  tournamentId: string;
  matchId: string;
  mode: DirectorGuessView;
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
      <CEETournamentSync
        error={error}
        gone={gone}
        goneText="该场对局已撤下"
        connectingText="正在同步本场比赛"
        onRetry={retry}
      />
    );
  if (hasPlayerView(match) && !match.result)
    return <p className="m-auto">本场选手不能转播自己的作答。</p>;
  return (
    <CEEDataSourceContext.Provider value={tournamentCEEDataSource}>
      <div className="flex h-full min-h-0 flex-col gap-4 px-8 py-6">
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
        {match.staffRole === "standby" && (
          <div className="cee-studio-role">
            <Button
              size="sm"
              disabled={!live || busy}
              onClick={() => void run("cee.tournament.matchRole", { matchId, role: "director" })}
            >
              以导播身份转播
            </Button>
          </div>
        )}
      </div>
    </CEEDataSourceContext.Provider>
  );
}

function Studio({ view, self }: Source) {
  const [params, setParams] = useSearchParams();
  const navigate = usePageNavigate();
  const idle = useScreenIdle();
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(serverNow()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const { matches, draws } = broadcastSources({ view, self });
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
  return (
    <div
      className="cee-screen relative h-full min-h-0 overflow-hidden bg-background"
      data-idle={idle || undefined}
    >
      <nav
        aria-label="导播切换"
        className="cee-screen-controls max-w-[calc(100%-2rem)] flex-wrap font-ui"
        data-idle={idle || undefined}
      >
        <select
          className="max-w-[min(22rem,65vw)] rounded-md bg-panel px-3 py-2 text-sm"
          aria-label="播出画面"
          value={valid ? source : "interval"}
          onChange={(e) => {
            void patch("source", e.target.value);
            e.target.blur();
          }}
        >
          <option value="auto">自动跟随</option>
          <option value="interval">场间画面</option>
          {draws.map(({ stage, draw, key }) => (
            <option value={key} key={key}>
              {stage.name} · {drawTitle(draw.round, stage)}
            </option>
          ))}
          {matches.map((m, i) => (
            <option value={"match/" + m.id} key={m.id}>
              第 {i + 1} 场 · {m.title}
            </option>
          ))}
        </select>
        {match && (
          <select
            aria-label="猜测视角"
            className="rounded-md bg-panel px-3 py-2 text-sm"
            value={mode}
            onChange={(e) => {
              void patch("view", e.target.value);
              e.target.blur();
            }}
          >
            {DIRECTOR_GUESS_VIEW_OPTIONS.map((o) => (
              <option value={o.value} key={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        )}
        <Button variant="ghost" size="sm" onClick={exit}>
          <X aria-hidden="true" />
          退出
        </Button>
      </nav>
      {match ? (
        <CEETournamentWriteContext.Provider value={{ tournamentId: view.id, matchId: match.id }}>
          <LiveFeed key={match.id} tournamentId={view.id} matchId={match.id} mode={mode} />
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
        <Studio key={view.id} view={view} self={self} />
      ) : (
        <CEETournamentSync
          error={error}
          gone={gone}
          goneText="这届赛事暂时无法观看"
          connectingText="正在同步赛事"
          back={{ label: "返回赛事", to: tournamentPath(tournamentId) }}
          onRetry={retry}
        />
      )}
      {view && !live && (
        <div className="absolute bottom-3 left-4">
          <CEETournamentStaleNotice stale failure={error} onRetry={retry} />
        </div>
      )}
    </main>
  );
}
