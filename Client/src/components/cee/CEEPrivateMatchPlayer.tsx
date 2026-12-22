import { CEEPrivateCorrectMark } from "./CEEPrivateCorrectMark";
import { useEffect, useMemo, useRef, useState } from "react";
import { Crosshair, History, Trophy } from "lucide-react";

import { CEEDataSourceContext } from "./CEEDataSource";
import { CEEPrivateGuessClues } from "./CEEPrivateGuessClues";
import { privateDuelTeamNames } from "@/lib/CEEPrivateDuelView";
import { PhaseHeader } from "@/components/common/PhaseHeader";
import { CEEFeedbackTable } from "./CEEFeedbackTable";
import { CEECharacterImage } from "./CEECharacterImage";
import { CEESearch } from "./CEESearch";
import {
  createOfflineTournamentSource,
  type TournamentPublicCharacter,
  type TournamentSearchSource,
} from "./CEEPrivateCatalog";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import {
  useCEEPrivateMatchPlayer,
  type PrivateMatchPlayerView,
} from "@/hooks/UseCEEPrivateMatchPlayer";
import type { CEEPrivateQualifierView } from "@/lib/CEEPrivateQualifierView";
import { CEEPrivateMatchPause } from "./CEEPrivateMatchPause";

import { CEEPrivateDuelScoreboard } from "./CEEPrivateDuelScoreboard";
import { CEEPrivateQualifierScoreboard } from "./CEEPrivateQualifierScoreboard";

const PHASE = { before: "等待开赛", open: "比赛进行中", draining: "比赛收尾中", archive: "已归档" };

function qualifierReadOnly(qualifier?: CEEPrivateQualifierView): string | null {
  if (!qualifier) return null;
  if (qualifier.ownStatus === "eliminated") return "已淘汰，仅可查看赛事进度。";
  if (qualifier.phase === "finished") return "比赛已结束。";
  if (qualifier.ownStatus === "waiting") return "已晋级，等待加赛结束。";
  if (qualifier.ownStatus !== "competing") return "当前无法作答。";
  return null;
}

function OfficialMatchScore({ view }: { view: PrivateMatchPlayerView | null }) {
  if (view?.qualifier) return <CEEPrivateQualifierScoreboard qualifier={view.qualifier} />;
  return view?.duel ? <CEEPrivateDuelScoreboard duel={view.duel} /> : null;
}

function mayOfficiate(view: PrivateMatchPlayerView | null): boolean {
  return Boolean(
    view &&
    view.role !== "player" &&
    view.qualifier?.phase !== "finished" &&
    view.duel?.phase !== "finished" &&
    view.matchPhase === "open" &&
    view.phase !== "guessing" &&
    !view.pause
  );
}

function ConnectionState({
  status,
  reconnect,
}: {
  status: ReturnType<typeof useCEEPrivateMatchPlayer>["status"];
  reconnect: () => void;
}) {
  return (
    <>
      {status === "connecting" && <p role="status">正在连接比赛…</p>}
      {status === "offline" && (
        <div className="space-y-2">
          <p role="status">连接已断开。重新连接后会恢复原席位和本题进度。</p>
          <Button type="button" onClick={reconnect}>
            重新连接
          </Button>
        </div>
      )}
    </>
  );
}

type HistoryRow = NonNullable<PrivateMatchPlayerView["history"]>[number];
function GuessRecord({
  row,
  index,
  lookup,
}: {
  row: HistoryRow;
  index: number;
  lookup: TournamentSearchSource["findPublicGuess"];
}) {
  const [image, setImage] = useState<{
    label: string;
    lookup: TournamentSearchSource["findPublicGuess"];
    character: TournamentPublicCharacter | undefined;
  }>();
  const character =
    image?.label === row.label && image.lookup === lookup ? image.character : undefined;
  useEffect(() => {
    let live = true;
    if (lookup)
      void lookup(row.label)
        .then((value) => {
          if (live) setImage({ label: row.label, lookup, character: value });
        })
        .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [row.label, lookup]);
  return (
    <li className="flex flex-wrap items-center gap-3 px-3 py-2.5">
      <span className="text-xs tabular-nums text-muted-foreground">
        {String(index + 1).padStart(2, "0")}
      </span>
      {character && <CEECharacterImage character={character} className="size-10 rounded-lg" />}
      <strong className="min-w-20 text-sm">{row.label}</strong>
      {row.correct ? <CEEPrivateCorrectMark /> : <CEEPrivateGuessClues row={row} />}
    </li>
  );
}
function GuessHistory({
  history,
  lookup,
}: {
  history: PrivateMatchPlayerView["history"];
  lookup: TournamentSearchSource["findPublicGuess"];
}) {
  if (!history?.length) return <CEEFeedbackTable guesses={[]} />;
  return (
    <section className="space-y-3 border-t pt-4" aria-label="我的猜测">
      <h3 className="flex items-center gap-2 font-serif text-lg font-semibold">
        <History className="size-4 text-muted-foreground" aria-hidden="true" />
        猜测记录
      </h3>
      <ol className="divide-y rounded-lg border">
        {history.map((row, index) => (
          <GuessRecord key={index} row={row} index={index} lookup={lookup} />
        ))}
      </ol>
    </section>
  );
}
function MatchHeading({ view }: { view: PrivateMatchPlayerView | null }) {
  return (
    <div className="space-y-2">
      <PhaseHeader
        icon={view?.phase === "guessing" ? Crosshair : Trophy}
        title={view?.roundNumber ? "第 " + view.roundNumber + " 题" : "锦标赛"}
      />
      <div className="flex justify-center gap-2">
        <Badge variant="subtle">锦标赛</Badge>
        {view && <Badge variant="outline">{PHASE[view.matchPhase]}</Badge>}
      </div>
    </div>
  );
}

/** A monotonic display only: server acceptance/timeout never depends on browser time. */
function RoundTimer({ deadline, serverNow }: { deadline: number; serverNow: number }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = performance.now();

    const timer = window.setInterval(() => setElapsed(performance.now() - start), 250);
    return () => window.clearInterval(timer);
  }, [deadline, serverNow]);
  const seconds = Math.max(0, Math.ceil((deadline - serverNow - elapsed) / 1000));
  return (
    <p className="text-center text-sm tabular-nums" aria-label="本题剩余时间">
      {seconds
        ? `本题剩余 ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
        : "等待服务器结算"}
    </p>
  );
}

function MatchRoundTimer({ view }: { view: PrivateMatchPlayerView | null }) {
  if (
    !view?.canGuess ||
    view.pause ||
    view.phase !== "guessing" ||
    typeof view.roundDeadlineAt !== "number" ||
    !Number.isSafeInteger(view.roundDeadlineAt) ||
    typeof view.serverNow !== "number" ||
    !Number.isSafeInteger(view.serverNow)
  )
    return null;
  return (
    <RoundTimer
      key={view.roundId + ":" + view.roundDeadlineAt + ":" + view.serverNow}
      deadline={view.roundDeadlineAt}
      serverNow={view.serverNow}
    />
  );
}

/** Explicitly embedded by a fixed match host; no links into public CEE rooms. */
export function CEEPrivateMatchPlayer({ matchId }: { matchId: string }) {
  return <PrivateMatchPlayerConnection key={matchId} matchId={matchId} />;
}

function PlayerControls({
  view,
  source,
  offlineCatalog,
  canGuess,
  submitCharacter,
}: {
  view: PrivateMatchPlayerView;
  source: TournamentSearchSource;
  offlineCatalog: boolean;
  canGuess: boolean;
  submitCharacter: (id: number) => Promise<boolean>;
}) {
  return (
    <>
      <div className="flex flex-wrap gap-3 text-sm">
        <Badge variant="outline">
          {view.duel?.ownSide === 0 || view.duel?.ownSide === 1
            ? privateDuelTeamNames(view.duel)[view.duel.ownSide] + "选手"
            : "参赛选手"}
        </Badge>
        <span>已猜 {view.attempts ?? 0} 次</span>
      </div>
      {canGuess ? (
        <div className="space-y-2">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <Crosshair className="size-4 text-primary" aria-hidden="true" />
            猜角色
          </h3>
          <CEESearch
            key={view.roundId}
            allowSubjects={offlineCatalog}
            agentControlPrefix="cee.tournament.guess"
            onSelect={(character) => submitCharacter(character.id)}
          />
        </div>
      ) : !view.pause ? (
        <p>{view.phase === "guessing" ? "本席位当前不能提交，等待其他选手。" : "等待下一题。"}</p>
      ) : null}
      <GuessHistory history={view.history} lookup={source.findPublicGuess} />
    </>
  );
}

function PrivateMatchPlayerConnection({ matchId }: { matchId: string }) {
  const { view, searchCharacters, submitCharacter, status, pending, notice, send, reconnect } =
    useCEEPrivateMatchPlayer(matchId);
  const searchRef = useRef(searchCharacters);
  useEffect(() => {
    searchRef.current = searchCharacters;
  }, [searchCharacters]);
  const offlineCatalog = import.meta.env.VITE_CEE_TOURNAMENT_OFFLINE_CATALOG === "true";
  const source = useMemo<TournamentSearchSource>(() => {
    const prefix = "cee-tournament-" + matchId;
    if (offlineCatalog) return createOfflineTournamentSource(prefix);
    return {
      cacheKeyPrefix: prefix,
      searchCharacters: async (keyword) =>
        (await searchRef.current(keyword)).map(({ id, label }) => ({
          id,
          name: label,
          nameCn: label,
        })),
      searchSubjects: async () => [],
      loadSubjectCharacters: async () => [],
      characterImage: async () => undefined,
      subjectImage: async () => undefined,
    };
  }, [matchId, offlineCatalog]);
  const readOnly = qualifierReadOnly(view?.qualifier);
  const canGuess = Boolean(view?.canGuess && view.roundId && !readOnly && !view.pause);
  const open = () => send({ operation: "open" });
  return (
    <CEEDataSourceContext.Provider value={source}>
      <Card className="mx-auto w-full max-w-3xl space-y-5 p-4 sm:p-6" aria-label="猜猜呗比赛房间">
        <MatchHeading view={view} />
        <MatchRoundTimer view={view} />
        <ConnectionState status={status} reconnect={reconnect} />
        <OfficialMatchScore view={view} />
        {view?.pause ? <CEEPrivateMatchPause pause={view.pause} /> : null}
        {view?.role === "player" && readOnly ? <p role="status">{readOnly}</p> : null}
        {view?.role === "player" && !readOnly ? (
          <PlayerControls
            view={view}
            source={source}
            offlineCatalog={offlineCatalog}
            canGuess={canGuess}
            submitCharacter={submitCharacter}
          />
        ) : mayOfficiate(view) ? (
          <Button type="button" disabled={pending} onClick={open}>
            {view?.roundNumber ? "下一题" : "开题"}
          </Button>
        ) : null}
        {notice && <p role="status">{notice}</p>}
      </Card>
    </CEEDataSourceContext.Provider>
  );
}
