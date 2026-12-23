import { AnimatePresence, motion } from "framer-motion";
import { useSeriesReadout } from "@/hooks/UseSeriesReadout";
import { formatNumber } from "@/lib/AdminFormat";
import { popover } from "@/lib/motion/Choreography";
import { hoverMarkFade } from "@/lib/motion/NamedMoves";
import { cn } from "@/lib/Utils";
import { axisTicks, dayName, dayTitle, type Day, type Metric } from "./DailyMetrics";

/** 说明的固定宽度，与下面浮层的 w-48 一致。 */
const TOOLTIP_REM = 12;

/**
 * 一天一根的柱图，从 0 起，只有一种颜色；今天还没过完，那根减淡。
 *
 * 柱子是一整条实心块在裁剪框里上下移动：换指标、换天数时只动 transform，圆角也不会被压扁。
 * 逐日的数字有三条入口（悬停、点按、方向键），读屏另有整张表格。
 */
export function DailyChart({ daily, metric }: { daily: Day[]; metric: Metric }) {
  const readout = useSeriesReadout({ count: daily.length, tooltipRem: TOOLTIP_REM });
  const { active, rootRef, trackRef } = readout;
  const values = daily.map(metric.read);
  const ticks = axisTicks(Math.max(0, ...values));
  const top = ticks.at(-1) || 1;
  const last = daily.length - 1;
  const middle = Math.floor(last / 2);
  const viewed = active ? daily[active.index] : undefined;
  const amount = (day: Day) => `${formatNumber(metric.read(day))} ${metric.unit}`;

  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
      <div
        aria-hidden="true"
        className="flex h-44 flex-col-reverse justify-between text-right text-2xs tabular-nums text-muted-foreground"
      >
        {ticks.map((tick) => (
          <span key={tick} className="flex h-0 items-center justify-end">
            {formatNumber(tick)}
          </span>
        ))}
      </div>
      <div ref={rootRef} className="relative" onPointerLeave={readout.onRootPointerLeave}>
        <motion.div
          style={{ x: readout.tipX }}
          className="pointer-events-none absolute bottom-full left-0 z-popover mb-2"
        >
          <AnimatePresence>
            {viewed && active ? (
              <motion.div
                key="tooltip"
                aria-hidden="true"
                variants={popover}
                initial="initial"
                animate="animate"
                exit="exit"
                className="floating-surface w-48 origin-bottom -translate-x-1/2 rounded-md px-3 py-2 shadow-md"
              >
                <p className="text-2xs text-muted-foreground">{dayTitle(daily, active.index)}</p>
                <p className="mt-0.5 text-sm font-semibold">{amount(viewed)}</p>
                {metric.detail ? (
                  <p className="mt-0.5 text-2xs text-muted-foreground">{metric.detail(viewed)}</p>
                ) : null}
              </motion.div>
            ) : null}
          </AnimatePresence>
        </motion.div>
        <div className="relative h-44">
          {ticks.map((tick) => (
            <span
              key={tick}
              aria-hidden="true"
              className={cn("absolute inset-x-0 h-px", tick ? "bg-border/60" : "bg-border")}
              style={{ bottom: `${(tick / top) * 100}%` }}
            />
          ))}
          <div
            ref={trackRef}
            role="img"
            aria-label={`近 ${daily.length} 天的${metric.label}，按方向键逐日查看`}
            tabIndex={daily.length ? 0 : undefined}
            onFocus={readout.onFocus}
            onBlur={readout.onBlur}
            onKeyDown={readout.onKeyDown}
            className="absolute inset-0 flex"
          >
            <AnimatePresence>
              {viewed && active ? (
                <motion.span
                  key="mark"
                  aria-hidden="true"
                  style={{ x: readout.markX, width: active.width }}
                  variants={hoverMarkFade}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  className="pointer-events-none absolute inset-y-0 left-0 rounded-xs bg-foreground/8"
                />
              ) : null}
            </AnimatePresence>
            {daily.map((day, index) => (
              <span
                key={day.day}
                data-cell=""
                aria-hidden="true"
                onPointerEnter={readout.onCellPointerEnter(index)}
                className="flex h-full min-w-0 flex-1 justify-center px-px"
              >
                <span className="h-full w-full max-w-5 overflow-hidden">
                  {/* 垫一层卡片底色：今天那根是半透明的，不垫会透出后面的横线。 */}
                  <span
                    className="block h-full overflow-hidden rounded-t-xs bg-card transition-transform duration-(--motion-duration-slow) ease-(--motion-ease-out)"
                    // 没有数的那天多推出去一点：正好 100% 时边缘的抗锯齿会把底线抹掉一截。
                    style={{
                      transform: `translateY(${values[index] ? (1 - values[index] / top) * 100 : 102}%)`,
                    }}
                  >
                    <span
                      className={cn(
                        "block h-full",
                        index === last ? "bg-primary/45" : "bg-primary"
                      )}
                    />
                  </span>
                </span>
              </span>
            ))}
          </div>
        </div>
        <div
          aria-hidden="true"
          className="relative mt-1.5 flex h-4 justify-between text-2xs text-muted-foreground"
        >
          {last > 0 ? <span>{dayName(daily, 0)}</span> : null}
          {last > 3 ? (
            <span
              className="absolute -translate-x-1/2"
              style={{ left: `${((middle + 0.5) / daily.length) * 100}%` }}
            >
              {dayName(daily, middle)}
            </span>
          ) : null}
          {last >= 0 ? <span className="ml-auto">{dayName(daily, last)}</span> : null}
        </div>
        {/* 键盘逐日查看时的播报：浮层本身是 aria-hidden 的纯视觉层。 */}
        <span aria-live="polite" className="sr-only">
          {viewed && active?.source === "keyboard"
            ? [dayTitle(daily, active.index), amount(viewed), metric.detail?.(viewed)]
                .filter(Boolean)
                .join("，")
            : ""}
        </span>
      </div>
    </div>
  );
}
