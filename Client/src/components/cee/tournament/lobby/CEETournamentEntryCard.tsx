import type { Ref } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { CEETournamentListEntry, CEETournamentPlaying } from "@bakagame/shared";
import { Badge } from "@/components/ui/Badge";
import { usePageLinkClick, useSharedElementName } from "@/hooks/UsePageTransition";
import { useSecondsLeft } from "@/hooks/UseSecondsLeft";
import { listItem, phaseSwap } from "@/lib/motion/Choreography";
import { optionTappable } from "@/lib/motion/Feedback";
import {
  isTournamentPagePath,
  TOURNAMENT_PHASE_TEXT,
  tournamentPath,
  tournamentWatchPath,
} from "@/lib/tournament/Labels";
import { dutiesText, entryRegistration, outlineSummary } from "@/lib/tournament/Lobby";
import { playingName } from "@/lib/tournament/Locate";
import { playingMatchup } from "@/lib/tournament/Matchup";
import { formatSubstitutionPair } from "@/lib/tournament/Substitutions";
import { formatTournamentWait } from "@/lib/tournament/Time";
import { cn } from "@/lib/Utils";
import { CEETournamentLiveMatch } from "../CEETournamentLiveMatch";
import { CEETournamentOfficialMark } from "../CEETournamentOfficialMark";
import { CEETournamentSpan } from "../CEETournamentSpan";
import { CEETournamentOutline } from "../bracket/CEETournamentOutline";

/** 进行到哪了：开打了没有、还能不能报名、多久以后开始。 */
function Status({ entry }: { entry: CEETournamentListEntry }) {
  const seconds = useSecondsLeft(entry.startAt);
  const registration = entryRegistration(entry);
  return (
    <span className="min-w-0">
      {entry.phase === "running" ? (
        <span className="text-foreground">{TOURNAMENT_PHASE_TEXT.running}</span>
      ) : seconds ? (
        `${formatTournamentWait(seconds * 1000)}后开始`
      ) : (
        "即将开始"
      )}
      {registration ? (
        <span className={cn(registration.open && "text-primary")}> · {registration.text}</span>
      ) : null}
    </span>
  );
}

/** 赛事本身：标题点开后就是赛事页的标题。 */
function Overview({ entry }: { entry: CEETournamentListEntry }) {
  const path = tournamentPath(entry.id);
  const linkClick = usePageLinkClick();
  const titleName = useSharedElementName("room-title", (pathname) =>
    isTournamentPagePath(pathname, entry.id)
  );
  const duties = dutiesText(entry.duties);
  return (
    <a
      href={path}
      onClick={linkClick(path)}
      className="flex min-w-0 flex-col rounded-md p-5 transition-colors hover:bg-primary/5"
    >
      <span className="flex items-center gap-3 font-ui text-sm text-muted-foreground tabular-nums">
        <Status entry={entry} />
        {entry.official ? <CEETournamentOfficialMark /> : null}
        {duties ? (
          <Badge variant="active" className="ml-auto shrink-0">
            {duties}
          </Badge>
        ) : null}
      </span>
      <span
        className="mt-3 line-clamp-2 w-fit max-w-full font-serif text-xl leading-snug font-semibold sm:text-2xl"
        style={{ viewTransitionName: titleName }}
      >
        {entry.title}
      </span>
      <span className="mt-1 flex flex-wrap gap-x-3 pb-4 font-ui text-sm text-muted-foreground tabular-nums">
        <span>
          <CEETournamentSpan startAt={entry.startAt} endAt={entry.endAt} />
        </span>
        {entry.players ? <span>{entry.players} 名选手</span> : null}
      </span>
      <span className="cee-entry-foot flex flex-wrap items-center gap-x-4 gap-y-2 border-t text-sm text-muted-foreground">
        {entry.outline.length ? (
          <>
            <CEETournamentOutline stages={entry.outline} />
            <span className="min-w-0">{outlineSummary(entry.outline)}</span>
          </>
        ) : (
          "赛制还没公布"
        )}
      </span>
    </a>
  );
}

/** 正在打的那一场，点了直接去观战；这一场打完、换成下一场时整块接替。 */
function Playing({
  entry,
  playing,
}: {
  entry: CEETournamentListEntry;
  playing: CEETournamentPlaying;
}) {
  const path = tournamentWatchPath(entry.id, playing.matchId);
  const linkClick = usePageLinkClick();
  const subs = playing.substitutions ?? [];
  const members = new Map<string, readonly string[]>();
  const teamSubs: string[] = [];
  for (const sub of subs) {
    const index = playing.names.findIndex((name) => name === sub.originalLabel);
    if (index >= 0) members.set(String(index), [`替补 · ${sub.label}`]);
    else teamSubs.push(formatSubstitutionPair(sub));
  }
  return (
    <div className="cee-entry-live relative border-t">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.a
          key={playing.matchId}
          variants={phaseSwap}
          initial="initial"
          animate="animate"
          exit="exit"
          href={path}
          onClick={linkClick(path)}
          className="flex h-full flex-col rounded-md p-5 transition-colors hover:bg-primary/5"
        >
          <CEETournamentLiveMatch
            name={playingName(playing, entry.outline)}
            matchup={playingMatchup(playing)}
            members={members.size ? members : undefined}
            footer={teamSubs.length ? `替补：${teamSubs.join("、")}` : null}
            size="md"
            more={entry.live - 1}
          />
        </motion.a>
      </AnimatePresence>
    </div>
  );
}

/** 大厅里没结束的一个赛事。有对局在打的占满一行，一眼看得到谁在赢。 */
export function CEETournamentEntryCard({
  ref,
  entry,
  arriving = false,
}: {
  /** 退场时由外层的列表量它的位置。 */
  ref?: Ref<HTMLLIElement>;
  entry: CEETournamentListEntry;
  /** 经页面过渡到达大厅时跳过入场隐形帧，让浏览器拍到实底的标题快照。 */
  arriving?: boolean;
}) {
  const { playing } = entry;
  return (
    <motion.li
      ref={ref}
      layout="position"
      variants={listItem}
      initial={arriving ? false : "initial"}
      animate="animate"
      exit="exit"
      data-live={playing ? "" : undefined}
    >
      <motion.article
        {...optionTappable}
        className={cn(
          "cee-entry grid h-full rounded-md border bg-card text-card-foreground shadow-sm transition-colors",
          entry.phase === "running" ? "border-primary/50" : "hover:border-primary/40"
        )}
      >
        <Overview entry={entry} />
        {playing ? <Playing entry={entry} playing={playing} /> : null}
      </motion.article>
    </motion.li>
  );
}
