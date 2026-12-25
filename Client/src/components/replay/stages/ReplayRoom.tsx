import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { CircleDashed, Users } from "lucide-react";
import type { GameReplay } from "@bakagame/shared";
import { PhaseStage } from "@/components/common/room/PhaseStage";
import { PlayerColumn, RoomShell, type RoomDrawerSpec } from "@/components/common/room/RoomShell";
import { Skeleton } from "@/components/ui/Skeleton";
import { useMinWidth } from "@/hooks/UseMinWidth";
import { receiptCard } from "@/lib/motion/NamedMoves";
import type { ReplayView } from "@/lib/replay/Timeline";
import { ReplayOpening, type ReplayLoad } from "../ReplayOpening";

/** 三款游戏的舞台共用的输入。 */
export interface ReplayStageProps<Replay> {
  view: ReplayView;
  /** 这间房的概览，按回合另取东西时认它。 */
  match: GameReplay;
  /** 这一回合排好的步骤；还没取到时为 `null`，舞台先摆出空房间。 */
  replay: Replay | null;
  load?: ReplayLoad;
  onLeave: () => void;
}

/** 记录还没取到时玩家栏里的占位，行高与真实玩家行一致。 */
function PlayerListPlaceholder() {
  return (
    <div className="space-y-1 px-4 py-6" aria-hidden="true">
      {[0, 1, 2, 3, 4, 5].map((row) => (
        <div key={row} className="flex min-h-11 items-center gap-2">
          <Skeleton className="size-7 shrink-0 rounded-md" />
          <Skeleton className="h-4 w-24" />
        </div>
      ))}
    </div>
  );
}

/** 换到新的阶段从头看起：放映会自己把最新一条滚进视野，不把那时滚到的位置带到下一屏。 */
function StageTop() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // 新内容进场时带着缩放，scrollIntoView 按缩放后的位置算会差一截，直接把滚动区归零。
    const stage = ref.current?.closest("main");
    for (let node = ref.current?.parentElement; node && node !== stage; node = node.parentElement)
      node.scrollTop = 0;
  }, []);
  return <div ref={ref} aria-hidden="true" />;
}

/** 记录在这里断了：接在画面末尾说清楚缺多少，再往后就是揭晓。 */
function OmittedNote({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const reduceMotion = useReducedMotion();
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
  }, [reduceMotion]);
  return (
    <motion.p
      ref={ref}
      {...receiptCard}
      className="mx-auto mt-6 flex w-fit scroll-mb-4 items-center gap-2 rounded-md border border-dashed px-4 py-3 text-sm text-muted-foreground"
    >
      <CircleDashed className="size-4 shrink-0 text-warning" aria-hidden="true" />
      {text}，接下来直接揭晓
    </motion.p>
  );
}

/**
 * 回放里的房间：对局用的同一套房间骨架与阶段切换，少了聊天栏（记录里没有聊天）。
 * 第 0 步放开场字卡，之后的内容由各游戏的舞台给；换回合、换阶段都走房间里原本的切换动效。
 */
export function ReplayRoom({
  view,
  load,
  omitted = 0,
  title,
  roomId,
  onLeave,
  center,
  actions,
  solo = false,
  players,
  column,
  drawers = [],
  openDrawer,
  onDrawerChange,
  inert = false,
  page = false,
  stageKey,
  children,
}: {
  view: ReplayView;
  load?: ReplayLoad;
  /** 记录太长没有存全时少了多少条。 */
  omitted?: number;
  title: string;
  roomId?: string;
  onLeave: () => void;
  center?: ReactNode;
  /** 顶栏右侧常驻的操作，例如音量。 */
  actions?: ReactNode;
  /** 单人玩的局没有玩家栏。 */
  solo?: boolean;
  /** 玩家栏里的名单；没取到时不给，由占位顶上。 */
  players?: ReactNode;
  /** 桌面玩家栏自己有别的形态时整块替换（谁是卧底的发言历史）。 */
  column?: ReactNode;
  drawers?: RoomDrawerSpec[];
  /** 抽屉的开合由舞台自己管时一起给。 */
  openDrawer?: string | null;
  onDrawerChange?: (key: string | null) => void;
  /** 游戏区被展开的侧栏盖住。 */
  inert?: boolean;
  /** 舞台的内容自己排成一页：窄屏上不套框、不加缩进，顶栏写出标题。 */
  page?: boolean;
  /** 同一阶段里推进时不变，换掉整块内容时才变。 */
  stageKey: string;
  children?: ReactNode;
}) {
  const [ownDrawer, setOwnDrawer] = useState<string | null>(null);
  const list = players ?? (load?.kind === "error" ? null : <PlayerListPlaceholder />);
  const flush = !useMinWidth("md") && page;
  const opening = view.step === 0 || !children;
  const moment = view.chapter.steps?.[view.step - 1];
  return (
    <RoomShell
      replay
      flush={flush}
      onLeave={onLeave}
      title={title}
      roomId={roomId}
      roomTag="回放"
      center={center}
      actions={actions}
      player={solo ? null : (column ?? <PlayerColumn>{list}</PlayerColumn>)}
      openDrawer={onDrawerChange ? openDrawer : ownDrawer}
      onDrawerChange={onDrawerChange ?? setOwnDrawer}
      drawers={
        solo
          ? drawers
          : [
              {
                key: "players",
                icon: Users,
                label: "玩家列表",
                side: "left",
                title: "玩家",
                closeFrom: "md",
                content: list,
              },
              ...drawers,
            ]
      }
      game={
        <div className="contents" inert={inert}>
          <PhaseStage
            flush={flush}
            phaseKey={`${view.chapter.id}:${opening ? "opening" : stageKey}`}
          >
            <StageTop />
            {opening ? (
              <ReplayOpening chapter={view.chapter} load={load}>
                {omitted > 0 ? (
                  <p className="text-sm text-muted-foreground">
                    这一回合太长，末尾有 {omitted} 条没有记下来
                  </p>
                ) : null}
              </ReplayOpening>
            ) : (
              <>
                {children}
                {moment?.mark === "gap" ? <OmittedNote text={moment.label} /> : null}
              </>
            )}
          </PhaseStage>
        </div>
      }
    />
  );
}
