import { intervalSeconds } from "@/lib/AntiCheatReasons";

/** 柱顶标数最多标这么多根，再多字会叠在一起。 */
const LABELLED = 14;

/**
 * 相邻两次猜测隔了几秒，一次一根柱子：人手的间隔长短不一，脚本的像节拍器一样齐。
 * 只隔过一次就写一句话，一根柱子看不出节奏。
 */
export function GuessIntervals({ intervals }: { intervals: number[] }) {
  const seconds = intervals.map(intervalSeconds);
  if (intervals.length < 2)
    return (
      <p className="text-sm text-muted-foreground">
        {seconds.length ? `只猜了两次，中间隔了 ${seconds[0]} 秒` : "没有记下间隔"}
      </p>
    );
  const longest = Math.max(...intervals);
  const labelled = intervals.length <= LABELLED;
  return (
    <figure className="grid gap-1.5">
      <div
        role="img"
        aria-label={`依次隔了 ${seconds.join("、")} 秒`}
        className="flex h-20 items-end gap-1.5"
      >
        {intervals.map((interval, index) => (
          <span
            key={index}
            className="flex h-full min-w-0 max-w-7 flex-1 flex-col items-center justify-end gap-1"
          >
            {labelled ? (
              <span className="text-2xs leading-none tabular-nums text-muted-foreground">
                {seconds[index]}
              </span>
            ) : null}
            <span
              className="w-full min-h-0.5 rounded-t-xs bg-primary"
              // 柱顶的数字占去一行高，柱子只在剩下的高度里按比例长。
              style={{
                height: `calc((100% - ${labelled ? "1rem" : "0rem"}) * ${longest ? interval / longest : 0})`,
              }}
            />
          </span>
        ))}
      </div>
      {labelled ? null : (
        <figcaption className="text-xs tabular-nums text-muted-foreground">
          最短 {intervalSeconds(Math.min(...intervals))} 秒，最长 {intervalSeconds(longest)} 秒
        </figcaption>
      )}
    </figure>
  );
}
