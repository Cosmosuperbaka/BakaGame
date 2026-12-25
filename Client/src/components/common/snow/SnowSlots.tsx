import { useLocation } from "react-router";
import { snowDensityOf, useSnowScene, type SnowLedgeKind } from "@/lib/Snowfall";

/** 根布局里的落雪插槽：场景没到（不在节日、开关关着、还没下载完）时什么都不渲染。 */
export function SnowBackdrop() {
  const { pathname } = useLocation();
  const Field = useSnowScene()?.SnowField;
  return Field ? <Field density={snowDensityOf(pathname)} /> : null;
}

/**
 * 积雪插槽：放在要积雪的元素里，沿父元素的一条边铺一层，哪条边见 `SnowLedgeKind`。
 * 父元素要有定位且不裁切溢出。只给大块元素用；小控件、输入区与对局内容不放。
 */
export function SnowCap({ kind = "card" }: { kind?: SnowLedgeKind }) {
  const Ledge = useSnowScene()?.SnowLedge;
  return Ledge ? <Ledge kind={kind} /> : null;
}
