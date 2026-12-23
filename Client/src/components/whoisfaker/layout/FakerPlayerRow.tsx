import { FAKER_ROLE_LABELS } from "@bakagame/shared/values";
import type { Ref } from "react";
import { motion } from "framer-motion";
import { PlayerRow as PlayerRowBase, hostActions } from "@/components/common/PlayerRow";
import { AgentBadge, McpControlledBadge } from "@/components/common/AgentBadge";
import { tappable } from "@/lib/motion/Feedback";
import { cn } from "@/lib/Utils";
import { FakerRoleBadge } from "./FakerRoleBadge";
import { resolveStatus, SPEAKING_STATUS } from "./FakerPlayerPresentation";
import type { PublicPlayerView, WhoIsFakerRole } from "@bakagame/shared";

export type PlayerMark = "unknown" | WhoIsFakerRole;
export type PlayerMarks = Record<string, PlayerMark>;

/** 身份选择器上的双字：真实身份沿用 `FAKER_ROLE_LABELS`，只多一档「未知」 */
const roleLabels: Record<PlayerMark, string> = { unknown: "未知", ...FAKER_ROLE_LABELS };

/**
 * 身份选择器里被选中的那一档。亮色用状态色实底配配套前景，与浮层分得开。
 * 暗色下状态色为了作文字读清被抬得很亮，整块实底成了全图最亮的块（灰档还翻成近白），
 * 所以暗色改取同一色相的淡底配正文色：仍是一排里唯一有底色、文字最亮的那一格。
 */
const roleSelectedTones: Record<PlayerMark, string> = {
  unknown: "bg-muted-foreground/85 text-background dark:bg-foreground/15 dark:text-foreground",
  civilian: "bg-info text-info-foreground dark:bg-info/30 dark:text-foreground",
  undercover: "bg-destructive-solid text-destructive-foreground",
  blank: "bg-muted-foreground text-background dark:bg-foreground/25 dark:text-foreground",
  angel: "bg-warning text-warning-foreground dark:bg-warning/30 dark:text-foreground",
};

export interface PlayerRowProps {
  player: PublicPlayerView;
  myPlayerId?: string;
  isHostViewer: boolean;
  waitingPhase: boolean;
  hideSpectatorStatus?: boolean;
  actualRole?: WhoIsFakerRole;
  mark: PlayerMark;
  canMark: boolean;
  availableMarks: PlayerMark[];
  onMarkChange: (playerId: string, mark: PlayerMark) => void;
  onKick: (playerId: string) => void;
  onTransferHost: (playerId: string) => void;
  /** 不知道这个人的总分（回放旧记录） */
  scoreUnknown?: boolean;
  /** 刚刚发言的人（回放里逐条放发言） */
  speaking?: boolean;
  /** 有房主命令在途：管理动作保留在浮层里但不可点 */
  actionsPending?: boolean;
  /** 嵌入发言历史首栏时去掉行自身的进出场动画，交由表格统一处理 */
  embedded?: boolean;
  /** 转交给通用行的动画容器，供 `popLayout` 抽出退场行 */
  ref?: Ref<HTMLDivElement>;
}

export function PlayerRow(props: PlayerRowProps) {
  const {
    player,
    myPlayerId,
    isHostViewer,
    waitingPhase,
    hideSpectatorStatus,
    actualRole,
    mark,
    canMark,
    availableMarks,
    onMarkChange,
    onKick,
    onTransferHost,
    scoreUnknown = false,
    speaking = false,
    actionsPending = false,
    embedded,
    ref,
  } = props;

  const isMe = player.id === myPlayerId;
  const canManage = isHostViewer && !isMe;
  const eliminated = player.roundStatus === "dead";
  const status = speaking
    ? SPEAKING_STATUS
    : resolveStatus(player, waitingPhase, hideSpectatorStatus);

  return (
    <PlayerRowBase
      name={player.name}
      score={scoreUnknown ? undefined : player.score}
      me={isMe}
      host={player.isHost}
      online={player.online}
      bot={player.isBot}
      account={player.account}
      eliminated={eliminated}
      status={status}
      badges={
        <>
          {player.isAgent ? <AgentBadge /> : null}
          {player.mcpControlled ? <McpControlledBadge /> : null}
          {actualRole ? (
            <FakerRoleBadge role={actualRole} />
          ) : mark !== "unknown" ? (
            <FakerRoleBadge role={mark} predicted />
          ) : null}
        </>
      }
      embedded={embedded}
      layoutId={embedded ? undefined : player.id}
      ref={ref}
      {...(canMark
        ? {
            actionsHeader: availableMarks.map((option, idx) => (
              <MarkButton
                key={option}
                option={option}
                selected={mark === option}
                first={idx === 0}
                last={idx === availableMarks.length - 1}
                onSelect={() => onMarkChange(player.id, option)}
              />
            )),
          }
        : {})}
      {...(canManage
        ? {
            actions: hostActions({
              onTransferHost: () => onTransferHost(player.id),
              onKick: () => onKick(player.id),
              transferDisabled: actionsPending,
              kickDisabled: actionsPending,
            }),
          }
        : {})}
    />
  );
}

/* ── 局部小组件 ─────────────────────────────────────────── */

function MarkButton({
  option,
  selected,
  first,
  last,
  onSelect,
}: {
  option: PlayerMark;
  selected: boolean;
  first?: boolean;
  last?: boolean;
  onSelect: () => void;
}) {
  return (
    <motion.button
      {...tappable}
      aria-label={roleLabels[option]}
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        "flex flex-1 items-center justify-center whitespace-nowrap px-3 py-2 text-xs font-semibold transition-colors",
        "border-r last:border-r-0",
        selected
          ? roleSelectedTones[option]
          : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
        first && "rounded-tl-[calc(var(--radius)-1px)]",
        last && "rounded-tr-[calc(var(--radius)-1px)]"
      )}
    >
      {roleLabels[option]}
    </motion.button>
  );
}
