import { motion } from "framer-motion";
import type { CEETournamentListEntry, CEETournamentTrackFinishers } from "@bakagame/shared";
import { RankMark } from "@/components/common/RankMark";
import { usePageLinkClick, useSharedElementName } from "@/hooks/UsePageTransition";
import { listContainer, listItem } from "@/lib/motion/Choreography";
import { optionTappable } from "@/lib/motion/Feedback";
import { pastSpan } from "@/lib/tournament/Chronicle";
import { isTournamentPagePath, tournamentPath } from "@/lib/tournament/Labels";
import { entryFormat } from "@/lib/tournament/Lobby";
import { finisherPodium, pointsText } from "@/lib/tournament/Podium";
import { cn } from "@/lib/Utils";
import { CEETournamentPodium } from "../CEETournamentPodium";
import { CEETournamentPastRows } from "./CEETournamentPastList";

type Finishers = CEETournamentTrackFinishers["finishers"];

/** 哪一届、什么时候、怎么打、多少人。标题的链接铺满整张卡。 */
function Heading({ entry, lead = false }: { entry: CEETournamentListEntry; lead?: boolean }) {
  const path = tournamentPath(entry.id);
  const linkClick = usePageLinkClick();
  const titleName = useSharedElementName("room-title", (pathname) =>
    isTournamentPagePath(pathname, entry.id)
  );
  const format = entryFormat(entry);
  return (
    <div className="min-w-0">
      <p className="font-ui text-sm text-muted-foreground tabular-nums">{pastSpan(entry)}</p>
      <h3
        className={cn(
          "mt-1 font-serif leading-snug font-semibold text-balance",
          lead ? "text-2xl sm:text-4xl" : "text-xl sm:text-2xl"
        )}
      >
        <a href={path} onClick={linkClick(path)} className="cee-card-link">
          <span className="inline-block max-w-full" style={{ viewTransitionName: titleName }}>
            {entry.title}
          </span>
        </a>
      </h3>
      <p
        className={cn(
          "cee-names font-ui text-sm text-muted-foreground tabular-nums",
          lead ? "mt-3 leading-relaxed" : "mt-1"
        )}
      >
        {format}
        {/* 折行时间隔号留在上一行。 */}
        {format && entry.players ? "\u00a0· " : null}
        {entry.players ? <span className="whitespace-nowrap">{entry.players} 名选手</span> : null}
      </p>
    </div>
  );
}

/** 前三名以外的几名：一行小字，名次、名字、得分。 */
function Rest({ finishers }: { finishers: Finishers }) {
  if (!finishers.length) return null;
  return (
    <ol className="flex flex-wrap gap-x-4 gap-y-1 font-ui text-sm tabular-nums">
      {finishers.map(({ rank, name, points }, index) => (
        <li key={index} className="flex max-w-full items-baseline gap-1.5">
          <span className="font-serif text-muted-foreground">{rank}</span>
          <span className="truncate">{name}</span>
          {points === null ? null : (
            <span className="shrink-0 text-xs text-muted-foreground">{points}</span>
          )}
        </li>
      ))}
    </ol>
  );
}

/** 一条赛程的前几名：冠军一整行，二三名并排，其余一行小字。 */
function Track({ track: { title, finishers } }: { track: CEETournamentTrackFinishers }) {
  const [champion, ...others] = finishers;
  const medals = others.filter(({ rank }) => rank <= 3);
  if (!champion) return null;
  return (
    <section className="space-y-3">
      {title ? (
        <h4 className="font-ui text-sm font-semibold text-muted-foreground">{title}</h4>
      ) : null}
      <div className="flex items-center gap-3">
        <RankMark rank={champion.rank} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-serif text-2xl leading-snug font-semibold">{champion.name}</p>
          {champion.members.length ? (
            <p className="truncate text-sm text-muted-foreground">{champion.members.join("、")}</p>
          ) : null}
        </div>
        {champion.points === null ? null : (
          <p className="shrink-0 font-ui text-sm text-muted-foreground tabular-nums">
            {pointsText(champion.points)}
          </p>
        )}
      </div>
      {medals.length ? (
        <ol className="grid grid-cols-2 gap-x-4 gap-y-2">
          {medals.map(({ rank, name, members, points }, index) => {
            const line = members.length ? members.join("、") : pointsText(points);
            return (
              <li key={index} className="flex min-w-0 items-center gap-2.5">
                <RankMark rank={rank} />
                <div className="min-w-0">
                  <p className="truncate font-serif text-base font-semibold">{name}</p>
                  {line ? (
                    <p className="truncate text-xs text-muted-foreground tabular-nums">{line}</p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}
      <Rest finishers={others.filter(({ rank }) => rank > 3)} />
    </section>
  );
}
const Tracks = ({ entry: { tracks } }: { entry: CEETournamentListEntry }) => (
  <div className="cee-boards grid flex-1 content-start">
    {tracks.map((track, index) => (
      <Track key={index} track={track} />
    ))}
  </div>
);

/** 最近的一届，占满一行：左边是哪一届，右边前三名站在领奖台上，其余几名写在台下。 */
function Lead({ entry }: { entry: CEETournamentListEntry }) {
  const [track, ...more] = entry.tracks;
  const rest = more.length ? [] : track!.finishers.filter(({ rank }) => rank > 3);
  return (
    <>
      <div className={cn("cee-lead grid flex-1 px-5 pt-5 sm:px-6", more.length > 0 && "pb-5")}>
        <div className={cn(!more.length && "sm:pb-6")}>
          <Heading entry={entry} lead />
        </div>
        {more.length ? (
          <Tracks entry={entry} />
        ) : (
          <CEETournamentPodium steps={finisherPodium(track!.finishers)} />
        )}
      </div>
      {rest.length ? (
        <div className="px-5 py-4 sm:px-6">
          <Rest finishers={rest} />
        </div>
      ) : null}
    </>
  );
}

function Card({ entry, lead }: { entry: CEETournamentListEntry; lead: boolean }) {
  return (
    <motion.li variants={listItem} data-lead={lead || undefined}>
      <motion.article
        {...optionTappable}
        className="relative flex h-full flex-col rounded-md border bg-card text-card-foreground shadow-sm transition-colors hover:border-primary/40"
      >
        {lead ? (
          <Lead entry={entry} />
        ) : (
          <div className="flex h-full flex-col p-5">
            <Heading entry={entry} />
            <div className="mt-4 flex flex-1 flex-col border-t pt-4">
              <Tracks entry={entry} />
            </div>
          </div>
        )}
      </motion.article>
    </motion.li>
  );
}

/** 打完的官方赛事，每一届一张卡，看得到前几名是谁，最近的一届最大。没决出冠军的没有名次可展示，在后面一届一行。 */
export function CEETournamentShowcase({
  entries,
  arriving = false,
}: {
  entries: readonly CEETournamentListEntry[];
  /** 经页面过渡到达大厅时跳过入场隐形帧，让浏览器拍到实底的标题快照。 */
  arriving?: boolean;
}) {
  const crowned = entries.filter(({ tracks }) => tracks.length);
  const bare = entries.filter(({ tracks }) => !tracks.length);
  return (
    <div className="space-y-6">
      {crowned.length ? (
        <motion.ol
          variants={listContainer(crowned.length)}
          initial={arriving ? false : "initial"}
          animate="animate"
          className="cee-showcase grid gap-4"
        >
          {crowned.map((entry, index) => (
            <Card key={entry.id} entry={entry} lead={index === 0} />
          ))}
        </motion.ol>
      ) : null}
      {bare.length ? <CEETournamentPastRows entries={bare} spanned arriving={arriving} /> : null}
    </div>
  );
}
