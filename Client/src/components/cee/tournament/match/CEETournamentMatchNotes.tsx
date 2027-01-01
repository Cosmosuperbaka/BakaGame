import { useId, useState } from "react";
import { ChartColumn, Gavel, Lock, ScrollText } from "lucide-react";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { CollapsibleRegion, DisclosureChevron } from "@/components/ui/Collapsible";
import { contestOf } from "@/lib/tournament/Rules";
import { matchStatTeams } from "@/lib/tournament/Stats";
import { CEETournamentRuleBoard } from "../CEETournamentRuleBoard";
import { CEETournamentMatchStats } from "../stats/CEETournamentMatchStats";
import { CEETournamentReplayButton } from "../replay/CEETournamentReplayButton";
import { CEETournamentRulingLog } from "./CEETournamentRulingLog";

type Note = "stats" | "bans" | "rules" | "rulings";

/** 一方已锁的作品系列；看不到对手的就说看不到。 */
export function CEETournamentBans({ bans }: { bans: readonly string[] | null }) {
  if (!bans) return <p className="text-sm text-muted-foreground">打完之前看不到对手锁了哪些。</p>;
  if (!bans.length) return <p className="text-sm text-muted-foreground">还没有锁系列。</p>;
  return (
    <ul className="flex flex-wrap gap-1">
      {bans.map((name) => (
        <li key={name} className="max-w-full">
          <Badge variant="muted" size="sm" className="max-w-full">
            <span className="truncate">{name}</span>
          </Badge>
        </li>
      ))}
    </ul>
  );
}

function BansNote({ match }: { match: CEETournamentMatchView }) {
  return (
    <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
      {match.entrants.map(({ id, name, bans }) => (
        <section key={id} className="min-w-0 space-y-2">
          <h4 className="truncate text-sm font-semibold">{name}</h4>
          <CEETournamentBans bans={bans} />
        </section>
      ))}
    </div>
  );
}

/** 本场规则。 */
export const CEETournamentMatchRules = ({
  match: { rules, entrants },
}: {
  match: CEETournamentMatchView;
}) => <CEETournamentRuleBoard rules={rules} contest={contestOf(entrants.length)} heading="h4" />;

/**
 * 次要的信息收在比分板下面，点开才看：各人的数据、双方锁了哪些系列、本场按什么规则打、裁过什么。
 * 第一题之前没有别的可看，规则直接摊开；打完了先看各人打得怎么样，旁边是回放的入口。
 * 主持与转播的人早就知道规则，屏幕留给要操作的东西，规则先收着。
 */
export function CEETournamentMatchNotes({
  match,
  staff = false,
  playing = false,
  replay = false,
}: {
  match: CEETournamentMatchView;
  /** 看的人是来主持或转播的。 */
  staff?: boolean;
  /** 正在作答的选手：本方锁了哪些系列在作答旁边一直列着，这里不再放一份。 */
  playing?: boolean;
  /** 已经在放回放了。 */
  replay?: boolean;
}) {
  const id = useId();
  const [chosen, setChosen] = useState<Note | null | undefined>(undefined);
  const { rules, entrants, seats, question, result, stats, rulings } = match;
  // 单人席位的参赛方就是原选手，临时换人仍按个人赛展示。
  const teamMatch = seats.some(({ id, original, entrantId }) => (original?.id ?? id) !== entrantId);
  const played = (stats?.lines.length ?? 0) > 0;
  const fallback = result && played ? "stats" : staff || question || result ? null : "rules";
  const open = chosen === undefined ? fallback : chosen;
  const counts = entrants.flatMap(({ bans }) => (bans ? [bans.length] : []));
  const locks = !playing && rules.scoring.bans !== null && counts.some((count) => count > 0);
  const toggles = [
    ...(played ? [{ note: "stats" as const, icon: ChartColumn, text: "本场数据" }] : []),
    ...(locks
      ? [{ note: "bans" as const, icon: Lock, text: `已锁系列 ${counts.join(" : ")}` }]
      : []),
    { note: "rules" as const, icon: ScrollText, text: "本场规则" },
    ...(rulings.length
      ? [{ note: "rulings" as const, icon: Gavel, text: `裁判记录 ${rulings.length}` }]
      : []),
  ];
  return (
    <div>
      <div className="flex flex-wrap items-center gap-1">
        {toggles.map(({ note, icon: Icon, text }) => (
          <Button
            key={note}
            variant="ghost"
            size="sm"
            aria-expanded={open === note}
            aria-controls={`${id}-${note}`}
            className="text-muted-foreground tabular-nums aria-expanded:text-foreground max-sm:px-1.5"
            onClick={() => setChosen(open === note ? null : note)}
          >
            <Icon aria-hidden="true" />
            {text}
            <DisclosureChevron open={open === note} />
          </Button>
        ))}
        {result && question && !replay ? (
          <CEETournamentReplayButton
            tournamentId={match.tournamentId}
            matchId={match.id}
            variant="outline"
            size="sm"
            className="ml-auto"
          />
        ) : null}
      </div>
      <CollapsibleRegion open={open === "stats"} id={`${id}-stats`}>
        <div className="px-3 pt-2 pb-3">
          {stats ? (
            <CEETournamentMatchStats
              stats={stats}
              teams={teamMatch ? matchStatTeams(entrants, result, match.board.rows) : null}
              nameOf={(id) => seats.find((seat) => seat.id === id)?.label}
              subNoteOf={(id) => {
                const orig = seats.find((seat) => seat.id === id)?.original;
                return orig ? `代 ${orig.label}` : undefined;
              }}
              finished={result !== null}
              exhibition={match.exhibition || Boolean(match.practice)}
            />
          ) : null}
        </div>
      </CollapsibleRegion>
      <CollapsibleRegion open={open === "bans"} id={`${id}-bans`}>
        <div className="px-3 pt-2 pb-3">
          <BansNote match={match} />
        </div>
      </CollapsibleRegion>
      <CollapsibleRegion open={open === "rules"} id={`${id}-rules`}>
        <div className="px-3 pt-4 pb-3">
          <CEETournamentMatchRules match={match} />
        </div>
      </CollapsibleRegion>
      <CollapsibleRegion open={open === "rulings"} id={`${id}-rulings`}>
        <div className="px-3 pt-2 pb-3">
          <CEETournamentRulingLog match={match} />
        </div>
      </CollapsibleRegion>
    </div>
  );
}
