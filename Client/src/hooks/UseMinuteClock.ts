import { useSyncExternalStore } from "react";
import { serverNow } from "@/stores/UseServerClock";

// ==================== 按分钟走的时钟 ====================
// 「过了预定的时间还没开始」这类说法只精确到分钟。整个页面共用一个定时器，不必每张卡各起一个。

const MINUTE = 60_000;
/** 这一分钟的开头，按服务端的时刻。 */
const currentMinute = () => Math.floor(serverNow() / MINUTE) * MINUTE;

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
/** 每次都对准下一个整分，不会越走越偏。 */
function schedule() {
  timer = setTimeout(
    () => {
      for (const listener of listeners) listener();
      schedule();
    },
    MINUTE - (serverNow() % MINUTE)
  );
}
function subscribe(listener: () => void) {
  if (!listeners.size) schedule();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) clearTimeout(timer);
  };
}

/** 现在是哪一分钟，到了下一分钟自己更新。 */
export const useMinuteClock = (): number => useSyncExternalStore(subscribe, currentMinute);
