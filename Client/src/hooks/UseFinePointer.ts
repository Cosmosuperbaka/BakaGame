import { useSyncExternalStore } from "react";

const FINE_POINTER = "(pointer: fine)";

/**
 * 主要的指点设备是不是鼠标这类精细的。触屏上把焦点放进输入框会弹出键盘、遮住半屏，这类设备不替人聚焦。
 * 没有 `matchMedia` 的环境（预渲染、部分测试）按触屏处理：少做一步总比抢焦点好。
 */
export function useFinePointer(): boolean {
  return useSyncExternalStore(
    (notify) => {
      if (typeof matchMedia === "undefined") return () => {};
      const query = matchMedia(FINE_POINTER);
      query.addEventListener("change", notify);
      return () => query.removeEventListener("change", notify);
    },
    () => typeof matchMedia !== "undefined" && matchMedia(FINE_POINTER).matches,
    () => false
  );
}
