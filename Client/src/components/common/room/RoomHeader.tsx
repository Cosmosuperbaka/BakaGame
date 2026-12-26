import { useId, type ReactNode, type Ref } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, type LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Hint } from "@/components/ui/Tooltip";
import { ConnectionIssue } from "./ConnectionIssue";
import { useSharedElementName } from "@/hooks/UsePageTransition";
import { popover } from "@/lib/motion/Choreography";
import { cn } from "@/lib/Utils";

/** 移动端顶栏入口：各自在对应面板常驻显示的断点以下出现。 */
export interface RoomHeaderToggle {
  key: string;
  icon: LucideIcon;
  label: string;
  expanded: boolean;
  onClick: () => void;
  triggerRef?: Ref<HTMLButtonElement>;
  /** 该入口可见的最大断点：玩家面板 `md` 起常驻，聊天面板 `xl` 起常驻 */
  hideFrom: "md" | "xl";
  /** 未读条数；传了（含 0）才挂读屏播报区，大于 0 时显示角标 */
  badge?: number;
}

const HIDE_FROM = { md: "md:hidden", xl: "xl:hidden" } as const;

/** 角标最多显示两位数，再多写成「99+」；读屏照读真实条数。 */
const BADGE_MAX = 99;

/**
 * 未读角标：与反馈入口的未读数同一种实心小胶囊，描一圈容器底色与图标分开。
 * 数字只给眼睛看（对读屏隐藏），条数由按钮的描述与播报区读出。
 */
export function UnreadBadge({
  count,
  ringClass = "ring-background",
  className,
}: {
  count: number;
  ringClass?: string;
  className?: string;
}) {
  return (
    <AnimatePresence initial={false}>
      {count > 0 ? (
        <motion.span
          key="badge"
          variants={popover}
          initial="initial"
          animate="animate"
          exit="exit"
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute right-0 top-0 min-w-4 rounded-full bg-destructive-solid px-1 text-center font-sans text-2xs leading-4 text-destructive-foreground tabular-nums ring-2",
            ringClass,
            className
          )}
        >
          {count > BADGE_MAX ? `${BADGE_MAX}+` : count}
        </motion.span>
      ) : null}
    </AnimatePresence>
  );
}

/** 顶栏移动端入口：按钮本身的可访问名不随未读变化（Agent 与测试按名找它），条数挂在描述上。 */
function HeaderToggle({
  toggle: { icon: Icon, label, expanded, onClick, hideFrom, triggerRef, badge },
}: {
  toggle: RoomHeaderToggle;
}) {
  const descriptionId = useId();
  const unread = badge ?? 0;
  return (
    <>
      <Button
        ref={triggerRef}
        variant="ghost"
        size="icon"
        className={cn("relative h-9 w-9", HIDE_FROM[hideFrom])}
        aria-label={label}
        aria-describedby={unread > 0 ? descriptionId : undefined}
        aria-expanded={expanded}
        onClick={onClick}
      >
        <Icon className="h-5 w-5" />
        {badge === undefined ? null : <UnreadBadge count={unread} />}
      </Button>
      {badge === undefined ? null : (
        <>
          {unread > 0 ? (
            <span id={descriptionId} className="sr-only">
              {unread} 条未读
            </span>
          ) : null}
          {/* 抽屉关着时聊天不在页面上，读屏听不到新消息；未读数变化在这里礼貌播报，不抢焦点。 */}
          <span role="status" className={cn("sr-only", HIDE_FROM[hideFrom])}>
            {unread > 0 ? `${label}，${unread} 条未读` : ""}
          </span>
        </>
      )}
    </>
  );
}

/**
 * 顶栏中间的身份徽章（主持人、出题人、旁观等），只写身份名，不加「视角」后缀。
 * 手机宽度下中栏只剩一百来像素，身份徽章只留图标、身份名交给读屏，三款玩法同一种窄屏形态；
 * `truncate` 的徽章（如词语提示）内容本身就是信息，窄屏收起图标、照常显示文字并在放不下时截断，悬停补全文。
 */
export function HeaderChip({
  icon: Icon,
  label,
  muted = false,
  title,
  truncate = false,
  className,
}: {
  icon: LucideIcon;
  label: string;
  muted?: boolean;
  title?: string;
  truncate?: boolean;
  className?: string;
}) {
  // 徽章在中栏放不下时会截断（`truncate`），悬停补全文；不截断则默认不挂浮层。
  return (
    <Hint label={title ?? (truncate ? label : undefined)}>
      <span
        className={cn(
          "inline-flex items-center gap-1.5 rounded-md bg-muted px-2.5 py-1 text-xs font-semibold",
          truncate ? "min-w-0" : "shrink-0 max-sm:px-1.5",
          muted ? "text-muted-foreground" : "text-foreground",
          className
        )}
      >
        {/* 窄屏上截断型徽章把图标的位置让给文字：与停靠在顶栏的词语同一种纯文字小块。 */}
        <Icon className={cn("h-3.5 w-3.5 shrink-0", truncate && "max-sm:hidden")} />
        {truncate ? (
          <span className="min-w-0 truncate">{label}</span>
        ) : (
          <span className="max-sm:sr-only">{label}</span>
        )}
      </span>
    </Hint>
  );
}

/** 顶栏中间的局数/天数文字。`className` 只供调用处在窄屏让位时收起它。 */
export function HeaderCounter({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "shrink-0 whitespace-nowrap text-xs font-semibold text-muted-foreground sm:text-sm",
        className
      )}
    >
      {children}
    </span>
  );
}

/**
 * 房间页固定 `h-14` 顶栏，三等分：左侧返回与房间信息，中间局面信息，右侧连接状态与操作入口。
 * 三个游戏共用，布局与断点只在这里维护。
 */
export function RoomHeader({
  onLeave,
  replay = false,
  leaveRef,
  title,
  roomId,
  roomTag,
  center,
  actions,
  connectionIssue,
  toggles = [],
  flush = false,
}: {
  onLeave: () => void;
  /** 放的是回放：返回键只退出回放，房名也不是大厅卡片的那一个。 */
  replay?: boolean;
  leaveRef?: Ref<HTMLButtonElement>;
  title: string;
  /** 单人模式等没有房号的场景传 undefined */
  roomId?: string;
  /** 接在房号后的房间类别（如 CEE 原版房），只标与默认不同的房间 */
  roomTag?: string;
  center?: ReactNode;
  /** 右侧常驻操作（如音量），放在连接状态之后、移动端入口之前 */
  actions?: ReactNode;
  /** 断线提示文案（与本站断开时用 `CONNECTION_LOST_TEXT`）；为空表示连接正常 */
  connectionIssue?: string | null;
  toggles?: RoomHeaderToggle[];
  /** 窄屏上把标题写出来：标签跟在标题旁，局面信息排在标题下面。 */
  flush?: boolean;
}) {
  // 房名与大厅卡片里的房名是同一个跨页共享元素；房间页本身就是过渡的一端，任何过渡都命名。
  // 单人模式没有对应的大厅卡片，不命名，免得返回主页时房名脱离整页单独淡出。
  const titleName = useSharedElementName("room-title", roomId && !replay ? undefined : false);
  const tag = roomTag ? (
    <Badge variant="subtle" size="xs" className="shrink-0">
      {roomTag}
    </Badge>
  ) : null;
  return (
    // md 起三栏：两侧 1fr 平分剩余宽度，中栏按内容居中；右栏的按钮排不下时它按内容宽度占位、
    // 左栏（房名可截断）让出，中栏跟着左移，不会像三等分那样让右栏溢出压住中栏的徽章。
    <header
      data-room-part="header"
      className={cn(
        "grid h-14 shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1 px-2 md:grid-cols-[1fr_auto_1fr] md:gap-2 md:px-4 lg:px-6",
        flush && "border-b"
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Button
          ref={leaveRef}
          variant="ghost"
          size="icon"
          onClick={onLeave}
          className="shrink-0"
          aria-label={replay ? "退出回放" : "离开房间"}
        >
          <ArrowLeft className="h-5 w-5" />
        </Button>
        {/* 房名是房间页的标题：读屏与抓取器需要一个 h1，但窄屏顶栏放不下房名，
            所以 h1 视觉隐藏、各宽度都在；看得见的房名只在宽屏出现，并承担跨页共享元素。 */}
        <h1 className="sr-only">{title}</h1>
        <span
          aria-hidden="true"
          className="hidden truncate text-base font-semibold md:block"
          style={{ viewTransitionName: titleName }}
        >
          {title}
        </span>
        {roomId ? (
          <span className="hidden shrink-0 font-mono text-xs text-muted-foreground sm:inline">
            #{roomId}
          </span>
        ) : null}
        {/* 房间类别跟着房号走，与大厅卡片里接在房名后的标签同口径；手机上房号收起，标签仍留着。 */}
        {flush ? null : tag}
      </div>

      {flush ? (
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="min-w-0 truncate text-base leading-tight font-semibold"
            >
              {title}
            </span>
            {tag}
          </div>
          {center}
        </div>
      ) : (
        // safe 居中：内容比中栏宽时退回左对齐，只裁右侧并由可截断的子项收窄，不会两端一起被裁。
        <div className="flex min-w-0 items-center justify-center-safe gap-1 overflow-hidden sm:gap-1.5 md:gap-2">
          {center}
        </div>
      )}

      <div className="flex items-center justify-end gap-0 md:gap-1">
        <ConnectionIssue text={connectionIssue} />
        {actions}
        {toggles.map((toggle) => (
          <HeaderToggle key={toggle.key} toggle={toggle} />
        ))}
      </div>
    </header>
  );
}
