import { useEffect } from "react";
import { LogIn, Tv } from "lucide-react";
import type { CEETournamentMatchEntry } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import { useTabSearchParams } from "@/hooks/UseTabSearchParams";
import { useTabShown } from "@/hooks/UseTabShown";
import {
  TOURNAMENT_MATCH_STATUS_TEXT,
  tournamentMatchPath,
  tournamentStudioPath,
} from "@/lib/tournament/Labels";
import { locateMatch } from "@/lib/tournament/Locate";
import { awardText, matchDetailLines, matchup } from "@/lib/tournament/Matchup";
import { ownMatches } from "@/lib/tournament/OwnMatches";
import { spotlightMatches } from "@/lib/tournament/Spotlight";
import { useCEEStore } from "@/stores/UseCEEStore";
import { CEETournamentBroadcast } from "./CEETournamentBroadcast";
import { CEETournamentMatchChat } from "./CEETournamentMatchChat";
import { CEETournamentLiveDot } from "../CEETournamentMatchCard";
import { CEETournamentMatchName } from "../CEETournamentMatchName";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentEmpty } from "../CEETournamentShell";
import { CEETournamentSpan } from "../CEETournamentSpan";
import { CEETournamentSync } from "../CEETournamentSync";
import { CEETournamentMatchScore } from "../matchDialog/CEETournamentMatchScore";
import { CEETournamentWatchStrip } from "./CEETournamentWatchStrip";
import { useCEETournamentMatch } from "../UseCEETournamentSync";

function Broadcast({ match: { id, title: fallback, nodeId } }: { match: CEETournamentMatchEntry }) {
  const { view } = useCEETournamentScope();
  const { view: match, loss, error, gone, retry } = useCEETournamentMatch(view.id, id);
  const found = locateMatch(view, { nodeId, matchId: id });
  // 没能重新打开的旧赛况不再更新：换成原因与重试，免得被当成实时的看。
  if (!match || error)
    return (
      <CEETournamentSync
        error={error}
        gone={gone}
        goneText="这场对局已经被主办方撤掉。"
        connectingText="正在打开这场对局"
        onRetry={retry}
      />
    );
  const name = found?.name ?? { tag: null, title: fallback };
  return (
    <div className="space-y-4">
      <CEETournamentBroadcast match={match} loss={loss} name={name} />
      <CEETournamentMatchChat match={match} />
    </div>
  );
}

/** 只看赛事页已推来的公开比分。订阅正式对局会把选手或工作人员算作到场。 */
function EntryCard({ match, playing }: { match: CEETournamentMatchEntry; playing: boolean }) {
  const { view, entrants, now, openMatch } = useCEETournamentScope();
  const navigate = usePageNavigate();
  const target = { nodeId: match.nodeId, matchId: match.id };
  const found = locateMatch(view, target);
  const shown = matchup(match, entrants, now, found?.node?.up);
  const live = match.status === "live";
  const finished = match.result !== null;
  const delayed = match.status === "waiting" && now > match.startAt;
  return (
    <section aria-label="场外赛况" className="rounded-md border bg-panel">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b px-4 py-3">
        <CEETournamentMatchName name={found?.name ?? { tag: null, title: match.title }} />
        <span className="flex items-center gap-1.5 text-sm tabular-nums">
          {live ? <CEETournamentLiveDot /> : null}
          {live && match.live ? shown.caption : TOURNAMENT_MATCH_STATUS_TEXT[match.status]}
        </span>
      </header>
      <div className="space-y-3 px-4 py-4">
        <CEETournamentMatchScore
          matchup={shown}
          lines={matchDetailLines(match, shown, entrants)}
          games={match.result?.games ?? []}
        />
        {match.result?.reason === "awarded" ? (
          <p className="text-sm">{awardText(shown, match.result.note)}</p>
        ) : null}
        <p className="text-center text-sm text-muted-foreground tabular-nums">
          {delayed ? (
            shown.caption
          ) : (
            <CEETournamentSpan startAt={match.startAt} endAt={match.endAt} />
          )}
        </p>
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3">
        <p className="text-sm text-muted-foreground">
          {finished
            ? "本场已结束，可查看完整赛果。"
            : playing
              ? "这一场你要上场，进去才算到场。"
              : "这里仅看公开赛况，不计入到场。"}
        </p>
        <div className="flex gap-2 max-sm:w-full">
          <Button
            variant="outline"
            className="max-sm:flex-1"
            onClick={(event) => openMatch(target, event)}
          >
            对局详情
          </Button>
          <Button
            className="max-sm:flex-1"
            onClick={() => void navigate(tournamentMatchPath(view.id, match.id))}
          >
            <LogIn aria-hidden="true" />
            {finished ? "打开对局页" : "进场"}
          </Button>
        </div>
      </footer>
    </section>
  );
}

/** 观战：上面选一场，下面看它的比分与作答。看的是哪一场写在地址里，可以直接分享。 */
export function CEETournamentWatchTab() {
  const { view, self, own } = useCEETournamentScope();
  const navigate = usePageNavigate();
  const shown = useTabShown();
  const [params, setParams] = useTabSearchParams();
  const { live, next, past } = spotlightMatches(view.matches);
  const matches = [...live, ...next, ...past];
  const asked = params.get("match");
  const found = matches.find(({ id }) => id === asked);
  const selected = found ?? matches[0];
  // 没指定的挑一场，指定的已经删掉的换一场；挑好就写进地址钉住：它打完了、别的先开打都不会忽然跳走。
  const settled = found || !shown ? undefined : selected?.id;
  useEffect(() => {
    if (settled === undefined) return;
    if (asked !== null) useCEEStore.getState().showToast("这一场已经删掉了，换到别的场次", "info");
    setParams({ match: settled }, { replace: true });
  }, [settled, asked, setParams]);
  const studio = (
    <div className="flex justify-end">
      <Button variant="outline" onClick={() => void navigate(tournamentStudioPath(view.id))}>
        <Tv aria-hidden="true" />
        全局导播
      </Button>
    </div>
  );
  if (!selected)
    return (
      <>
        {studio}
        <CEETournamentEmpty icon={Tv}>还没有安排对局。</CEETournamentEmpty>
      </>
    );
  const duty = ownMatches(view.matches, self, own).find(({ match }) => match.id === selected.id);
  return (
    <div className="space-y-5">
      {studio}
      {/* 只有一场时没得选，下面的比分板已经写了同样的内容。 */}
      {matches.length > 1 ? (
        <CEETournamentWatchStrip
          selectedId={selected.id}
          onSelect={(match) => setParams({ match }, { replace: true })}
        />
      ) : null}
      {self?.enter.includes(selected.id) ? (
        <EntryCard match={selected} playing={duty?.playing ?? false} />
      ) : (
        <Broadcast key={selected.id} match={selected} />
      )}
    </div>
  );
}
