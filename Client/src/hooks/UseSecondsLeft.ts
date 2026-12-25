import { useSyncExternalStore } from "react";
import { serverNow } from "@/stores/UseServerClock";

/** 倒计时刷新间隔：远小于 1 秒，保证数字跳变贴近真实时刻。 */
const TICK_MS = 200;

const subscribeTick = (onTick: () => void) => {
  const timer = window.setInterval(onTick, TICK_MS);
  return () => window.clearInterval(timer);
};
/** 没有要数的时刻时不留空转的心跳。 */
const subscribeNothing = () => () => {};

/**
 * 距截止时刻的剩余整秒。必须向上取整：向下取整会让 0.9 秒显示成 0，
 * 而服务端此刻仍判定未超时，玩家会看到「倒计时已归零、操作依然有效」的假超时窗口。
 *
 * 截止时刻是服务端的绝对时刻，「现在」一律取校正后的时刻（`serverNow`），不受玩家本机时钟快慢影响。
 *
 * 时钟当作外部数据来读：截止时刻一换，第一帧就按此刻算，不会拿停表之前的「现在」先闪出一个偏大的数；
 * 心跳 200ms 一次，读到的还是同一秒就不重渲染。
 */
export function useSecondsLeft(deadlineAt: number | null | undefined): number {
  return useSyncExternalStore(deadlineAt ? subscribeTick : subscribeNothing, () =>
    deadlineAt ? Math.max(0, Math.ceil((deadlineAt - serverNow()) / 1000)) : 0
  );
}

/** 自某个服务端绝对时刻起已过的整秒（排队计时之类），与 `useSecondsLeft` 同源。 */
export function useSecondsSince(since: number): number {
  return useSyncExternalStore(subscribeTick, () =>
    Math.max(0, Math.floor((serverNow() - since) / 1000))
  );
}
