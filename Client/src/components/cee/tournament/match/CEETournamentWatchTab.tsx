import { useEffect } from "react";
import { LogIn, Swords, Tv } from "lucide-react";
import type { CEETournamentMatchEntry } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import { useTabSearchParams } from "@/hooks/UseTabSearchParams";
import { useTabShown } from "@/hooks/UseTabShown";
import { tournamentMatchPath } from "@/lib/tournament/Labels";
import { locateMatch } from "@/lib/tournament/Locate";
import { ownMatches } from "@/lib/tournament/OwnMatches";
import { spotlightMatches } from "@/lib/tournament/Spotlight";
import { useCEEStore } from "@/stores/UseCEEStore";
import { CEETournamentBroadcast } from "./CEETournamentBroadcast";
import { CEETournamentMatchChat } from "./CEETournamentMatchChat";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentEmpty } from "../CEETournamentShell";
import { CEETournamentSync } from "../CEETournamentSync";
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

/** 自己要上场、执裁或转播的那一场从这里进去：进去才算到场，在这里看不算。 */
function EntryCard({ matchId, playing }: { matchId: string; playing: boolean }) {
  const { view } = useCEETournamentScope();
  const navigate = usePageNavigate();
  return (
    <CEETournamentEmpty
      icon={Swords}
      action={
        <Button size="lg" onClick={() => void navigate(tournamentMatchPath(view.id, matchId))}>
          <LogIn aria-hidden="true" />
          进场
        </Button>
      }
    >
      {playing ? "这一场你要上场，进去才算到场。" : "这一场你能执裁或转播，进去才算到场。"}
    </CEETournamentEmpty>
  );
}

/** 观战：上面选一场，下面看它的比分与作答。看的是哪一场写在地址里，可以直接分享。 */
export function CEETournamentWatchTab() {
  const { view, self, own } = useCEETournamentScope();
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
  if (!selected) return <CEETournamentEmpty icon={Tv}>还没有安排对局。</CEETournamentEmpty>;
  const duty = ownMatches(view.matches, self, own).find(({ match }) => match.id === selected.id);
  return (
    <div className="space-y-5">
      {/* 只有一场时没得选，下面的比分板已经写了同样的内容。 */}
      {matches.length > 1 ? (
        <CEETournamentWatchStrip
          selectedId={selected.id}
          onSelect={(match) => setParams({ match }, { replace: true })}
        />
      ) : null}
      {duty ? (
        <EntryCard matchId={selected.id} playing={duty.playing} />
      ) : (
        <Broadcast key={selected.id} match={selected} />
      )}
    </div>
  );
}
