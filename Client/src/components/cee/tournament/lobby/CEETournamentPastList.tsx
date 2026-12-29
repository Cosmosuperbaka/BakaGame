import { ChevronRight, Crown } from "lucide-react";
import { motion } from "framer-motion";
import type { CEETournamentListEntry } from "@bakagame/shared";
import { usePageLinkClick, useSharedElementName } from "@/hooks/UsePageTransition";
import { listContainer, listItem } from "@/lib/motion/Choreography";
import { selectable } from "@/lib/motion/Feedback";
import { isTournamentPagePath, tournamentPath } from "@/lib/tournament/Labels";
import { pastDate, pastSpan } from "@/lib/tournament/Chronicle";
import { dutiesText, entryFormat } from "@/lib/tournament/Lobby";
import { CEETournamentOfficialMark } from "../CEETournamentOfficialMark";

/** 打完的一个赛事：谁赢了是这一行最要紧的。 */
function Row({ entry, spanned }: { entry: CEETournamentListEntry; spanned: boolean }) {
  const path = tournamentPath(entry.id);
  const linkClick = usePageLinkClick();
  const titleName = useSharedElementName("room-title", (pathname) =>
    isTournamentPagePath(pathname, entry.id)
  );
  const duties = dutiesText(entry.duties);
  const champions = entry.tracks.map(({ finishers }) => finishers[0]!.name);
  const facts = [
    entryFormat(entry),
    ...(entry.players ? [`${entry.players} 名选手`] : []),
    ...(duties ? [`你是${duties}`] : []),
  ].filter(Boolean);
  return (
    <motion.li variants={listItem}>
      <motion.a
        href={path}
        onClick={linkClick(path)}
        {...selectable}
        data-spanned={spanned || undefined}
        className="cee-past grid items-center gap-x-4 gap-y-1 py-3 transition-colors hover:bg-primary/5"
      >
        {spanned ? null : (
          <span className="font-ui text-sm text-muted-foreground tabular-nums max-sm:hidden">
            {pastDate(entry).day}
          </span>
        )}
        <span className="min-w-0">
          {spanned ? (
            <span className="block font-ui text-sm text-muted-foreground tabular-nums">
              {pastSpan(entry)}
            </span>
          ) : null}
          <span className="flex items-center gap-2 font-ui text-sm">
            <span
              className="min-w-0 truncate font-serif text-lg font-semibold"
              style={{ viewTransitionName: titleName }}
            >
              {entry.title}
            </span>
            {entry.official && !spanned ? <CEETournamentOfficialMark /> : null}
          </span>
          <span className="block truncate font-ui text-sm text-muted-foreground tabular-nums">
            {facts.join(" · ")}
          </span>
        </span>
        {champions.length ? (
          <span className="flex min-w-0 items-center gap-2 font-serif text-base font-semibold sm:text-lg">
            <Crown aria-hidden="true" className="size-4 shrink-0 text-primary" />
            <span className="sr-only">冠军</span>
            <span className="min-w-0 truncate">{champions.join("、")}</span>
          </span>
        ) : (
          <span className="font-ui text-sm text-muted-foreground">没有决出冠军</span>
        )}
        <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground max-sm:hidden" />
      </motion.a>
    </motion.li>
  );
}

/** 几个打完的赛事，一个一行。 */
export const CEETournamentPastRows = ({
  entries,
  spanned = false,
  arriving = false,
}: {
  entries: readonly CEETournamentListEntry[];
  /** 官方赛事页：没有年月分组，日期写全；整页都是官方的，不再标。 */
  spanned?: boolean;
  /** 经页面过渡到达大厅时跳过入场隐形帧，让浏览器拍到实底的标题快照。 */
  arriving?: boolean;
}) => (
  <motion.ol
    variants={listContainer(entries.length)}
    initial={arriving ? false : "initial"}
    animate="animate"
    className="divide-y border-b"
  >
    {entries.map((entry) => (
      <Row key={entry.id} entry={entry} spanned={spanned} />
    ))}
  </motion.ol>
);

/** 往届赛事，最近的在前，按结束的月份分段；只知道年份的写年份。 */
export function CEETournamentPastList({
  entries,
  arriving = false,
}: {
  entries: readonly CEETournamentListEntry[];
  arriving?: boolean;
}) {
  const sections = new Map<string, CEETournamentListEntry[]>();
  for (const entry of entries) {
    const { section } = pastDate(entry);
    const members = sections.get(section);
    if (members) members.push(entry);
    else sections.set(section, [entry]);
  }
  return (
    <div className="space-y-6">
      {[...sections].map(([section, members]) => (
        <section key={section}>
          <h3 className="border-b pb-2 font-ui text-sm text-muted-foreground tabular-nums">
            {section}
          </h3>
          <CEETournamentPastRows entries={members} arriving={arriving} />
        </section>
      ))}
    </div>
  );
}
