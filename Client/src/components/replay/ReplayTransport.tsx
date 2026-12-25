import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useTransform } from "framer-motion";
import {
  ChevronFirst,
  ChevronLast,
  Eye,
  EyeOff,
  FoldHorizontal,
  ListVideo,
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
import {
  nextChapter,
  REPLAY_SPEEDS,
  type ReplayPlayer,
  type ReplaySpeed,
} from "@/hooks/UseReplayPlayer";
import { iconToggle, readoutSwap } from "@/lib/motion/NamedMoves";
import { replayClockAt, type ReplayChapter, type ReplayMark } from "@/lib/replay/Timeline";
import { cn } from "@/lib/Utils";
import { ReplayMarkGlyph } from "./ReplayMarkGlyph";
import { ReplayUpNext } from "./ReplayUpNext";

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

/** 说明在读数里露面多久（毫秒），够读完一句短话。 */
const NOTICE_MS = 2_400;

/** 刚拨过的开关说一句它现在是什么意思：触屏看不到悬停提示，窄屏连名字都收着。 */
function useNotice(step: string) {
  const [notice, setNotice] = useState<{ step: string; text: string } | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  return {
    // 放映走到下一步就让位，不盖住刚发生的事。
    text: notice?.step === step ? notice.text : null,
    say: (text: string) => setNotice({ step, text }),
  };
}

/** 对局里的真实钟点与刚发生的那件事。钟点逐帧走，不念给读屏；事件换一句念一句。 */
function Readout({
  player,
  notice,
  formatClock,
  yielding,
}: {
  player: ReplayPlayer;
  notice: string | null;
  formatClock: (at: number) => string;
  /** 让出地方：窄屏整行只念给读屏，中等宽度收起钟点。 */
  yielding: boolean;
}) {
  const { chapter, track, position, step } = player;
  const clock = useTransform(() => formatClock(replayClockAt(chapter, track, position.get())));
  const label = step === 0 ? chapter.label : (chapter.steps?.[step - 1]?.label ?? "");
  return (
    <div
      className={cn(
        "flex min-w-0 flex-1 items-baseline gap-2 text-sm",
        yielding && "max-sm:sr-only"
      )}
    >
      <motion.span
        aria-hidden="true"
        data-testid="replay-clock"
        className={cn("shrink-0 tabular-nums text-muted-foreground", yielding && "max-lg:hidden")}
      >
        {clock}
      </motion.span>
      <span role="status" className="min-w-0 flex-1 overflow-hidden">
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span
            key={notice ?? `${chapter.id}:${step}`}
            variants={readoutSwap}
            initial="initial"
            animate="animate"
            exit="exit"
            className={cn("block truncate", notice && "text-primary")}
          >
            {notice ?? label}
          </motion.span>
        </AnimatePresence>
      </span>
    </div>
  );
}

/** 进度条上那几种刻度各是什么。刻度本身不念给读屏，这里也不念。 */
function MarkLegend({
  chapter,
  marks,
}: {
  chapter: ReplayChapter;
  marks: Partial<Record<ReplayMark, string>>;
}) {
  const present = new Set(chapter.steps?.map(({ mark }) => mark));
  const shown = Object.entries(marks).filter(([mark]) => present.has(mark as ReplayMark));
  if (!shown.length) return null;
  return (
    <ul
      aria-hidden="true"
      className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground max-lg:hidden"
    >
      {shown.map(([mark, text]) => (
        <li key={mark} className="flex items-center gap-1.5">
          <ReplayMarkGlyph mark={mark as ReplayMark} />
          {text}
        </li>
      ))}
    </ul>
  );
}

function ChapterSelect({
  player,
  unit,
  notes,
  onMenuClose,
}: {
  player: ReplayPlayer;
  unit: string;
  notes: boolean;
  onMenuClose: (event: Event) => void;
}) {
  const { chapters, index } = player;
  if (chapters.length < 2) return null;
  return (
    <Select value={String(index)} onValueChange={(value) => player.goToChapter(Number(value))}>
      <SelectTrigger
        aria-label={`选择${unit}`}
        className="ml-auto h-8 w-auto shrink-0 px-2.5 text-xs max-sm:gap-1 max-sm:px-2"
      >
        {/* 手机上只留图标，宽度让给读数；是第几回合，开场字卡与顶栏都写着 */}
        <ListVideo aria-hidden="true" className="size-4 sm:hidden" />
        <span className="max-sm:sr-only">
          <SelectValue />
        </span>
      </SelectTrigger>
      <SelectContent side="top" align="end" onCloseAutoFocus={onMenuClose}>
        {chapters.map((chapter, position) => (
          <SelectItem
            key={chapter.id}
            value={String(position)}
            hint={notes ? chapter.note : undefined}
          >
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
  onNotice,
}: {
  player: ReplayPlayer;
  spoiler?: ReplaySpoilerControl;
  onMenuClose: (event: Event) => void;
  onNotice: (text: string) => void;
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
          onPressedChange={(revealed) => {
            spoiler.onRevealedChange(revealed);
            onNotice(revealed ? `${spoiler.label}：从头就亮着` : `${spoiler.label}：等到揭晓再亮`);
          }}
        />
      ) : null}
      <BarToggle
        pressed={player.condensed}
        label={player.condensed ? "没动静的时候快进" : "按当时的快慢播放"}
        text="跳过空白"
        icon={<FoldHorizontal aria-hidden="true" />}
        onPressedChange={(condensed) => {
          player.setCondensed(condensed);
          onNotice(condensed ? "没动静的时候快进" : "按当时的快慢播放");
        }}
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
  notes,
  formatClock,
  marks,
  dockNext,
  spoiler,
  onMenuClose,
}: {
  player: ReplayPlayer;
  unit: string;
  /** 选章的菜单里写不写各章的附注。 */
  notes: boolean;
  formatClock: (at: number) => string;
  /** 进度条上的刻度各是什么意思；不给就不写。 */
  marks?: Partial<Record<ReplayMark, string>>;
  /** 一章放完时「接着看」排在这里：刻度的说明让位，窄屏连读数也让给它。 */
  dockNext: boolean;
  spoiler?: ReplaySpoilerControl;
  /** 下拉菜单合上时焦点落到哪里，由外壳定。 */
  onMenuClose: (event: Event) => void;
}) {
  const notice = useNotice(`${player.chapter.id}:${player.step}`);
  const upNext = dockNext && nextChapter(player) !== undefined;
  return (
    <div className="flex flex-col-reverse gap-1 md:flex-row md:items-center md:gap-3">
      <div className="flex items-center justify-between gap-1 md:contents">
        <TransportKeys player={player} unit={unit} />
        <Options
          player={player}
          spoiler={spoiler}
          onMenuClose={onMenuClose}
          onNotice={notice.say}
        />
      </div>
      <div className="flex min-h-8 min-w-0 items-center gap-2 md:contents">
        <Readout player={player} notice={notice.text} formatClock={formatClock} yielding={upNext} />
        {marks && !upNext ? <MarkLegend chapter={player.chapter} marks={marks} /> : null}
        {dockNext ? <ReplayUpNext player={player} docked /> : null}
        <ChapterSelect player={player} unit={unit} notes={notes} onMenuClose={onMenuClose} />
      </div>
    </div>
  );
}
