import { motion } from "framer-motion";
import type { CEETournamentMatchEntry } from "@bakagame/shared";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import { optionTappable } from "@/lib/motion/Feedback";
import { matchEntrants } from "@/lib/tournament/Entrants";
import { tournamentWatchPath } from "@/lib/tournament/Labels";
import { locateMatch } from "@/lib/tournament/Locate";
import { matchup } from "@/lib/tournament/Matchup";
import { CEETournamentLiveMatch } from "../CEETournamentLiveMatch";
import { useCEETournamentScope } from "../CEETournamentScope";

/** 正在打的一场，点了直接去观战。 */
export function CEETournamentLiveCard({
  match,
  size,
}: {
  match: CEETournamentMatchEntry;
  /** 只有这一场在打时放大。 */
  size: "md" | "lg";
}) {
  const { view, entrants, own, now } = useCEETournamentScope();
  const navigate = usePageNavigate();
  const found = locateMatch(view, { nodeId: match.nodeId, matchId: match.id });
  const subs = match.substitutions ?? [];
  const members = new Map(
    matchEntrants(match, entrants).map((entry) => {
      const sideSubs = subs.filter((sub) => sub.entrantId === entry.id);
      if (!sideSubs.length) return [entry.id, entry.members] as const;
      if (!entry.members.length) {
        return [entry.id, sideSubs.map((sub) => `替补 · ${sub.label}`)] as const;
      }
      const byOriginal = new Map(sideSubs.map((sub) => [sub.originalLabel, sub]));
      return [
        entry.id,
        entry.members.map((name) => {
          const sub = byOriginal.get(name);
          return sub ? `${sub.label}（代 ${sub.originalLabel}）` : name;
        }),
      ] as const;
    })
  );
  return (
    <motion.button
      type="button"
      {...optionTappable}
      onClick={() => void navigate(tournamentWatchPath(view.id, match.id))}
      className="flex h-full w-full cursor-pointer flex-col rounded-md border border-primary/50 bg-card px-5 pt-3 pb-5 text-card-foreground shadow-sm transition-colors hover:bg-primary/5"
    >
      <CEETournamentLiveMatch
        name={found?.name ?? { tag: null, title: match.title }}
        matchup={matchup(match, entrants, now, found?.node?.up)}
        size={size}
        own={own}
        members={members}
      />
    </motion.button>
  );
}
