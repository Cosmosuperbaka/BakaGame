import type { ReactNode } from "react";
import { AnimatePresence, motion, useTransform } from "framer-motion";
import {
  ChevronFirst,
  ChevronLast,
  Eye,
  EyeOff,
  FastForward,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Hint } from "@/components/ui/Tooltip";
import { REPLAY_SPEEDS, type ReplayPlayer, type ReplaySpeed } from "@/hooks/UseReplayPlayer";
import { iconToggle, readoutSwap } from "@/lib/motion/NamedMoves";
import { replayClockAt } from "@/lib/replay/Timeline";
import { formatClockTime } from "@/lib/Time";
import { cn } from "@/lib/Utils";

/** 两枚图标在原地对换；键就是图标的名字。 */
function SwapIcon({
  name,
  icon: Icon,
  filled,
}: {
  name: string;
  icon: LucideIcon;
  filled?: boolean;
}) {
  return (
    <AnimatePresence initial={false} mode="popLayout">
      <motion.span
        key={name}
        variants={iconToggle}
        initial="initial"
        animate="animate"
        exit="exit"
        className="flex items-center justify-center"
      >
        <Icon aria-hidden="true" fill={filled ? "currentColor" : "none"} />
      </motion.span>
    </AnimatePresence>
  );
}

function BarButton({
  label,
  icon,
  disabled,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Hint label={label}>
      <Button
        variant="ghost"
        size="icon"
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        // 窄屏排不下时几枚键一起收窄，播放键不变形
        className="max-sm:w-8"
      >
        {icon}
      </Button>
    </Hint>
  );
}

/** 播放、逐步与换章。只有一章时不出换章的两枚键。 */
function TransportKeys({ player, unit }: { player: ReplayPlayer; unit: string }) {
  const { playing, ended, chapterDone, index, chapters } = player;
  const several = chapters.length > 1;
  const playLabel = playing
    ? "暂停"
    : ended
      ? `重看这一${unit}`
      : chapterDone
        ? `接着看下一${unit}`
        : "播放";
  return (
    <div role="group" aria-label="播放控制" className="flex min-w-0 items-center sm:gap-1">
      {several ? (
        <BarButton
          label={`上一${unit}`}
          icon={<ChevronFirst />}
          disabled={index === 0}
          onClick={() => player.goToChapter(index - 1)}
        />
      ) : null}
      <BarButton
        label="上一步"
        icon={<SkipBack />}
        disabled={!player.canStepBack}
        onClick={() => player.stepBy(-1)}
      />
      <Hint label={playLabel}>
        <Button
          size="icon"
          aria-label={playLabel}
          onClick={player.toggle}
          className="size-10 shrink-0 rounded-full [&_svg]:size-5"
        >
          {playing ? (
            <SwapIcon name="pause" icon={Pause} filled />
          ) : ended ? (
            <SwapIcon name="again" icon={RotateCcw} />
          ) : (
            <SwapIcon name="play" icon={Play} filled />
          )}
        </Button>
      </Hint>
      <BarButton
        label="下一步"
        icon={<SkipForward />}
        disabled={!player.canStepForward}
        onClick={() => player.stepBy(1)}
      />
      {several ? (
        <BarButton
          label={`下一${unit}`}
          icon={<ChevronLast />}
          disabled={index === chapters.length - 1}
          onClick={() => player.goToChapter(index + 1)}
        />
      ) : null}
    </div>
  );
}

/** 对局里的真实钟点与刚发生的那件事。钟点逐帧走，不念给读屏；事件换一句念一句。 */
function Readout({ player }: { player: ReplayPlayer }) {
  const { chapter, track, position, step } = player;
  const clock = useTransform(() => formatClockTime(replayClockAt(chapter, track, position.get())));
  const label = step === 0 ? chapter.label : (chapter.steps?.[step - 1]?.label ?? "");
  return (
    <div className="flex min-w-0 flex-1 items-baseline gap-2 text-sm">
      <motion.span
        aria-hidden="true"
        data-testid="replay-clock"
        className="shrink-0 tabular-nums text-muted-foreground"
      >
        {clock}
      </motion.span>
      <span role="status" className="min-w-0 flex-1 overflow-hidden">
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span
            key={`${chapter.id}:${step}`}
            variants={readoutSwap}
            initial="initial"
            animate="animate"
            exit="exit"
            className="block truncate"
          >
            {label}
          </motion.span>
        </AnimatePresence>
      </span>
    </div>
  );
}

function ChapterSelect({
  player,
  unit,
  onMenuClose,
}: {
  player: ReplayPlayer;
  unit: string;
  onMenuClose: (event: Event) => void;
}) {
  const { chapters, index } = player;
  if (chapters.length < 2) return null;
  return (
    <Select value={String(index)} onValueChange={(value) => player.goToChapter(Number(value))}>
      <SelectTrigger aria-label={`选择${unit}`} className="h-8 w-auto shrink-0 px-2.5 text-xs">
        <SelectValue />
      </SelectTrigger>
      <SelectContent side="top" align="end" onCloseAutoFocus={onMenuClose}>
        {chapters.map((chapter, position) => (
          <SelectItem key={chapter.id} value={String(position)} hint={chapter.note}>
            {chapter.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** 开着的开关铺主色浅底；图标与名字一起换，不只靠颜色。 */
function BarToggle({
  pressed,
  label,
  icon,
  text,
  onPressedChange,
}: {
  pressed: boolean;
  label: string;
  icon: ReactNode;
  text: string;
  onPressedChange: (pressed: boolean) => void;
}) {
  return (
    <Hint label={label}>
      <Button
        variant="ghost"
        size="sm"
        aria-pressed={pressed}
        aria-label={text}
        onClick={() => onPressedChange(!pressed)}
        className={cn(
          "px-2",
          pressed && "bg-primary/10 text-primary hover:bg-primary/10 hover:text-primary"
        )}
      >
        {icon}
        <span className="max-lg:hidden">{text}</span>
      </Button>
    </Hint>
  );
}

export interface ReplaySpoilerControl {
  revealed: boolean;
  onRevealedChange: (revealed: boolean) => void;
  /** 开关的名字，例如「看答案」「看身份」。 */
  label: string;
}

function Options({
  player,
  spoiler,
  onMenuClose,
}: {
  player: ReplayPlayer;
  spoiler?: ReplaySpoilerControl;
  onMenuClose: (event: Event) => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-0.5 sm:gap-1 md:order-1">
      {spoiler ? (
        <BarToggle
          pressed={spoiler.revealed}
          label={spoiler.revealed ? "收起，等到揭晓再看" : "从头就亮出来"}
          text={spoiler.label}
          icon={
            <SwapIcon
              name={spoiler.revealed ? "shown" : "hidden"}
              icon={spoiler.revealed ? Eye : EyeOff}
            />
          }
          onPressedChange={spoiler.onRevealedChange}
        />
      ) : null}
      <BarToggle
        pressed={player.condensed}
        label={player.condensed ? "没动静的时候快进" : "按当时的快慢播放"}
        text="跳过空白"
        icon={<FastForward aria-hidden="true" />}
        onPressedChange={player.setCondensed}
      />
      <Select
        value={String(player.speed)}
        onValueChange={(value) => player.setSpeed(Number(value) as ReplaySpeed)}
      >
        <SelectTrigger aria-label="播放速度" className="h-8 w-auto px-2 text-xs tabular-nums">
          <SelectValue />
        </SelectTrigger>
        <SelectContent side="top" align="end" onCloseAutoFocus={onMenuClose} className="min-w-24">
          {REPLAY_SPEEDS.map((speed) => (
            <SelectItem key={speed} value={String(speed)}>
              {speed}×
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/**
 * 放映条的控制行。宽屏一行排完；窄屏读数与选章在上、播放与选项在下，拇指够得着的一行留给常按的键。
 */
export function ReplayTransport({
  player,
  unit,
  spoiler,
  onMenuClose,
}: {
  player: ReplayPlayer;
  unit: string;
  spoiler?: ReplaySpoilerControl;
  /** 下拉菜单合上时焦点落到哪里，由外壳定。 */
  onMenuClose: (event: Event) => void;
}) {
  return (
    <div className="flex flex-col-reverse gap-1 md:flex-row md:items-center md:gap-3">
      <div className="flex items-center justify-between gap-1 md:contents">
        <TransportKeys player={player} unit={unit} />
        <Options player={player} spoiler={spoiler} onMenuClose={onMenuClose} />
      </div>
      <div className="flex min-h-8 min-w-0 items-center gap-2 md:contents">
        <Readout player={player} />
        <ChapterSelect player={player} unit={unit} onMenuClose={onMenuClose} />
      </div>
    </div>
  );
}
