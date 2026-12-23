import { Fragment, type ReactNode } from "react";
import {
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Inbox,
  RotateCw,
  Search,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { SegmentedControl, type SegmentedOption } from "@/components/ui/SegmentedControl";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Skeleton } from "@/components/ui/Skeleton";
import { Hint } from "@/components/ui/Tooltip";
import { FormAlert } from "@/components/account/FormAlert";
import { PlayerAvatar } from "@/components/common/PlayerAvatar";
import { SettingsFields } from "@/components/common/room/settings/Layout";
import type { AdminQuery } from "@/hooks/UseAdminQuery";
import { useFocusReturn } from "@/hooks/UseFocusReturn";
import { useScrollFade } from "@/hooks/UseScrollFade";
import { formatClock, formatNumber } from "@/lib/AdminFormat";
import { cn } from "@/lib/Utils";

/**
 * 面板的标题行：标题与总数在左，主操作与刷新在右；筛选夹在中间，窄屏换到下一行。
 * 筛选控件自带可读名，上方不再摆小标题。
 */
export function AdminPanelHeader({
  title,
  count,
  query,
  action,
  children,
}: {
  title: string;
  /** 总数；还没读到时给 null，没有总数的面板不传。 */
  count?: number | null;
  /** 刷新按钮刷新的那一份；一页有几份数据时给主要的。 */
  query: Pick<AdminQuery<unknown>, "refreshing" | "updatedAt" | "reload">;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <h2 className="mr-auto flex min-h-8 items-center gap-2 text-xl font-semibold">
        {title}
        {count === null || count === undefined ? null : (
          // 计数不用等宽字体：等宽体的 0 带斜杠，空列表的「0」读成字母 Ø。
          <span className="font-sans text-sm font-normal tabular-nums text-muted-foreground">
            {formatNumber(count)}
          </span>
        )}
      </h2>
      {children ? (
        <div className="order-last flex w-full min-w-0 flex-wrap items-center gap-2 md:order-none md:w-auto">
          {children}
        </div>
      ) : null}
      <div className="flex items-center gap-1">
        {action}
        <Hint label={query.updatedAt ? `刷新，上次是 ${formatClock(query.updatedAt)}` : "刷新"}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            aria-label="刷新"
            loading={query.refreshing}
            onClick={query.reload}
          >
            {/* 读取中由按钮自己的转圈表示，刷新图标让位：两枚旋转图标并排读不出哪个在转。 */}
            {query.refreshing ? null : <RotateCw />}
          </Button>
        </Hint>
      </div>
    </div>
  );
}

/** 标题行里的分段筛选：选项一眼看全，一次点到；窄屏放不下时横滑。 */
export function AdminSegmentedFilter<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: SegmentedOption<T>[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="scrollbar-hidden max-w-full overflow-x-auto">
      <SegmentedControl
        aria-label={label}
        size="sm"
        value={value}
        options={options}
        onValueChange={onChange}
      />
    </div>
  );
}

/** Radix Select 不接受空字符串作为选项值，「不限」用占位值往返。 */
const ANY = "__any";

/** 标题行里的下拉筛选：选项多到分段放不下时才用。空字符串表示不限。 */
export function AdminFilterSelect({
  label,
  value,
  options,
  onChange,
  className = "w-36",
}: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <Select value={value || ANY} onValueChange={(next) => onChange(next === ANY ? "" : next)}>
      <SelectTrigger aria-label={label} className={cn("h-8 text-xs", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value || ANY} value={option.value || ANY}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** 标题行里的搜索框。可读名写清楚能搜什么，占位文字照着写。 */
export function AdminSearchField({
  label,
  value,
  onChange,
  placeholder = label,
  maxLength = 64,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  maxLength?: number;
}) {
  return (
    <div className="relative min-w-40 flex-1 md:w-48 md:flex-none">
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        // 用 text 而不是 search：WebKit 的 search 输入框自带一枚样式不可控的清除钮。
        type="text"
        role="searchbox"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        maxLength={maxLength}
        autoComplete="off"
        spellCheck={false}
        className="h-8 pl-8 text-xs"
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

/** 面板的标题行：标题与计数在左，筛选与刷新在右，窄屏换行。 */
export function AdminToolbar({
  title,
  count,
  children,
  onReload,
  loading,
  compact = false,
}: {
  title: string;
  count?: number | null;
  children?: ReactNode;
  onReload?: () => void;
  loading?: boolean;
  /**
   * 筛选控件是 sm 高度（如概览的分段控件）时传入。缺省时刷新按钮与面板筛选用的
   * SettingSelect / SettingTextField（h-9）同高，底边对齐的一排控件才不会一高一矮。
   */
  compact?: boolean;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        {title}
        {count === null || count === undefined ? null : (
          // 计数不用等宽字体：等宽体的 0 带斜杠，空列表的「0」读成字母 Ø。
          <span className="font-sans text-sm font-normal tabular-nums text-muted-foreground">
            {formatNumber(count)}
          </span>
        )}
      </h2>
      <div className="flex flex-wrap items-end gap-3">
        {children}
        {onReload ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={compact ? undefined : "h-9"}
            loading={loading}
            onClick={onReload}
          >
            {/* 读取中由按钮自己的转圈表示，刷新图标让位：两枚旋转图标并排读不出哪个在转。 */}
            {loading ? null : <RotateCw />}
            刷新
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** 后台刷新失败时的一行小字：手上的旧数据照常看，只说清它是几点的。没失败时不渲染。 */
export function RefreshFailed({
  query,
  className,
}: {
  query: AdminQuery<unknown>;
  className?: string;
}) {
  if (!query.error || query.data === null) return null;
  return (
    <p
      role="status"
      className={cn("flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground", className)}
    >
      刷新失败，现在看到的是 {formatClock(query.updatedAt)} 的数据
      <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={query.reload}>
        重试
      </Button>
    </p>
  );
}

/** 列表的占位：行高与真实的一行相当，数据到了不跳。`tall` 给每行有两行字的列表。 */
export function AdminLedgerSkeleton({ rows = 6, tall = false }: { rows?: number; tall?: boolean }) {
  return (
    <div className="divide-y divide-border rounded-md border bg-card shadow-2xs">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className={cn("flex items-center gap-4 px-4", tall ? "h-16" : "h-12")}>
          <div className="grid flex-1 gap-2.5">
            <Skeleton className={cn("h-3.5", ["w-2/5", "w-1/3", "w-1/2"][index % 3])} />
            {tall ? <Skeleton className="h-3 w-1/4" /> : null}
          </div>
          <Skeleton className="h-3 w-20" />
        </div>
      ))}
    </div>
  );
}

/** 整个列表为空：说清是本来就没有，还是筛完没有；后者给一步清掉筛选的出口。 */
export function AdminEmpty({
  icon: Icon = Inbox,
  onClearFilters,
  children,
}: {
  icon?: LucideIcon;
  onClearFilters?: () => void;
  children: ReactNode;
}) {
  return (
    <div className="grid justify-items-center gap-2 rounded-md border border-dashed px-4 py-12 text-center text-sm text-muted-foreground">
      <Icon aria-hidden="true" className="size-5" />
      <p>{children}</p>
      {onClearFilters ? (
        <Button type="button" variant="link" size="sm" onClick={onClearFilters}>
          清除筛选
        </Button>
      ) : null}
    </div>
  );
}

/** 读取的占位：首次加载、失败与空结果。手上有数据时不遮挡，刷新失败只留一行小字。 */
export function QueryState({
  query,
  empty = false,
  emptyText,
  emptyIcon,
  onClearFilters,
  skeleton = <AdminLedgerSkeleton />,
}: {
  query: AdminQuery<unknown>;
  empty?: boolean;
  emptyText?: ReactNode;
  emptyIcon?: LucideIcon;
  /** 空结果是筛出来的时候传入。 */
  onClearFilters?: () => void;
  /** 首次加载的占位，与真实内容同布局；缺省是列表。 */
  skeleton?: ReactNode;
}) {
  if (query.data !== null)
    return (
      <>
        <RefreshFailed query={query} className="mb-3" />
        {empty ? (
          <AdminEmpty icon={emptyIcon} onClearFilters={onClearFilters}>
            {emptyText}
          </AdminEmpty>
        ) : null}
      </>
    );
  if (query.error) {
    return (
      <div className="mb-3 flex flex-wrap items-center gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
        {/* 失败不只靠红色传达：与弹窗里的 FormAlert 同一个前导图标。 */}
        <span role="alert" className="flex items-center gap-1.5 text-destructive">
          <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
          {query.error}
        </span>
        <Button type="button" variant="outline" size="sm" onClick={query.reload}>
          重试
        </Button>
      </div>
    );
  }
  return (
    <div role="status">
      <span className="sr-only">加载中</span>
      {skeleton}
    </div>
  );
}

/** 换筛选、翻页时先留着上一批内容并压暗，新结果到了直接换上，不闪空。 */
export function SwitchingContent({
  query,
  children,
}: {
  query: AdminQuery<unknown>;
  children: ReactNode;
}) {
  return (
    <div
      aria-busy={query.switching || undefined}
      className={cn("transition-opacity", query.switching && "opacity-60")}
    >
      {children}
    </div>
  );
}

/**
 * 操作结果的一行说明：成功用对勾与成功色，失败用危险色；与 `FormAlert` 同一种「图标 + xs」写法。
 * 成功读作 `status`，失败读作 `alert`。
 */
export function AdminNotice({
  tone = "info",
  children,
}: {
  tone?: "info" | "error";
  children: ReactNode;
}) {
  const Icon = tone === "error" ? CircleAlert : CircleCheck;
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-1.5 text-xs leading-relaxed",
        tone === "error" ? "text-destructive" : "text-success"
      )}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/** 列表行点开的详情弹窗：关闭时只通知调用方清掉选中项，焦点回到点开它的那一行。 */
export function AdminDetailDialog({
  open,
  onClose,
  leading,
  title,
  titleClassName,
  description,
  contentClassName = "sm:max-w-2xl",
  children,
}: {
  open: boolean;
  onClose: () => void;
  /** 标题左边跨两行的东西，如头像。 */
  leading?: ReactNode;
  title: ReactNode;
  titleClassName?: string;
  description: ReactNode;
  contentClassName?: string;
  children: ReactNode;
}) {
  const focusReturn = useFocusReturn({ toWindow: true });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className={contentClassName} {...focusReturn}>
        <div className="flex items-start gap-3">
          {leading}
          <DialogHeader className="min-w-0 flex-1">
            <DialogTitle className={titleClassName}>{title}</DialogTitle>
            <DialogDescription asChild={typeof description !== "string"}>
              {typeof description === "string" ? description : <div>{description}</div>}
            </DialogDescription>
          </DialogHeader>
        </div>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/** 区块内的空态：虚线框加居中灰字，与列表空态同一写法；小区块传更小的内边距。 */
export function EmptyNote({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p
      className={cn(
        "rounded-md border border-dashed px-3 py-4 text-center text-sm text-muted-foreground",
        className
      )}
    >
      {children}
    </p>
  );
}

/**
 * 后台的列表：一组对齐的行，没有表头——每个数字自己带单位，读得懂就不必再标列名。
 * 列模板写在 `columns` 里（只管 md 以上），各行用 subgrid 共享同一组列，`auto` 列在行与行之间也对齐。
 * 窄屏固定两列：主要文字占满、右侧留给时间一类的短内容，其余单元格由调用处折到第二行，任何宽度都不横滑。
 */
export function AdminLedger({
  label,
  columns,
  className,
  children,
}: {
  label: string;
  columns?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <ul
      aria-label={label}
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 divide-y divide-border rounded-md border bg-card text-sm shadow-2xs",
        columns,
        className
      )}
    >
      {children}
    </ul>
  );
}

/** 列表的一行。行里有 `RowButton` 时整行可点，悬停时铺一层底色。 */
export function AdminLedgerRow({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <li
      className={cn(
        "relative col-span-full grid min-h-12 grid-cols-subgrid items-center gap-y-1 px-4 py-2.5 transition-colors first:rounded-t-md last:rounded-b-md has-data-opens:hover:bg-accent/40",
        className
      )}
    >
      {children}
    </li>
  );
}

/** 行里的横条，长短是占最大值的比例；数字由旁边的文字说，读屏不念它。`quiet` 退一档，用来衬出重点那一条。 */
export function ShareBar({
  share,
  quiet = false,
  className,
}: {
  share: number;
  quiet?: boolean;
  className?: string;
}) {
  return (
    // 轨道取前景色淡档：bg-muted 在暗色卡片上与底色几乎相同，短条会变成孤立的小点。
    <span
      aria-hidden="true"
      className={cn("block h-1.5 overflow-hidden rounded-full bg-foreground/8", className)}
    >
      <span
        className={cn("block h-full rounded-full", quiet ? "bg-primary/45" : "bg-primary")}
        style={{ width: `${share * 100}%` }}
      />
    </span>
  );
}

/** 表格外框：窄屏横向滚动，表头弱化、行间细线。 */
export function AdminTable({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  const [, scrollerRef] = useScrollFade<HTMLDivElement>("x");
  return (
    // 外框管描边与底色，内层负责横滑：边缘淡出的遮罩只裁表格内容，不裁外框（窄屏看得出右侧还有列）。
    <div className={cn("overflow-hidden rounded-md border bg-card", className)}>
      {/* relative：表格里的 sr-only 等绝对定位元素以滚动容器为包含块，才会被一起裁进横向滚动区；
        否则它们按静态位置落在表格最右侧，把整页撑出横向滚动条。 */}
      <div ref={scrollerRef} className="scrollbar-hidden scroll-fade-x relative">
        <table
          aria-label={label}
          // 单元格默认样式放在 :where() 里：特异性降到最低，列上自己写的 text-right、font-normal 直接生效，
          // 调用处不必再用 `!` 去压表格的后代选择器。
          className="w-full min-w-160 text-sm [:where(&)_td]:px-3 [:where(&)_td]:py-2 [:where(&)_th]:px-3 [:where(&)_th]:py-2 [:where(&)_th]:text-left [:where(&)_th]:font-medium [:where(&)_th]:text-muted-foreground [&_thead]:border-b [&_tbody_tr+tr]:border-t"
        >
          {children}
        </table>
      </div>
    </div>
  );
}

/** 面板顶部的数字卡片。 */
export function Stat({
  label,
  value,
  detail,
}: {
  label: string;
  value: number;
  /** 多段分项传数组：每段整体换行，窄卡片里不会把「已解决 142」拆成两行。 */
  detail?: string | string[];
}) {
  const parts = typeof detail === "string" ? [detail] : (detail ?? []);
  return (
    <div className="rounded-md border bg-card p-3">
      <div className="text-xs font-serif text-muted-foreground">{label}</div>
      <div className="mt-1 font-serif text-2xl font-semibold tabular-nums">
        {formatNumber(value)}
      </div>
      {parts.length ? (
        <div className="mt-0.5 text-xs text-muted-foreground">
          {/* 间隔号粘在前一段末尾：换行只发生在间隔号之后，下一行不会以「·」开头。 */}
          {parts.map((part, index) => (
            <Fragment key={`${index}:${part}`}>
              {index ? " " : null}
              <span className="whitespace-nowrap">
                {part}
                {index < parts.length - 1 ? " ·" : null}
              </span>
            </Fragment>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * 行里打开详情的入口。点击区用伪元素铺满整行，聚焦环也画在整行上；
 * 同一行里排在它后面的按钮与链接要写 `relative`，才会浮在点击区上面。
 */
export function RowButton({
  children,
  onClick,
  className,
}: {
  children: ReactNode;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      data-opens=""
      onClick={onClick}
      // 块级且不超过单元格：里面的 truncate 才有可截断的宽度，长标题不会压到右边几列上。
      className={cn(
        "block min-w-0 max-w-full cursor-pointer text-left font-medium after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring",
        className
      )}
    >
      {children}
    </button>
  );
}

export function Pager({
  offset,
  limit,
  total,
  onChange,
}: {
  offset: number;
  limit: number;
  total: number;
  onChange: (offset: number) => void;
}) {
  if (total <= limit) return null;
  const end = Math.min(total, offset + limit);
  return (
    <div className="mt-3 flex items-center justify-end gap-2 text-xs text-muted-foreground">
      <span className="tabular-nums">
        第 {offset + 1}–{end} 条，共 {formatNumber(total)} 条
      </span>
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        aria-label="上一页"
        disabled={offset === 0}
        onClick={() => onChange(Math.max(0, offset - limit))}
      >
        <ChevronLeft />
      </Button>
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        aria-label="下一页"
        disabled={end >= total}
        onClick={() => onChange(offset + limit)}
      >
        <ChevronRight />
      </Button>
    </div>
  );
}

/** 账号的头像、昵称与 QQ 号；账号已注销时写「已注销」。 */
export function UserCell({
  user,
  fallback = "已注销",
}: {
  user: { name: string; qqNumber: string; image: string | null } | null;
  fallback?: string;
}) {
  if (!user) return <span className="text-muted-foreground">{fallback}</span>;
  return (
    // 限宽：表格按内容分配列宽，一个超长昵称会把账号列撑到半张表宽、手机上只剩这一列可见。
    <span className="flex min-w-0 max-w-64 items-center gap-2">
      <PlayerAvatar name={user.name} image={user.image} className="h-6 w-6 text-xs" />
      <span className="min-w-0">
        <span className="block truncate">{user.name}</span>
        <span className="block font-mono text-xs text-muted-foreground">{user.qqNumber}</span>
      </span>
    </span>
  );
}

/** 「标题 + 字段 + 失败说明 + 取消/确认」的表单弹窗外壳；请求在途时不能关闭。 */
export function AdminFormDialog({
  open = true,
  title,
  description,
  busy,
  error,
  submitLabel,
  submitDisabled = false,
  destructive = false,
  onClose,
  onSubmit,
  children,
}: {
  /** 调用方留着它播退场动画时传；关上就拆掉的不必传。 */
  open?: boolean;
  title: string;
  description: ReactNode;
  busy: boolean;
  error: string | null;
  submitLabel: string;
  submitDisabled?: boolean;
  /** 提交钮用危险色。 */
  destructive?: boolean;
  onClose: () => void;
  onSubmit: () => void;
  children: ReactNode;
}) {
  const focusReturn = useFocusReturn();
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && !next && onClose()}>
      <DialogContent {...focusReturn}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <SettingsFields>{children}</SettingsFields>
        {error ? <FormAlert>{error}</FormAlert> : null}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button
            type="button"
            variant={destructive ? "destructive" : "default"}
            loading={busy}
            disabled={submitDisabled}
            onClick={onSubmit}
          >
            {submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
