import { useCallback, useEffect, useRef, useState, type Ref } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronRight, RotateCw } from "lucide-react";
import type { GameId, GameReplayItem } from "@bakagame/shared";
import { FormAlert } from "@/components/account/FormAlert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { PresenceBoundary } from "@/components/ui/PresenceBoundary";
import { ToggleChip } from "@/components/ui/ToggleChip";
import { Hint } from "@/components/ui/Tooltip";
import { HTTP_JSON_TIMEOUT_MS } from "@/config/Constants";
import { useLoadMoreSentinel } from "@/hooks/UseLoadMoreSentinel";
import { usePageLinkClick } from "@/hooks/UsePageTransition";
import { api, apiErrorMessage } from "@/lib/Api";
import { GAME_LABELS, GAME_OPTIONS, ROUND_UNITS } from "@/lib/GameLabels";
import { listContainer, listItem, skeletonFade } from "@/lib/motion/Choreography";
import { tappable } from "@/lib/motion/Feedback";
import { fadeSwap } from "@/lib/motion/NamedMoves";
import type { OriginPoint } from "@/lib/motion/Origin";
import { formatDayTime } from "@/lib/Time";
import { cn } from "@/lib/Utils";

const PAGE_SIZE = 20;

/** 一行里放得下的名字数；多出来的只写还有几人。 */
const NAMES_SHOWN = 4;

function MatchRow({ item }: { item: GameReplayItem }) {
  const linkClick = usePageLinkClick();
  const href = `/replay/${encodeURIComponent(item.id)}`;
  // 本人排在最前，其余按分数。
  const players = [...item.players].sort((left, right) => Number(right.self) - Number(left.self));
  const shown = players.slice(0, NAMES_SHOWN);
  return (
    <motion.li variants={listItem} className="origin-left">
      <motion.a
        href={href}
        onClick={linkClick(href)}
        {...tappable}
        className="group flex items-center gap-3 rounded-md border bg-card px-3 py-2.5 transition-colors hover:bg-accent/40"
      >
        <span className="min-w-0 flex-1 space-y-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{GAME_LABELS[item.game]}</span>
            <span className="shrink-0 font-mono text-2xs text-muted-foreground">
              #{item.roomId}
            </span>
            <Badge variant="subtle" size="xs" className="shrink-0">
              {item.roundCount} {ROUND_UNITS[item.game]}
            </Badge>
            <span className="ml-auto shrink-0 text-2xs text-muted-foreground tabular-nums">
              {formatDayTime(item.startedAt)}
            </span>
          </span>
          <span className="flex min-w-0 items-baseline text-xs text-muted-foreground">
            <span className="min-w-0 truncate">
              {shown.map((player, index) => (
                <span key={index} className={cn("mr-3", player.self && "font-medium text-primary")}>
                  <span className="mr-1">{player.self ? "我" : player.name}</span>
                  <span className="font-mono tabular-nums">{player.score}</span>
                </span>
              ))}
            </span>
            {players.length > shown.length ? (
              <span className="shrink-0">等 {players.length} 人</span>
            ) : null}
          </span>
        </span>
        <ChevronRight
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
        />
      </motion.a>
    </motion.li>
  );
}

type Matches =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | {
      kind: "ready";
      items: GameReplayItem[];
      total: number;
      /** 已经翻过几页。一页可能不满（没有内容可看的局不列出来），不能拿条数当下一页的起点。 */
      pages: number;
      more: "idle" | "loading" | "failed";
    };

const hasMorePages = ({ pages, total }: { pages: number; total: number }) =>
  pages * PAGE_SIZE < total;

const readPage = (game: GameId | null, offset: number, signal: AbortSignal) =>
  api.replays.list(
    { limit: PAGE_SIZE, offset, ...(game ? { game } : {}) },
    { signal: AbortSignal.any([signal, AbortSignal.timeout(HTTP_JSON_TIMEOUT_MS)]) }
  );

/** 一种筛选下的对局：先取第一页，再往前翻。 */
function useMatches(game: GameId | null) {
  const [matches, setMatches] = useState<Matches>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void readPage(game, 0, controller.signal).then(
      ({ items, total }) => {
        if (!controller.signal.aborted)
          setMatches({ kind: "ready", items, total, pages: 1, more: "idle" });
      },
      (cause: unknown) => {
        if (!controller.signal.aborted)
          setMatches({ kind: "error", message: apiErrorMessage(cause, "对局没有读出来") });
      }
    );
    return () => controller.abort();
  }, [game, attempt]);

  const pages = matches.kind === "ready" ? matches.pages : null;
  const loadMore = useCallback(() => {
    const signal = lifetime.current?.signal;
    if (pages === null || !signal || signal.aborted) return;
    setMatches((current) => (current.kind === "ready" ? { ...current, more: "loading" } : current));
    void readPage(game, pages * PAGE_SIZE, signal).then(
      ({ items, total }) => {
        if (signal.aborted) return;
        // 翻页的空当里又打完一局时，后面的整体往后挪一位：按编号去重。
        setMatches((current) => {
          if (current.kind !== "ready") return current;
          const known = new Set(current.items.map(({ id }) => id));
          const fresh = items.filter(({ id }) => !known.has(id));
          return {
            kind: "ready",
            items: [...current.items, ...fresh],
            total,
            pages: pages + 1,
            more: "idle",
          };
        });
      },
      () => {
        if (!signal.aborted)
          setMatches((current) =>
            current.kind === "ready" ? { ...current, more: "failed" } : current
          );
      }
    );
  }, [game, pages]);
  const reload = () => {
    setMatches({ kind: "loading" });
    setAttempt((value) => value + 1);
  };
  return { matches, loadMore, reload };
}

/** 读到的对局与列表末尾的翻页：滚到底自动往前取，没读出来时留着按钮。 */
function MatchRows({
  matches,
  sentinelRef,
  onLoadMore,
}: {
  matches: Extract<Matches, { kind: "ready" }>;
  sentinelRef: Ref<HTMLDivElement>;
  onLoadMore: () => void;
}) {
  const { items, more } = matches;
  return (
    <>
      <motion.ul
        variants={listContainer(Math.min(items.length, PAGE_SIZE))}
        initial="initial"
        animate="animate"
        className="space-y-2"
      >
        {items.map((item) => (
          <MatchRow key={item.id} item={item} />
        ))}
      </motion.ul>
      <div ref={sentinelRef} className="flex justify-center pt-2">
        {hasMorePages(matches) ? (
          <Button variant="ghost" size="sm" loading={more === "loading"} onClick={onLoadMore}>
            {more === "failed" ? "没有读出来，再试一次" : "加载更早的对局"}
          </Button>
        ) : (
          <span className="py-1 text-2xs text-muted-foreground">
            共 {items.length} 场，已经到底了
          </span>
        )}
      </div>
    </>
  );
}

/** 换筛选时整块重来，由外面的键重置滚动位置。 */
function MatchList({
  game,
  matches,
  loadMore,
  retry,
}: {
  game: GameId | null;
  matches: Matches;
  loadMore: () => void;
  retry: () => void;
}) {
  const ready = matches.kind === "ready" ? matches : null;
  const scrollRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useLoadMoreSentinel(scrollRef, {
    count: ready?.pages ?? null,
    hasMore: ready !== null && hasMorePages(ready) && ready.more === "idle",
    onLoadMore: loadMore,
  });

  return (
    <div
      ref={scrollRef}
      aria-label="对局列表"
      aria-busy={matches.kind === "loading"}
      className="scroll-fade-y relative -mx-1 h-96 px-1"
    >
      <AnimatePresence initial={false} mode="popLayout">
        {matches.kind === "loading" ? (
          <motion.div
            key="loading"
            role="status"
            aria-label="正在读取对局"
            exit={skeletonFade.exit}
            className="space-y-2"
          >
            {[0, 1, 2, 3, 4].map((index) => (
              <div key={index} className="h-16 rounded-md bg-muted motion-safe:animate-breathe" />
            ))}
          </motion.div>
        ) : matches.kind === "error" ? (
          <motion.div
            key="error"
            variants={fadeSwap}
            initial="initial"
            animate="animate"
            exit="exit"
            className="flex flex-col items-center gap-3 rounded-md border border-dashed p-6"
          >
            <FormAlert>{matches.message}</FormAlert>
            <Button variant="outline" size="sm" onClick={retry}>
              <RotateCw aria-hidden="true" />
              再试一次
            </Button>
          </motion.div>
        ) : matches.items.length === 0 ? (
          <motion.p
            key="empty"
            variants={fadeSwap}
            initial="initial"
            animate="animate"
            exit="exit"
            className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground"
          >
            {game
              ? `还没有已结束的${GAME_LABELS[game]}对局，房间关闭后会出现在这里`
              : "还没有已结束的对局，登录后房间关闭后会出现在这里"}
          </motion.p>
        ) : (
          <motion.div key="list" variants={fadeSwap} initial={false} animate="animate" exit="exit">
            <PresenceBoundary>
              <MatchRows matches={matches} sentinelRef={sentinelRef} onLoadMore={loadMore} />
            </PresenceBoundary>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function MatchHistoryBody({ initialGame }: { initialGame: GameId | null }) {
  const [game, setGame] = useState<GameId | null>(initialGame);
  const { matches, loadMore, reload } = useMatches(game);
  return (
    <>
      <div className="flex items-center gap-2">
        <div role="group" aria-label="按游戏筛选" className="flex flex-wrap gap-2">
          {GAME_OPTIONS.map(({ value, label }) => (
            <ToggleChip
              key={value}
              pressed={game === value}
              onPressedChange={(pressed) => {
                setGame(pressed ? value : null);
                reload();
              }}
            >
              {label}
            </ToggleChip>
          ))}
        </div>
        <Hint label="刷新列表">
          <Button
            variant="ghost"
            size="icon-sm"
            className="ml-auto shrink-0"
            aria-label="刷新对局列表"
            loading={matches.kind === "loading"}
            onClick={reload}
          >
            {matches.kind === "loading" ? null : <RotateCw aria-hidden="true" />}
          </Button>
        </Hint>
      </div>
      <MatchList
        key={game ?? "all"}
        game={game}
        matches={matches}
        loadMore={loadMore}
        retry={reload}
      />
    </>
  );
}

/** 我的对局：本人登录后参加并已关闭的房间，点开就能看回放。 */
export function MatchHistoryDialog({
  open,
  onOpenChange,
  origin,
  initialGame = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  origin?: OriginPoint | null;
  initialGame?: GameId | null;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} origin={origin}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>我的对局</DialogTitle>
          <DialogDescription>房间关闭后可在这里看回放；排位的在排位赛战绩里。</DialogDescription>
        </DialogHeader>
        <MatchHistoryBody initialGame={initialGame} />
      </DialogContent>
    </Dialog>
  );
}
