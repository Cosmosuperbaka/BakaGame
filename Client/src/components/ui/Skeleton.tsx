import { cn } from "@/lib/Utils";

/**
 * 内容还没到时的占位块。尺寸由调用处按真实内容给，数据到了原地换上、不推动别处。
 * 读屏不念占位，「加载中」由外层的 `role="status"` 说。
 */
export function Skeleton({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("block rounded-sm bg-foreground/8 motion-safe:animate-breathe", className)}
    />
  );
}
