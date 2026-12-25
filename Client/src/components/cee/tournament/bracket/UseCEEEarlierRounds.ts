import { useState } from "react";
import { useMinWidth } from "@/hooks/UseMinWidth";

/**
 * 手机上看淘汰赛：越往后场次越少，前几轮撑出来的高度会让眼下这一轮的上下空一大片。
 * 打开时正在打的是哪一轮就从哪一轮画起，前面打完的点开才看；宽屏整张都画。
 * 看着的时候有一轮打完也不跟着收，画面不被拽走。
 */
export function useCEEEarlierRounds(playing: number) {
  const wide = useMinWidth("sm");
  const [opening] = useState(playing);
  const [open, setOpen] = useState(false);
  const count = wide ? 0 : opening;
  return {
    /** 前面有几轮可以收起。 */
    count,
    /** 眼下没画的有几轮。 */
    hidden: open ? 0 : count,
    open,
    onToggle: () => setOpen((value) => !value),
  };
}
