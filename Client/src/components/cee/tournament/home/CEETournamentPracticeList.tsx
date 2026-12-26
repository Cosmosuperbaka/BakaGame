import { motion } from "framer-motion";
import { FlaskConical, Users } from "lucide-react";
import type { CEETournamentPracticeEntry } from "@bakagame/shared";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import { optionTappable } from "@/lib/motion/Feedback";
import { tournamentMatchPath } from "@/lib/tournament/Labels";
import { contestedStageCount } from "@/lib/tournament/Locate";
import { practiceSourceName, practiceStatusText } from "@/lib/tournament/Practice";
import { cn } from "@/lib/Utils";
import { CEETournamentLiveDot } from "../CEETournamentMatchCard";
import { CEETournamentMatchName } from "../CEETournamentMatchName";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentSection } from "../CEETournamentShell";

function PracticeCard({ entry }: { entry: CEETournamentPracticeEntry }) {
  const { view } = useCEETournamentScope();
  const navigate = usePageNavigate();
  const name = practiceSourceName(entry.source, contestedStageCount(view.stages));
  const status = practiceStatusText(entry);
  const playing = entry.status === "playing";
  const paused = entry.status === "paused";
  const label = [
    "练习房",
    name.tag,
    name.title,
    status,
    `${entry.occupied} / ${entry.capacity} 席`,
    `由 ${entry.createdBy} 创建`,
  ]
    .filter(Boolean)
    .join("，");
  return (
    <motion.button
      type="button"
      {...optionTappable}
      aria-label={label}
      onClick={() => void navigate(tournamentMatchPath(view.id, entry.matchId))}
      className="flex h-full w-full cursor-pointer flex-col gap-2 rounded-md border bg-card px-3.5 py-3 text-left font-ui text-card-foreground shadow-sm transition-colors hover:border-primary/40"
    >
      <span className="flex w-full items-center gap-2 text-xs tabular-nums">
        <span
          className={cn(
            "flex min-w-0 items-center gap-1.5",
            playing ? "text-primary" : paused ? "text-warning" : "text-muted-foreground"
          )}
        >
          {playing ? (
            <CEETournamentLiveDot />
          ) : (
            <FlaskConical aria-hidden="true" className="size-3.5 shrink-0" />
          )}
          <span className="truncate">{status}</span>
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-1 text-muted-foreground">
          <Users aria-hidden="true" className="size-3.5" />
          {entry.occupied} / {entry.capacity} 席
        </span>
      </span>
      <CEETournamentMatchName name={name} className="w-full text-sm" />
      <span className="min-w-0 truncate text-xs text-muted-foreground">
        由 {entry.createdBy} 创建
      </span>
    </motion.button>
  );
}

/** 赛事页上正在开着的练习房列表：只给名单里的人看，没有房间时不占地方。 */
export function CEETournamentPracticeList() {
  const { self } = useCEETournamentScope();
  const practices = self?.practices ?? [];
  if (!practices.length) return null;
  return (
    <CEETournamentSection title="练习房" hint={`${practices.length} 间 · 不计入赛事`}>
      <ul className="cee-matches grid gap-3">
        {practices.map((entry) => (
          <li key={entry.matchId}>
            <PracticeCard entry={entry} />
          </li>
        ))}
      </ul>
    </CEETournamentSection>
  );
}
