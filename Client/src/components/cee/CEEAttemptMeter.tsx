import { cn } from "@/lib/Utils";

/** 次数再多就只留读数：格子密到数不清，还会把比分板撑开。 */
const MAX_SLOTS = 20;

/**
 * 本局次数：一格一次，用掉的填满，本人一方用主色、其他人用墨色；格子后跟一个小号读数。
 * `mirrored` 用于比分板右侧：整体镜像，格子从外侧往中间填。
 */
export function CEEAttemptMeter({
  used,
  allowance,
  own,
  mirrored,
}: {
  used: number;
  allowance: number;
  own: boolean;
  mirrored: boolean;
}) {
  const slots = Math.max(allowance, used);
  return (
    <span
      role="img"
      aria-label={`已猜 ${used} / ${allowance}`}
      // 加时后格子变多，窄屏排不下时格子收窄，数字不被压住
      className={cn("inline-flex min-w-0 items-center gap-1.5", mirrored && "flex-row-reverse")}
    >
      {slots > MAX_SLOTS ? null : (
        <span className={cn("flex min-w-0 gap-0.5", mirrored && "flex-row-reverse")}>
          {Array.from({ length: slots }, (_, index) => (
            <span
              key={index}
              className={cn(
                "h-2.5 w-1.5 rounded-xs",
                index >= used ? "bg-foreground/12" : own ? "bg-primary" : "bg-foreground/60"
              )}
            />
          ))}
        </span>
      )}
      <span className="shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
        {used}/{allowance}
      </span>
    </span>
  );
}
