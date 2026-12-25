import { cn } from "@/lib/Utils";

/** 赢家比分旁边的小三角，指着赢的那一方。深浅之外再给一个形状，只看数字也分得清。 */
export const CEETournamentWinMark = ({ className }: { className?: string }) => (
  <svg aria-hidden="true" viewBox="0 0 5 8" className={cn("cee-win-mark shrink-0", className)}>
    <path d="M5 0v8L0 4z" fill="currentColor" />
  </svg>
);
