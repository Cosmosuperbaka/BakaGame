import type { ReactNode } from "react";
import {
  CheckCheck,
  CircleCheck,
  CircleHelp,
  CircleMinus,
  CircleSlash,
  Clapperboard,
  Clock,
  Eye,
  Flag,
  Headphones,
  MessageSquareText,
  Music,
  PenLine,
  Search,
  Trophy,
  type LucideIcon,
} from "lucide-react";
import { Hint } from "@/components/ui/Tooltip";
import { PLAYER_BADGE_BASE } from "@/components/common/PlayerListLayout";
import { cn } from "@/lib/Utils";

export type PlayerStatusTone = "default" | "success" | "questioner" | "warning" | "danger";

/**
 * 状态色调。含义固定：默认=中性等待，success=成功/完成，questioner=出题人，
 * warning=提示，danger=危险/淘汰。取语义令牌而非调色板色阶，
 * 暗色变体由令牌自身携带，不再逐处补 `dark:`。
 * 底部淡色底让「准备」「离线」这类关键状态不必逐字阅读也能扫到。
 */
const PLAYER_STATUS_TONES: Record<PlayerStatusTone, string> = {
  // 中性底取前景色淡档：bg-muted 在暗色下与面板只差 1.05:1，胶囊轮廓消失、只剩散字。
  default: "bg-foreground/8 text-muted-foreground",
  success: "bg-success/15 text-success",
  questioner: "bg-questioner/15 text-questioner",
  warning: "bg-warning/15 text-warning",
  danger: "bg-destructive/15 text-destructive",
};

/**
 * 状态文字 → 图标。三个游戏的状态名都取自各自的阶段语义，这里给一份共用映射，
 * 同一件状态在猜歌、猜猜呗与谁是卧底里才是同一个字形；认不出的新状态回退成一枚空心圆，
 * 不硬猜语义，也绝不出现「有底块没图标」的空格。
 */
const PLAYER_STATUS_ICONS: Record<string, LucideIcon> = {
  准备: CircleCheck,
  等待: Clock,
  出题: PenLine,
  主持: PenLine,
  发言: MessageSquareText,
  猜歌: Music,
  猜番: Clapperboard,
  进行中: Search,
  等下一轮: Clock,
  听音: Headphones,
  观战: Eye,
  旁观: Eye,
  猜中: Trophy,
  队伍猜中: Trophy,
  队伍获胜: Trophy,
  完成: CheckCheck,
  已放弃: Flag,
  次数用尽: CircleSlash,
  未猜中: CircleMinus,
};

/** 图标档只占图标本身的宽度：不铺底块、不定死方块尺寸，跟名字与徽章同一条基线排。 */
const PLAYER_STATUS_ICON_BASE = "inline-flex shrink-0 items-center [&_svg]:size-4";

/** 图标档只取色调文字色，不铺底块：玩家行本来就密，给每枚状态加一块纯色方砖只会更吵。 */
const PLAYER_STATUS_ICON_TONES: Record<PlayerStatusTone, string> = {
  default: "text-muted-foreground",
  success: "text-success",
  questioner: "text-questioner",
  warning: "text-warning",
  danger: "text-destructive",
};

/**
 * 状态图标：玩家栏要扫得快，房主、准备、离线这类状态收成一枚图标。
 *
 * 图标不是唯一的线索——同一份文字在两处仍然可达：`aria-label` 决定这枚图标的
 * **无障碍名**（读屏与按名定位都靠它），`sr-only` 把文字留在 DOM 里供文本查询与复制。
 * 只有 `sr-only` 不够：无障碍名取的是 `aria-label`/`aria-labelledby`，一段视觉隐藏的
 * 文本不构成名字，按名定位会直接落空。`Hint` 给悬停，形状与色调给视觉，所以
 * 「只靠颜色传达」这条红线没有被触碰，被拿掉的只是常驻可见的字。
 * `icon` 省略时按 `label` 取共用映射，三个游戏因此对同一状态用同一字形。
 */
export function PlayerStatusIcon({
  label,
  tone,
  icon,
}: {
  label: string;
  tone: PlayerStatusTone;
  icon?: ReactNode;
}) {
  const Glyph = PLAYER_STATUS_ICONS[label] ?? CircleHelp;
  return (
    <Hint label={label}>
      <span
        role="img"
        aria-label={label}
        className={cn(PLAYER_STATUS_ICON_BASE, PLAYER_STATUS_ICON_TONES[tone])}
      >
        {icon ?? <Glyph aria-hidden="true" />}
        <span className="sr-only">{label}</span>
      </span>
    </Hint>
  );
}

/** 文字档只取色调文字色、不铺底块：玩家行本来就密，底块只会把一列状态排成一串彩砖。 */
const PLAYER_STATUS_TAG_BASE =
  "inline-flex shrink-0 items-center gap-1 font-serif text-2xs leading-none whitespace-nowrap [&_svg]:size-3 [&_svg]:shrink-0";

/**
 * 状态标签：图标加常驻可见的文字，落在玩家行的次行。
 * 玩家栏要一眼读出「谁在干什么」，只给图标就得逐个悬停去猜它的意思；文字常驻后，
 * 图标负责扫视，文字负责确认。无障碍名仍是 `aria-label`，与图标档同一口径（读屏与按名定位都靠它），
 * 可见文字是同一份内容的展示，不再重复播报。
 */
export function PlayerStatusTag({
  label,
  tone,
  icon,
}: {
  label: string;
  tone: PlayerStatusTone;
  icon?: ReactNode;
}) {
  const Glyph = PLAYER_STATUS_ICONS[label] ?? CircleHelp;
  return (
    <span
      role="img"
      aria-label={label}
      className={cn(PLAYER_STATUS_TAG_BASE, PLAYER_STATUS_ICON_TONES[tone])}
    >
      {icon ?? <Glyph aria-hidden="true" />}
      <span>{label}</span>
    </span>
  );
}

/** 统一状态胶囊徽章；`icon` 只作状态补充，文字始终保留，不单靠图标或颜色传达状态。 */
export function PlayerStatusPill({
  label,
  tone,
  icon,
}: {
  label: string;
  tone: PlayerStatusTone;
  icon?: ReactNode;
}) {
  return (
    <span className={cn(PLAYER_BADGE_BASE, PLAYER_STATUS_TONES[tone])}>
      {icon}
      {label}
    </span>
  );
}
